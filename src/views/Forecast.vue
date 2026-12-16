<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h1 class="page-title">Sales Forecast</h1>
        <p class="page-subtitle">The next two years, month by month, from your own sales. Worked out on this computer; your sales are never uploaded.</p>
      </div>
    </div>

    <!-- History -->
    <div class="card fc-card">
      <div class="section-header">Your sales history</div>
      <p class="fc-text" v-if="hist.months.length">
        {{ hist.months.length }} full {{ hist.months.length === 1 ? 'month' : 'months' }} in a row,
        {{ monthLabel(hist.months[0].month) }} to {{ monthLabel(hist.months[hist.months.length - 1].month) }}.
        <span v-if="itemNames.length">{{ itemNames.length }} dishes or items with quantities.</span>
      </p>
      <p class="fc-text" v-else>No sales yet. Bring in last year's sales and the forecast appears once there are 12 full months.</p>

      <div class="fc-actions">
        <label class="btn btn-primary fc-file">
          Import a sales CSV
          <input type="file" accept=".csv,text/csv" @change="importCsv" hidden />
        </label>
        <button class="btn btn-ghost" @click="typing = !typing">{{ typing ? 'Close' : 'Type monthly totals' }}</button>
        <button v-if="rows.length" class="btn btn-danger" @click="clearAll">Remove all sales</button>
      </div>
      <div v-if="squareOn" class="fc-square">
        <template v-if="square">
          <span class="fc-sq-dot"></span>
          <span><strong>Square connected</strong><template v-if="square.locations?.length"> · {{ square.locations.map((l) => l.name).join(', ') }}</template><template v-if="square.synced_to"> · sales up to {{ square.synced_to }}</template></span>
          <button class="btn btn-ghost" :disabled="busy" @click="sync">{{ busy ? progress : 'Bring in new sales' }}</button>
          <button class="btn btn-ghost" :disabled="busy" @click="disconnect">Disconnect</button>
        </template>
        <template v-else>
          <span>Use Square? Connect it and your sales come in by themselves, by day and dish.</span>
          <button class="btn btn-primary" :disabled="busy" @click="connect">{{ busy ? progress : 'Connect Square' }}</button>
        </template>
      </div>
      <p class="fc-msg" v-if="msg">{{ msg }}</p>
      <p class="fc-fine">
        Most tills can export item sales as a CSV: a date column, and a sales and/or quantity column (an item column too, if
        you want a forecast per dish). Importing a file replaces the sales you had for the same dates, so importing it twice
        doesn't count it twice. No CSV? Type your sales per month from your books.
      </p>

      <div v-if="typing" class="fc-typed">
        <div v-for="m in typedMonths" :key="m" class="fc-typed-row">
          <span>{{ monthLabel(m) }}</span>
          <input type="number" min="0" step="any" class="form-input" :value="typed[m] ?? ''"
            :placeholder="csvTotals[m] !== undefined ? csvTotals[m].toFixed(0) + ' (from CSV)' : 'Sales'"
            @change="setTyped(m, $event.target.value)" />
        </div>
        <p class="fc-fine" style="grid-column: 1 / -1">A month you type here is used instead of the CSV total for that month. Clear the box to remove it.</p>
      </div>
    </div>

    <!-- Not enough yet -->
    <div v-if="!fc.ready" class="card fc-card">
      <div class="section-header">Forecast</div>
      <p class="fc-text">
        The forecast needs 12 full months in a row so it can see your busy and slow months.
        <strong>{{ fc.need }} more {{ fc.need === 1 ? 'month' : 'months' }} needed.</strong>
      </p>
      <p class="fc-fine" v-if="hist.missing.length">Missing in the last year: {{ hist.missing.map(monthLabel).join(', ') }}.</p>
    </div>

    <!-- Forecast -->
    <template v-else>
      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-label">Last 12 months</div>
          <div class="stat-value">{{ fmt(fc.lastYear) }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Next 12 months</div>
          <div class="stat-value stat-value-green">{{ fmt(fc.year1.value) }}</div>
          <div class="fc-range">{{ fmt(fc.year1.low) }} to {{ fmt(fc.year1.high) }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">The 12 months after</div>
          <div class="stat-value stat-value-green">{{ fmt(fc.year2.value) }}</div>
          <div class="fc-range">{{ fmt(fc.year2.low) }} to {{ fmt(fc.year2.high) }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Trend</div>
          <div class="stat-value">{{ fc.trendKnown ? pct(fc.trend - 1) : 'Not yet' }}</div>
          <div class="fc-range">{{ fc.trendKnown ? 'this year against last year' : 'needs 24 months of sales' }}</div>
        </div>
      </div>

      <div class="card fc-card">
        <div class="section-header">{{ measure === 'amount' ? 'Sales' : 'Items sold' }} by month</div>
        <svg :viewBox="`0 0 ${chart.w} ${chart.h + 24}`" class="fc-chart" role="img" aria-label="Sales by month, last year and the next two years">
          <line :x1="0" :x2="chart.w" :y1="chart.h" :y2="chart.h" class="fc-axis" />
          <g v-for="(b, i) in chart.bars" :key="b.month">
            <rect :x="b.x" :y="b.y" :width="chart.bw" :height="chart.h - b.y" :class="b.kind" rx="2">
              <title>{{ monthLabel(b.month) }}: {{ fmt(b.value) }}{{ b.kind !== 'past' ? ` (${fmt(b.low)} to ${fmt(b.high)})` : '' }}</title>
            </rect>
            <line v-if="b.kind !== 'past'" :x1="b.x + chart.bw / 2" :x2="b.x + chart.bw / 2" :y1="b.yHigh" :y2="b.yLow" class="fc-whisker" />
            <text v-if="b.month.endsWith('-01')" :x="b.x" :y="chart.h + 16" class="fc-tick">{{ b.month.slice(0, 4) }}</text>
          </g>
        </svg>
        <div class="fc-legend">
          <span><i class="past"></i>Actual</span><span><i class="y1"></i>Next 12 months</span><span><i class="y2"></i>The 12 after</span>
          <span>Lines show the likely range.</span>
        </div>
        <p class="fc-text">
          Busiest coming months: <strong>{{ fc.busiest.map(monthLabel).join(', ') }}</strong>.
          Slowest: <strong>{{ fc.slowest.map(monthLabel).join(', ') }}</strong>.
          Plan orders, staff and specials around them.
        </p>
      </div>

      <div class="card fc-card" style="padding:0; overflow:hidden">
        <table class="table">
          <thead><tr><th>Month</th><th>Forecast</th><th>Likely range</th><th>Same month last year</th></tr></thead>
          <tbody>
            <tr v-for="m in fc.months" :key="m.month" :class="{ 'fc-y2': m.year === 2 }">
              <td style="font-weight:600">{{ monthLabel(m.month) }}</td>
              <td>{{ fmt(m.value) }}</td>
              <td style="color:var(--text-dim)">{{ fmt(m.low) }} to {{ fmt(m.high) }}</td>
              <td style="color:var(--text-dim)">{{ lastYearOf(m.month) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="dishes.length" class="card fc-card" style="padding:0; overflow:hidden">
        <div class="section-header" style="padding:18px 18px 0">By dish: units sold</div>
        <table class="table">
          <thead><tr><th>Dish or item</th><th>Last 12 months</th><th>Next 12 months</th><th>The 12 after</th></tr></thead>
          <tbody>
            <tr v-for="d in dishes" :key="d.item">
              <td style="font-weight:600">{{ d.item }}</td>
              <td>{{ num(d.last) }}</td>
              <td v-if="d.fc.ready">{{ num(d.fc.year1.value) }}</td>
              <td v-if="d.fc.ready">{{ num(d.fc.year2.value) }}</td>
              <td v-else colspan="2" style="color:var(--text-dim)">needs 12 full months of this item</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card fc-card">
        <div class="section-header">How it works</div>
        <p class="fc-fine">
          MenuCents takes your last 12 full months as the pattern of busy and slow months. With 24 months or more it also
          measures your trend (this year against last year, kept between -30% and +30%) and applies it to each coming year.
          The likely range is how far this method would have been off on your last year
          <template v-if="fc.errorKnown">({{ pct(fc.error, false) }} on average)</template><template v-else>(until there are
          24 months, a cautious {{ pct(fc.error, false) }})</template>, and wider for the second year. A forecast is a
          guide, not a promise: a new competitor, a menu change or a closed road won't be in last year's numbers.
        </p>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { getDb } from '../db/database'
import { currency } from '../currency'
import { forecast, history, monthlyTotals, parseSalesCsv, monthLabel, monthKey, addMonths } from '../lib/forecast'
import { squareAvailable, loadSquare, connectSquare, syncSquare, disconnectSquare } from '../lib/square'

const rows = ref([])
const msg = ref('')
const typing = ref(false)

async function load() {
  const d = await getDb()
  rows.value = await d.select('SELECT sold_on, item, quantity, amount, source FROM sales')
}
onMounted(async () => {
  await load()
  square.value = await loadSquare()
  squareOn.value = Boolean(square.value) || (await squareAvailable())
  // Connected: quietly bring in the days since the last visit.
  const y = new Date(); y.setDate(y.getDate() - 1)
  if (square.value && square.value.synced_to && square.value.synced_to < y.toISOString().slice(0, 10)) sync(true)
})

// ---- Square (15 Dec 2026) ----
const square = ref(null)
const squareOn = ref(false)
const busy = ref(false)
const progress = ref('')

async function connect() {
  busy.value = true; msg.value = ''
  progress.value = 'Opening Square…'
  try {
    square.value = await connectSquare(() => { progress.value = 'Finish signing in to Square in your browser…' })
    await sync()
  } catch (e) { msg.value = e.message } finally { busy.value = false }
}

async function sync(quiet = false) {
  busy.value = true
  if (!quiet) msg.value = ''
  try {
    const r = await syncSquare((i, n) => { progress.value = n > 1 ? `Bringing in sales: month ${i} of ${n}…` : 'Bringing in sales…' })
    square.value = await loadSquare()
    await load()
    if (!quiet || r.rows) msg.value = `Square: ${r.orders.toLocaleString()} orders brought in${r.from ? ` (${r.from} to ${r.to})` : ''}. They replace any imported sales for the same days.`
  } catch (e) {
    msg.value = e.message
    square.value = await loadSquare()
  } finally { busy.value = false }
}

async function disconnect() {
  if (!confirm('Disconnect Square? The sales already brought in stay in MenuCents.')) return
  busy.value = true
  try { await disconnectSquare(); square.value = null; msg.value = 'Square disconnected. MenuCents can no longer read your Square sales.' }
  finally { busy.value = false }
}

const csvRows = computed(() => rows.value.filter((r) => r.source !== 'typed'))
const hasAmounts = computed(() => rows.value.some((r) => r.amount !== null && r.amount !== undefined))
const measure = computed(() => (hasAmounts.value ? 'amount' : 'quantity'))

const csvTotals = computed(() => monthlyTotals(csvRows.value, measure.value))
const typed = computed(() => {
  const out = {}
  for (const r of rows.value) if (r.source === 'typed' && r.amount !== null) out[monthKey(r.sold_on)] = Number(r.amount)
  return out
})
// A typed month wins over the CSV total for that month.
const totals = computed(() => ({ ...csvTotals.value, ...(measure.value === 'amount' ? typed.value : {}) }))
const hist = computed(() => history(totals.value))
const fc = computed(() => forecast(hist.value.months))

const lastFull = addMonths(monthKey(new Date()), -1)
const typedMonths = Array.from({ length: 24 }, (_, i) => addMonths(lastFull, -i))

const itemNames = computed(() => [...new Set(csvRows.value.filter((r) => r.item && r.quantity !== null).map((r) => r.item))])
const dishes = computed(() => {
  const list = itemNames.value.map((item) => {
    const h = history(monthlyTotals(csvRows.value, 'quantity', item))
    const last = h.months.slice(-12).reduce((s, m) => s + m.value, 0)
    return { item, last, fc: forecast(h.months) }
  })
  return list.sort((a, b) => b.last - a.last).slice(0, 25)
})

const chart = computed(() => {
  const past = hist.value.months.slice(-12).map((m) => ({ ...m, kind: 'past', low: m.value, high: m.value }))
  const fut = (fc.value.months || []).map((m) => ({ ...m, kind: m.year === 1 ? 'y1' : 'y2' }))
  const all = [...past, ...fut]
  const w = 720, h = 200, gap = 3
  const bw = all.length ? w / all.length - gap : 0
  const max = Math.max(1, ...all.map((b) => b.high))
  const y = (v) => h - (v / max) * (h - 8)
  return { w, h, bw, bars: all.map((b, i) => ({ ...b, x: i * (bw + gap), y: y(b.value), yLow: y(b.low), yHigh: y(b.high) })) }
})

const fmt = (n) => (measure.value === 'amount'
  ? `${currency.value}${Math.round(Number(n) || 0).toLocaleString()}`
  : `${Math.round(Number(n) || 0).toLocaleString()} items`)
const num = (n) => Math.round(Number(n) || 0).toLocaleString()
const pct = (x, sign = true) => `${sign && x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`
function lastYearOf(month) {
  const prev = addMonths(month, -12)
  if (totals.value[prev] !== undefined) return fmt(totals.value[prev])
  const f = (fc.value.months || []).find((m) => m.month === prev)
  return f ? `${fmt(f.value)} (forecast)` : ''
}

async function importCsv(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  msg.value = 'Reading…'
  const r = parseSalesCsv(await file.text())
  if (r.error) { msg.value = r.error; return }
  const dates = r.rows.map((x) => x.sold_on).sort()
  const from = dates[0], to = dates[dates.length - 1]
  const d = await getDb()
  await d.execute("DELETE FROM sales WHERE source = 'csv' AND sold_on >= ? AND sold_on <= ?", [from, to])
  for (let i = 0; i < r.rows.length; i += 150) {
    const chunk = r.rows.slice(i, i + 150)
    await d.execute(
      `INSERT INTO sales (sold_on, item, quantity, amount, source) VALUES ${chunk.map(() => "(?, ?, ?, ?, 'csv')").join(', ')}`,
      chunk.flatMap((x) => [x.sold_on, x.item, x.quantity, x.amount])
    )
  }
  await load()
  const cols = Object.entries(r.columns).map(([k, v]) => `${k}: "${v}"`).join(', ')
  msg.value = `Imported ${r.rows.length.toLocaleString()} rows from ${from} to ${to} (${cols}).` +
    (r.skipped ? ` ${r.skipped} rows were skipped because a date or number couldn't be read.` : '')
}

async function setTyped(month, value) {
  const d = await getDb()
  await d.execute("DELETE FROM sales WHERE source = 'typed' AND sold_on = ?", [month + '-01'])
  const v = Number(value)
  if (value !== '' && Number.isFinite(v) && v >= 0) {
    await d.execute("INSERT INTO sales (sold_on, item, quantity, amount, source) VALUES (?, '', NULL, ?, 'typed')", [month + '-01', v])
  }
  await load()
}

async function clearAll() {
  if (!confirm('Remove all sales history from MenuCents? Your recipes and ingredients stay.')) return
  const d = await getDb()
  await d.execute('DELETE FROM sales')
  msg.value = 'All sales removed.'
  await load()
}
</script>

<style scoped>
.fc-card { margin-top: 16px; padding: 18px; }
.fc-text { color: var(--text); font-size: 14px; line-height: 1.6; margin: 8px 0 0; }
.fc-fine { color: var(--text-dim); font-size: 12.5px; line-height: 1.6; margin: 10px 0 0; }
.fc-msg { margin: 12px 0 0; font-size: 13px; color: var(--accent); }
.fc-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
.fc-file { cursor: pointer; }
.fc-square { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-top: 14px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; font-size: 13.5px; color: var(--text); }
.fc-sq-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); }
.fc-typed { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px 16px; margin-top: 16px; }
.fc-typed-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.fc-typed-row .form-input { width: 120px; }
.fc-range { color: var(--text-dim); font-size: 12px; margin-top: 4px; }
.fc-chart { width: 100%; height: auto; margin-top: 12px; }
.fc-chart .past { fill: var(--text-dim); opacity: 0.55; }
.fc-chart .y1 { fill: var(--accent); }
.fc-chart .y2 { fill: var(--accent); opacity: 0.55; }
.fc-axis { stroke: var(--border); }
.fc-whisker { stroke: var(--text); stroke-width: 1; opacity: 0.45; }
.fc-tick { fill: var(--text-dim); font-size: 11px; }
.fc-legend { display: flex; flex-wrap: wrap; gap: 16px; font-size: 12px; color: var(--text-dim); margin-top: 6px; }
.fc-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
.fc-legend i.past { background: var(--text-dim); opacity: 0.55; }
.fc-legend i.y1 { background: var(--accent); }
.fc-legend i.y2 { background: var(--accent); opacity: 0.55; }
.fc-y2 td { opacity: 0.85; }
</style>
