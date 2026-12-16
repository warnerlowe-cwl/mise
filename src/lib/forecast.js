// Sales forecast, two years ahead (15 Dec 2026). Worked out on the kitchen's own computer from its own
// sales history; nothing is sent anywhere. Method, in plain words:
//   - add up sales per calendar month;
//   - the last 12 full months are the pattern (busy and slow months);
//   - with 24+ months we can also see the trend: this year against last year (kept between -30% and +30%);
//   - next year = last year's month x trend, the year after = x trend again;
//   - the range comes from how well this same method would have predicted the last 12 months,
//     and is wider for the second year. With only one year of history we use a cautious default.
// Pure functions, no database, so they can be tested on their own (scripts/forecast.test.mjs).

export const MIN_MONTHS = 12
export const HORIZON = 24

// "2026-03" for a Date or "2026-03-14"
export function monthKey(d) {
  if (typeof d === 'string') return d.slice(0, 7)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

// rows: [{ sold_on: 'YYYY-MM-DD' | 'YYYY-MM', amount, quantity, item }]
// field: 'amount' or 'quantity'. Returns { 'YYYY-MM': total }.
export function monthlyTotals(rows, field = 'amount', item = null) {
  const out = {}
  for (const r of rows) {
    if (item !== null && (r.item || '') !== item) continue
    if (r[field] === null || r[field] === undefined || r[field] === '') continue
    const v = Number(r[field])
    if (!r.sold_on || !Number.isFinite(v)) continue
    const k = monthKey(r.sold_on)
    out[k] = (out[k] || 0) + v
  }
  return out
}

// Full months only: the month we are in is still running, so it is left out.
// Returns the run of consecutive months with data that ends at the latest full month.
export function history(totals, today = new Date()) {
  const current = monthKey(today)
  const keys = Object.keys(totals).filter((k) => k < current).sort()
  if (!keys.length) return { months: [], missing: [] }
  const last = keys[keys.length - 1]
  const months = []
  let k = last
  while (totals[k] !== undefined) { months.unshift({ month: k, value: totals[k] }); k = addMonths(k, -1) }
  // Months missing inside the last year (so the kitchen knows what to add)
  const missing = []
  for (let i = 0; i < MIN_MONTHS; i++) {
    const m = addMonths(addMonths(current, -1), -i)
    if (totals[m] === undefined) missing.unshift(m)
  }
  return { months, missing }
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const sum = (a) => a.reduce((s, x) => s + x, 0)

// months: consecutive [{month, value}] ending at the latest full month.
export function forecast(months, horizon = HORIZON) {
  if (months.length < MIN_MONTHS) return { ready: false, need: MIN_MONTHS - months.length }
  const values = months.map((m) => m.value)
  const last12 = values.slice(-12)
  const prev12 = values.length >= 24 ? values.slice(-24, -12) : null
  const lastKey = months[months.length - 1].month

  let trend = 1
  let trendKnown = false
  if (prev12 && sum(prev12) > 0) { trend = clamp(sum(last12) / sum(prev12), 0.7, 1.3); trendKnown = true }

  // How far off would this method have been on the last 12 months? (needs 24 months, else a default)
  let error = 0.15
  let errorKnown = false
  if (prev12) {
    let prevTrend = 1
    if (values.length >= 36) {
      const prev24 = values.slice(-36, -24)
      if (sum(prev24) > 0) prevTrend = clamp(sum(prev12) / sum(prev24), 0.7, 1.3)
    }
    const errs = []
    for (let i = 0; i < 12; i++) {
      const guess = prev12[i] * prevTrend
      if (last12[i] > 0) errs.push(Math.abs(last12[i] - guess) / last12[i])
    }
    if (errs.length >= 6) { error = clamp(sum(errs) / errs.length, 0.05, 0.4); errorKnown = true }
  }

  const out = []
  for (let k = 1; k <= horizon; k++) {
    const year = k <= 12 ? 1 : 2
    const base = last12[(k - 1) % 12]
    const mid = base * Math.pow(trend, year)
    const spread = year === 1 ? error : Math.min(0.6, error * 1.6)
    out.push({ month: addMonths(lastKey, k), year, value: mid, low: mid * (1 - spread), high: mid * (1 + spread) })
  }
  const y1 = out.filter((m) => m.year === 1)
  const y2 = out.filter((m) => m.year === 2)
  const byValue = [...y1].sort((a, b) => b.value - a.value)
  return {
    ready: true,
    trend, trendKnown, error, errorKnown,
    lastYear: sum(last12),
    year1: { value: sum(y1.map((m) => m.value)), low: sum(y1.map((m) => m.low)), high: sum(y1.map((m) => m.high)) },
    year2: { value: sum(y2.map((m) => m.value)), low: sum(y2.map((m) => m.low)), high: sum(y2.map((m) => m.high)) },
    busiest: byValue.slice(0, 3).map((m) => m.month),
    slowest: byValue.slice(-3).reverse().map((m) => m.month),
    months: out,
  }
}

// ---- CSV import --------------------------------------------------------------------------------
// Most tills export item sales as CSV. We look for a date column and an amount and/or quantity
// column, and an item column if there is one. Header names vary, so we match common words.
const COLS = {
  date: ['date', 'day', 'sold on', 'business date', 'sale date', 'month', 'order date', 'time'],
  item: ['item', 'name', 'product', 'menu item', 'dish', 'description'],
  quantity: ['quantity', 'qty', 'units', 'count', 'sold', 'items sold', 'number sold'],
  amount: ['net sales', 'sales', 'amount', 'total', 'revenue', 'gross sales', 'net', 'gross', 'price total'],
}

export function splitCsvLine(line, sep = ',') {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (c === '"') q = false
      else cur += c
    } else if (c === '"') q = true
    else if (c === sep) { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

function findCol(headers, words, taken = []) {
  const h = headers.map((x) => x.toLowerCase().replace(/[_-]+/g, ' ').trim())
  const free = (i) => i >= 0 && !taken.includes(i)
  for (const w of words) { const i = h.indexOf(w); if (free(i)) return i }
  for (const w of words) { const i = h.findIndex((x, j) => x.includes(w) && free(j)); if (i >= 0) return i }
  return -1
}

export function parseNumber(s) {
  if (s === undefined || s === null) return NaN
  let t = String(s).trim()
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-')
  t = t.replace(/[()$€£\s-]/g, '')
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.') // 1.234,56
  else t = t.replace(/,/g, '')
  if (t === '') return NaN
  const n = Number(t)
  return neg ? -n : n
}

// Returns 'YYYY-MM-DD' (or 'YYYY-MM-01' for a month) or null. US order (M/D/Y) for slashes.
export function parseDate(s) {
  if (!s) return null
  const t = String(s).trim()
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = t.match(/^(\d{4})-(\d{1,2})$/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-01`
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3]
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  }
  m = t.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/) // "Mar 2026", "March 2026"
  if (m) {
    const i = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase())
    if (i >= 0) return `${m[2]}-${String(i + 1).padStart(2, '0')}-01`
  }
  const d = new Date(t)
  if (!isNaN(d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return null
}

// Returns { rows: [{sold_on, item, quantity, amount}], skipped, columns, error }
export function parseSalesCsv(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return { rows: [], skipped: 0, error: 'The file has no rows.' }
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ','
  const headers = splitCsvLine(lines[0], sep)
  // Numbers first, so a column like "Items sold" is taken as the quantity, not the item name.
  const c = {}
  c.date = findCol(headers, COLS.date)
  c.amount = findCol(headers, COLS.amount, [c.date])
  c.quantity = findCol(headers, COLS.quantity, [c.date, c.amount])
  c.item = findCol(headers, COLS.item, [c.date, c.amount, c.quantity])
  if (c.date < 0) return { rows: [], skipped: 0, error: 'No date column found. Name one column "Date".' }
  if (c.amount < 0 && c.quantity < 0) return { rows: [], skipped: 0, error: 'No sales or quantity column found. Name one "Sales" or "Quantity".' }
  const rows = []
  let skipped = 0
  for (const line of lines.slice(1)) {
    const f = splitCsvLine(line, sep)
    const sold_on = parseDate(f[c.date])
    const amount = c.amount >= 0 ? parseNumber(f[c.amount]) : NaN
    const quantity = c.quantity >= 0 ? parseNumber(f[c.quantity]) : NaN
    if (!sold_on || (!Number.isFinite(amount) && !Number.isFinite(quantity))) { skipped++; continue }
    rows.push({
      sold_on,
      item: c.item >= 0 ? (f[c.item] || '').slice(0, 120) : '',
      quantity: Number.isFinite(quantity) ? quantity : null,
      amount: Number.isFinite(amount) ? amount : null,
    })
  }
  return {
    rows, skipped,
    columns: Object.fromEntries(Object.entries(c).filter(([, i]) => i >= 0).map(([k, i]) => [k, headers[i]])),
    error: rows.length ? '' : 'No rows could be read.',
  }
}
