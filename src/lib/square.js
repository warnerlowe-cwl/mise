// Square connection for the Sales Forecast (15 Dec 2026). The MenuCents server signs the kitchen in to Square
// and hands back a sealed connection that only it can open; the app keeps that here and asks the server for
// day-and-dish sales totals, month by month. Sales are stored on this computer like any imported sales.
import { openUrl } from '@tauri-apps/plugin-opener'
import { supabase } from './supabase'
import { getDb } from '../db/database'
import { addMonths, monthKey } from './forecast'

const API = import.meta.env.VITE_MISE_API_URL

async function api(path, body) {
  const { data: { session } } = await supabase.auth.getSession()
  let res
  try {
    res = await fetch(`${API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (_) {
    throw new Error('Could not reach MenuCents. Check your internet connection and try again.')
  }
  const j = await res.json().catch(() => ({}))
  if (!res.ok) {
    const e = new Error(j.error || 'Something went wrong. Please try again.')
    e.reconnect = Boolean(j.reconnect)
    throw e
  }
  return j
}

async function table() {
  const d = await getDb()
  await d.execute('CREATE TABLE IF NOT EXISTS connections (name TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)')
  return d
}

export async function loadSquare() {
  const d = await table()
  const [row] = await d.select("SELECT data FROM connections WHERE name = 'square'")
  try { return row ? JSON.parse(row.data) : null } catch (_) { return null }
}

async function saveSquare(conn) {
  const d = await table()
  if (!conn) return d.execute("DELETE FROM connections WHERE name = 'square'")
  await d.execute(
    "INSERT INTO connections (name, data, updated_at) VALUES ('square', ?, CURRENT_TIMESTAMP) ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
    [JSON.stringify(conn)]
  )
}

// Shown to kitchens only once the server talks to real Square. While it is on Square's practice (sandbox)
// accounts, only a computer with localStorage mise_square_test = '1' sees the button (for our own testing).
export async function squareAvailable() {
  try {
    const r = await api('/square/available')
    return r.available === true && (r.env === 'production' || localStorage.getItem('mise_square_test') === '1')
  } catch (_) { return false }
}

// Opens Square's sign-in in the browser and waits (up to 10 minutes) for the kitchen to finish there.
export async function connectSquare(onWaiting) {
  const { url, nonce } = await api('/square/start', {})
  await openUrl(url)
  onWaiting?.()
  const until = Date.now() + 600000
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2000))
    const p = await api('/square/pickup', { nonce })
    if (p.waiting) continue
    const conn = { connection: p.connection, locations: p.locations, connected_at: new Date().toISOString(), synced_to: null }
    await saveSquare(conn)
    return conn
  }
  throw new Error('Square sign-in timed out. Click Connect Square to try again.')
}

export async function disconnectSquare() {
  const conn = await loadSquare()
  if (conn) { try { await api('/square/disconnect', { connection: conn.connection }) } catch (_) { /* forget it here anyway */ } }
  await saveSquare(null)
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const monthEnd = (m) => iso(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0))

// Brings in Square sales up to yesterday. The first time: the last 24 full months plus this month.
// After that: from a few days before the last sync (late refunds and edits settle). Square's days replace
// any imported (CSV or earlier Square) sales for the same dates, so nothing is counted twice.
export async function syncSquare(onProgress) {
  let conn = await loadSquare()
  if (!conn) throw new Error('Square is not connected.')
  const y = new Date(); y.setDate(y.getDate() - 1)
  const to = iso(y)
  let from
  if (conn.synced_to) { const f = new Date(conn.synced_to); f.setDate(f.getDate() - 3); from = iso(f) }
  else from = addMonths(monthKey(new Date()), -24) + '-01'
  if (from > to) return { rows: 0, orders: 0 }

  // One request per calendar month (the server answers 31 days at most).
  const chunks = []
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) {
    const a = m === from.slice(0, 7) ? from : m + '-01'
    const b = m === to.slice(0, 7) ? to : monthEnd(m)
    chunks.push([a, b])
  }
  const d = await getDb()
  let rows = 0, orders = 0
  for (let i = 0; i < chunks.length; i++) {
    const [a, b] = chunks[i]
    onProgress?.(i + 1, chunks.length, a)
    let r
    try {
      r = await api('/square/sales', { connection: conn.connection, from: a, to: b })
    } catch (e) {
      if (e.reconnect) { await saveSquare(null); throw new Error('Square needs you to connect again. Click Connect Square.') }
      throw e
    }
    if (r.connection) { conn = { ...conn, connection: r.connection }; await saveSquare(conn) }
    await d.execute("DELETE FROM sales WHERE source IN ('csv', 'square') AND sold_on >= ? AND sold_on <= ?", [a, b])
    for (let k = 0; k < r.rows.length; k += 150) {
      const part = r.rows.slice(k, k + 150)
      await d.execute(
        `INSERT INTO sales (sold_on, item, quantity, amount, source) VALUES ${part.map(() => "(?, ?, ?, ?, 'square')").join(', ')}`,
        part.flatMap((x) => [x.sold_on, x.item, x.quantity, x.amount])
      )
    }
    rows += r.rows.length; orders += r.orders
    conn = { ...conn, synced_to: b }
    await saveSquare(conn)
  }
  return { rows, orders, from, to }
}
