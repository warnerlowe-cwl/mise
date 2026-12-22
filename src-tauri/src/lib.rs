// Windows: true when this copy was installed from the Microsoft Store (an MSIX package).
// Store rules say only the Store may update the app, so the front end skips its own
// update check then. Any other answer from Windows counts as "not the Store", so the
// normal download keeps updating itself.
#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
  fn GetCurrentPackageFullName(length: *mut u32, name: *mut u16) -> i32;
}

#[tauri::command]
fn store_install() -> bool {
  #[cfg(windows)]
  {
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122; // packaged: the name just didn't fit in 0 characters
    let mut len: u32 = 0;
    let r = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    r == ERROR_INSUFFICIENT_BUFFER || r == 0
  }
  #[cfg(not(windows))]
  {
    false
  }
}

// 22 Dec 2026: the computer's own ID, so the free trial is once per computer (not only per
// account). The app hashes it before it is sent, so the raw ID never leaves the computer.
// Empty string when it can't be read; the front end then uses its own saved random ID.
#[tauri::command]
fn device_id() -> String {
  #[cfg(target_os = "linux")]
  {
    for p in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
      if let Ok(s) = std::fs::read_to_string(p) {
        let s = s.trim().to_string();
        if !s.is_empty() { return s; }
      }
    }
    String::new()
  }
  #[cfg(target_os = "macos")]
  {
    let out = std::process::Command::new("ioreg").args(["-rd1", "-c", "IOPlatformExpertDevice"]).output();
    if let Ok(o) = out {
      let text = String::from_utf8_lossy(&o.stdout);
      for line in text.lines() {
        if line.contains("IOPlatformUUID") {
          if let Some(v) = line.split('"').nth(3) { return v.to_string(); }
        }
      }
    }
    String::new()
  }
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg")
      .args(["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"])
      .creation_flags(CREATE_NO_WINDOW)
      .output();
    if let Ok(o) = out {
      let text = String::from_utf8_lossy(&o.stdout);
      for line in text.lines() {
        if line.contains("MachineGuid") {
          if let Some(v) = line.split_whitespace().last() { return v.to_string(); }
        }
      }
    }
    String::new()
  }
  #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
  {
    String::new()
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![store_install, device_id])
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_sql::Builder::default().build())
    .plugin(tauri_plugin_deep_link::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .setup(|app| {
      // Register the mise:// URL scheme so the CrownWell Launcher (and any link)
      // can open the installed app. On macOS the scheme is declared via Info.plist
      // (generated from tauri.conf.json); on Linux/Windows we also register at
      // runtime. Best-effort — failure here must not block app startup.
      #[cfg(any(target_os = "linux", windows))]
      {
        use tauri_plugin_deep_link::DeepLinkExt;
        let _ = app.handle().deep_link().register_all();
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
