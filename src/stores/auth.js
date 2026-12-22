import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { supabase } from '../lib/supabase'
import { setActiveUser } from '../db/database'
import { invoke } from '@tauri-apps/api/core'

// 22 Dec 2026: one trial per computer. The computer's ID is hashed here (SHA-256 with a MenuCents
// prefix), so the server only ever sees the hash. If the ID can't be read, a random ID saved on
// this computer is used instead.
async function deviceHash() {
  let raw = ''
  try { raw = (await invoke('device_id')) || '' } catch (_) { raw = '' }
  if (!raw) {
    raw = localStorage.getItem('mise_device') || ''
    if (!raw) { raw = 'r-' + crypto.randomUUID(); localStorage.setItem('mise_device', raw) }
  }
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('menucents-trial:' + raw.trim().toLowerCase()))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref(null)
  const license = ref(null)
  const loading = ref(true)
  const everHadLicense = ref(false)   // any licence ever, trial included: the 14-day trial is once per account

  const isLoggedIn = computed(() => !!user.value)
  const businessName = computed(() => user.value?.user_metadata?.business_name || '')
  const hasActiveLicense = computed(() => {
    if (!license.value) return false
    if (license.value.status !== 'active') return false
    if (!license.value.expires_at) return true // lifetime
    return new Date(license.value.expires_at) > new Date()
  })
  const licenseStatus = computed(() => {
    if (!license.value) return 'none'
    if (license.value.status === 'cancelled') return 'cancelled'
    if (license.value.expires_at && new Date(license.value.expires_at) <= new Date()) return 'expired'
    return license.value.status // 'active' | 'past_due'
  })

  async function init() {
    loading.value = true
    try {
      const { data: { session } } = await supabase.auth.getSession()
      user.value = session?.user ?? null
      setActiveUser(user.value?.id)        // scope local DB to this account
      if (user.value) await fetchLicense()
    } finally {
      loading.value = false
    }

    supabase.auth.onAuthStateChange(async (_event, session) => {
      user.value = session?.user ?? null
      setActiveUser(user.value?.id)        // switch DB when the account changes
      // Only clear the license on sign-out. Previously this nulled it on every auth
      // event (incl. sign-in/refresh) BEFORE re-fetching, creating a window where a
      // logged-in user momentarily has no license — which bounced them to /plans.
      if (user.value) await fetchLicense()
      else license.value = null
    })
  }

  async function fetchLicense() {
    // Best-effort: never let a license-fetch hiccup (network, CORS, timeout) throw and
    // break sign-in or block the app. If it fails, the user still gets in; premium
    // features just won't unlock until the next successful fetch.
    try {
      const { data, error } = await supabase
        .from('licenses')
        .select('*')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (!error) license.value = data
      const { data: any } = await supabase.from('licenses').select('id').limit(1)
      everHadLicense.value = !!(any && any.length)
    } catch (_) { /* leave license as-is; app stays accessible */ }
  }

  async function signIn(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    user.value = data.user
    setActiveUser(user.value?.id)          // scope DB now, before the app navigates + loads data
    await fetchLicense()
    return data
  }

  async function signUp(email, password) {
    const { data, error } = await supabase.auth.signUp({ email, password })
    if (error) throw error
    user.value = data.user
    setActiveUser(user.value?.id)
    return data
  }

  async function signOut() {
    await supabase.auth.signOut()
    user.value = null
    license.value = null
    setActiveUser(null)                    // back to the guest DB
  }

  async function refreshLicense() {
    if (!user.value) return
    await fetchLicense()
  }

  // 14-day Premium trial, no card (17 Oct 2026). The server allows one per account AND one per computer (22 Dec 2026).
  async function startTrial() {
    const { data: { session } } = await supabase.auth.getSession()
    let res
    try {
      const device = await deviceHash()
      res = await fetch(`${import.meta.env.VITE_MISE_API_URL}/trial`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session?.access_token || ''}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ device }),
      })
    } catch (_) {
      throw new Error('Could not reach MenuCents. Check your internet connection and try again.')
    }
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.error || 'Could not start the trial.')
    await fetchLicense()
    return body
  }

  async function updateProfile({ businessName }) {
    const { data, error } = await supabase.auth.updateUser({
      data: { business_name: (businessName || '').trim() },
    })
    if (error) throw error
    user.value = data.user
    return data
  }

  return {
    user, license, loading, businessName, everHadLicense,
    isLoggedIn, hasActiveLicense, licenseStatus,
    init, signIn, signUp, signOut, refreshLicense, updateProfile, startTrial,
  }
})
