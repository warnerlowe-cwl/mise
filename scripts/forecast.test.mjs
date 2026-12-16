// Run: node --test scripts/forecast.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { forecast, history, monthlyTotals, parseSalesCsv, parseDate, parseNumber, addMonths } from '../src/lib/forecast.js'

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`)
const season = [80, 75, 90, 100, 110, 120, 125, 120, 105, 100, 95, 130] // Jan..Dec, thousands

function series(startKey, values) { return values.map((v, i) => ({ month: addMonths(startKey, i), value: v })) }

test('needs a full year', () => {
  const r = forecast(series('2026-01', season.slice(0, 8)))
  assert.equal(r.ready, false)
  assert.equal(r.need, 4)
})

test('one year: repeats the pattern, no trend, default range, 24 months', () => {
  const r = forecast(series('2025-12', [season[11], ...season.slice(0, 11)]))
  assert.equal(r.ready, true)
  assert.equal(r.trendKnown, false)
  assert.equal(r.months.length, 24)
  assert.equal(r.months[0].month, '2026-12')
  near(r.months[0].value, 130)       // December repeats last December
  near(r.months[12].value, 130)      // and again in year two
  near(r.months[0].low, 130 * 0.85)
  near(r.months[12].high, 130 * (1 + 0.15 * 1.6))
  near(r.year1.value, r.lastYear)
  assert.deepEqual(r.busiest[0], '2026-12')
})

test('two years with 10% growth: trend found, applied twice, tight range', () => {
  const y1 = season, y2 = season.map((v) => v * 1.1)
  const r = forecast(series('2024-01', [...y1, ...y2]))
  assert.ok(r.trendKnown)
  near(r.trend, 1.1)
  near(r.months[0].value, 80 * 1.1 * 1.1)        // Jan 2026 = Jan 2025 x 1.1
  near(r.months[12].value, 80 * 1.1 * 1.21)      // Jan 2027 = x 1.1 again
  assert.ok(r.errorKnown)
  near(r.error, 0.0909, 0.02)                     // method without trend would be ~9% off; clamped >= 5%
})

test('trend is kept between -30% and +30%', () => {
  const r = forecast(series('2024-01', [...season, ...season.map((v) => v * 2)]))
  near(r.trend, 1.3)
})

test('history: leaves out the running month and stops at a gap', () => {
  const totals = { '2025-01': 1, '2025-03': 1, '2025-04': 1, '2025-05': 1, '2025-06': 5 }
  const h = history(totals, new Date(2025, 5, 15)) // June 2025 still running
  assert.deepEqual(h.months.map((m) => m.month), ['2025-03', '2025-04', '2025-05'])
  assert.ok(h.missing.includes('2025-02'))
  assert.ok(h.missing.includes('2024-06'))
})

test('monthly totals by item', () => {
  const rows = [
    { sold_on: '2026-01-03', item: 'Latte', quantity: 10, amount: 40 },
    { sold_on: '2026-01-20', item: 'Latte', quantity: 5, amount: 20 },
    { sold_on: '2026-02-01', item: 'Cake', quantity: 2, amount: 12 },
  ]
  assert.deepEqual(monthlyTotals(rows), { '2026-01': 60, '2026-02': 12 })
  assert.deepEqual(monthlyTotals(rows, 'quantity', 'Latte'), { '2026-01': 15 })
})

test('csv: till export with quotes, dollar signs and US dates', () => {
  const csv = '﻿Date,Item Name,Qty,Net Sales\n"01/05/2026","Latte, large",3,"$1,234.50"\n1/6/26,Cake,2,12\nbad,row,,\n'
  const r = parseSalesCsv(csv)
  assert.equal(r.error, '')
  assert.equal(r.rows.length, 2)
  assert.equal(r.skipped, 1)
  assert.deepEqual(r.rows[0], { sold_on: '2026-01-05', item: 'Latte, large', quantity: 3, amount: 1234.5 })
  assert.equal(r.rows[1].sold_on, '2026-01-06')
  assert.equal(r.columns.amount, 'Net Sales')
})

test('csv: month totals only, semicolons', () => {
  const r = parseSalesCsv('Month;Sales\nMar 2026;12.500,00\n2026-04;13000\n')
  assert.equal(r.rows.length, 2)
  assert.equal(r.rows[0].sold_on, '2026-03-01')
  assert.equal(r.rows[0].amount, 12500)
  assert.equal(r.rows[1].quantity, null)
})

test('csv: tells you what is missing', () => {
  assert.match(parseSalesCsv('Item,Sales\nA,1\n').error, /date column/)
  assert.match(parseSalesCsv('Date,Item\n2026-01-01,A\n').error, /Sales/)
})

test('numbers and dates', () => {
  assert.equal(parseNumber('(12.50)'), -12.5)
  assert.equal(parseNumber('€ 1.234,56'), 1234.56)
  assert.equal(parseDate('2026-3-7'), '2026-03-07')
  assert.equal(parseDate('March 2026'), '2026-03-01')
})

test('csv: "Items sold" is the quantity, "Menu item" the item', () => {
  const r = parseSalesCsv('Business Date,Menu Item,Items Sold,Gross Sales\n2026-02-01,Soup,4,20\n')
  assert.deepEqual(r.columns, { date: 'Business Date', amount: 'Gross Sales', quantity: 'Items Sold', item: 'Menu Item' })
  assert.deepEqual(r.rows[0], { sold_on: '2026-02-01', item: 'Soup', quantity: 4, amount: 20 })
})

test('rows without the measured number are left out, not counted as 0', () => {
  const rows = [{ sold_on: '2026-01-02', item: 'A', quantity: 3, amount: null }, { sold_on: '2026-01-03', item: '', quantity: null, amount: 50 }]
  assert.deepEqual(monthlyTotals(rows, 'amount'), { '2026-01': 50 })
  assert.deepEqual(monthlyTotals(rows, 'quantity'), { '2026-01': 3 })
})
