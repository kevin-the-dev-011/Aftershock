import assert from 'node:assert/strict'
import { fatalityRate, economicLossRate, pagerBin, pagerLosses, emptyExposure, lossRange, alertLevel, erfc, phi, timeOfDayFactor } from '../src/science/loss.ts'
import { mmiFromPGA } from '../src/science/gmice.ts'
import { magnitudeForLength, expectedRuptureLengthKm, slipStyleFrom } from '../src/science/rupture.ts'
import { fitGR, decluster, roundMag, analyseRecurrence, completenessMag } from '../src/science/recurrence.ts'
import { nearestPlausibleFaults, parseFaults } from '../src/science/faults.ts'
import { simulate, computeFromPopulation } from '../src/science/simulate.ts'
import { estimatePopulation, fetchCensusBlockGroups } from '../src/science/population.ts'
import { dmgColor } from '../src/ui.ts'
import { analyseFacilities, fetchFacilities, facilityRadiusKm, FACILITY_CATEGORIES } from '../src/science/facilities.ts'
import { makeRupture } from '../src/science/gmpe.ts'

let n = 0
const t = (name: string, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => { n++; console.log('ok  ', name) })
const close = (a: number, b: number, tol: number, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} vs ${b}`)

// deterministic RNG
let seed = 12345
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)

await t('erfc / phi', () => { close(phi(0), 0.5, 1e-7); close(phi(1.96), 0.975, 1e-4); close(erfc(3), 2.209e-5, 1e-8) })

await t('PAGER rates vs scipy reference (US params)', () => {
  // reference values computed from norm.cdf(ln(mmi/theta)/beta)
  const ref = (m: number, th: number, be: number) => 0.5 * (1 + Math.sign(Math.log(m / th) / be) * (1 - erfc(Math.abs(Math.log(m / th) / be) / Math.SQRT2)))
  for (const m of [5, 6, 7, 8, 9]) {
    close(fatalityRate(m), ref(m, 46.155474, 0.434135), 1e-9)
    close(economicLossRate(m), ref(m, 11.5055, 0.15), 1e-9)
  }
  assert.ok(fatalityRate(9) > fatalityRate(8) && fatalityRate(8) > fatalityRate(7))
})

await t('PAGER bins fold X into IX, ignore < V', () => {
  assert.equal(pagerBin(4.4), 0); assert.equal(pagerBin(4.6), 5); assert.equal(pagerBin(9.9), 9); assert.equal(pagerBin(10), 9)
})

await t('PAGER losses & ranges & alerts', () => {
  const e = emptyExposure(); e[7] = 1e6
  const r = pagerLosses(e)
  close(r.deaths, 1e6 * fatalityRate(7), 1e-6)
  const rg = lossRange(100, 1); close(rg.high / 100, Math.exp(1.28155), 1e-3); close(100 / rg.low, Math.exp(1.28155), 1e-3)
  assert.equal(alertLevel(0.5, [1, 100, 1000]), 'green'); assert.equal(alertLevel(100, [1, 100, 1000]), 'orange'); assert.equal(alertLevel(5000, [1, 100, 1000]), 'red')
})

await t('time-of-day factor ordering', () => { assert.ok(timeOfDayFactor('2am') > timeOfDayFactor('2pm') && timeOfDayFactor('2pm') > timeOfDayFactor('5pm')) })

await t('GMICE sanity & monotonic', () => {
  let prev = 0
  for (const p of [0.005, 0.02, 0.05, 0.1, 0.2, 0.4, 0.8]) { const m = mmiFromPGA(p, 6.7, 15); assert.ok(m >= prev); prev = m }
  const m = mmiFromPGA(0.4, 6.7, 15); assert.ok(m > 7 && m < 9, `mmi ${m}`)
})

await t('Wells & Coppersmith (user cell constants)', () => {
  close(magnitudeForLength(100, 'all')!, 5.08 + 1.16 * 2, 1e-12)
  assert.equal(magnitudeForLength(0), null); assert.equal(magnitudeForLength(-5), null)
  close(magnitudeForLength(expectedRuptureLengthKm(7, 'strike-slip'), 'strike-slip')!, 7, 1e-9)
  assert.equal(slipStyleFrom('Dextral'), 'strike-slip'); assert.equal(slipStyleFrom('Reverse'), 'reverse'); assert.equal(slipStyleFrom(null), 'all')
})

function syntheticCatalog(b: number, mc: number, N: number, years: number) {
  const now = Date.now(); const ev = []
  for (let i = 0; i < N; i++) {
    const m = roundMag(mc - 0.05 + -Math.log(rnd()) / (b * Math.LN10)) // exponential above Mc-0.05, then binned
    ev.push({ time: now - rnd() * years * 365.25 * 864e5, lat: 34 + rnd() * 0.5, lng: -118 + rnd() * 0.5, mag: m })
  }
  return ev
}

await t('Aki-Utsu b-value is unbiased on binned synthetic catalogue (b=1)', () => {
  const ev = syntheticCatalog(1.0, 2.0, 20000, 50)
  const f = fitGR(ev, 2.0, 50)!
  close(f.b, 1.0, 0.04); close(f.rateAtLeast(2.0), 20000 / 50, 1e-6)
  close(f.rateAtLeast(3.0) / f.rateAtLeast(2.0), 0.1, 0.01)
})

await t('unbinned magnitudes are rounded first (no 0.05 bias)', () => {
  const ev = syntheticCatalog(1.0, 2.0, 20000, 50).map((e) => ({ ...e, mag: e.mag + (rnd() - 0.5) * 0.1 }))
  close(fitGR(ev, 2.0, 50)!.b, 1.0, 0.05)
})

await t('Gardner-Knopoff removes aftershocks, keeps mainshock', () => {
  const t0 = Date.now()
  const ev = [{ time: t0, lat: 34, lng: -118, mag: 6.7 }]
  for (let i = 0; i < 50; i++) ev.push({ time: t0 + (i + 1) * 3600e3, lat: 34.05, lng: -118.02, mag: 3 })
  ev.push({ time: t0 + 1000 * 864e5, lat: 34, lng: -118, mag: 3 }) // years later: kept
  ev.push({ time: t0 + 3600e3, lat: 40, lng: -110, mag: 3 }) // far away: kept
  const d = decluster(ev)
  assert.equal(d.length, 3)
})

await t('analyseRecurrence with mock fetcher (uses real years, declusters)', async () => {
  const ev = syntheticCatalog(1.0, 1.0, 20000, 50)
  const r = await analyseRecurrence({ lat: 34, lng: -118 }, 100, 50, undefined, undefined, async () => ev)
  close(r.b, 1.0, 0.15); assert.ok(r.returnPeriodYears(6) > r.returnPeriodYears(5))
  assert.ok(completenessMag(ev) >= 1.0)
})

await t('faults: nearest plausible respects magnitude & style', () => {
  const faults = parseFaults({ faults: [
    ['a', 'Short', 'x', 10, 1, 'Dextral', [[34, -118], [34.05, -118]]],
    ['b', 'Long', 'x', 300, 5, 'Dextral', [[34.5, -118], [37, -120]]],
    ['c', 'Bad', 'x', 0, 1, 'Dextral', [[34, -118], [34, -117]]],
  ] })
  assert.equal(faults.length, 2)
  const m = nearestPlausibleFaults({ lat: 34, lng: -118 }, 7.0, faults)
  assert.equal(m.length, 1); assert.equal(m[0].fault.name, 'Long')
})

await t('Census fetch: pagination, parsing, boundary filtering (mock)', async () => {
  const orig = globalThis.fetch
  globalThis.fetch = (async (u: string) => {
    const url = new URL(u)
    if (url.searchParams.get('returnCountOnly')) return new Response(JSON.stringify({ count: 3 }))
    return new Response(JSON.stringify({ features: [
      { attributes: { POP100: 1500, CENTLAT: '+34.050', CENTLON: '-118.250' } },
      { attributes: { POP100: 900, CENTLAT: '+34.060', CENTLON: '-118.260' } },
      { attributes: { POP100: 800, CENTLAT: '+34.070', CENTLON: '-118.240' } },
      { attributes: { POP100: 50, CENTLAT: '+45.0', CENTLON: '-100' } },
    ] }))
  }) as any
  try {
    const r = await fetchCensusBlockGroups({ lat: 34.05, lng: -118.25 }, 20)
    assert.equal(r.source, 'census2020'); assert.equal(r.cells.length, 3)
  } finally { globalThis.fetch = orig }
})

await t('simulate falls back to estimate when network fails', async () => {
  const orig = globalThis.fetch
  globalThis.fetch = (async () => { throw new Error('offline') }) as any
  try {
    const r = await simulate({ lat: 34.05, lng: -118.25, magnitude: 7, depthKm: 10, timeOfDay: '2pm' })
    assert.equal(r.populationSource, 'estimate'); assert.ok(r.deaths >= 0 && r.warnings.some((w) => /Census/.test(w)))
  } finally { globalThis.fetch = orig }
})

await t('scenario sanity: bigger M => more exposure/loss; deeper => less', () => {
  const pop = estimatePopulation({ lat: 34.05, lng: -118.25 }, 250)
  const run = (M: number, d: number) => computeFromPopulation({ lat: 34.05, lng: -118.25, magnitude: M, depthKm: d, timeOfDay: '2am' }, pop, false)
  const a = run(6, 10), b = run(7, 10), c = run(7, 40)
  assert.ok(b.deaths > a.deaths && b.economicUsd > a.economicUsd && b.totalExposed > a.totalExposed)
  assert.ok(c.deaths < b.deaths)
  assert.ok(b.deathsRange.low < b.deaths && b.deathsRange.high > b.deaths)
  assert.ok(b.radiiKm[5] > b.radiiKm[6] && b.radiiKm[6] > b.radiiKm[7])
})


await t('facilities: query params, paging, alt-layer fallback, nearest-N + damage ordering (mock)', async () => {
  const orig = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (u: string) => {
    const url = new URL(u); calls.push(url.pathname + '?off=' + url.searchParams.get('resultOffset'))
    if (url.pathname.endsWith('/16/query')) return new Response(JSON.stringify({ error: { message: 'boom' } }))   // one copy fails, the other still loads
    const page0 = url.searchParams.get('resultOffset') === '0'
    const mk = (i: number, dx: number) => ({ attributes: { OBJECTID: i, Name: 'F' + i, Address: '1 Main', CITY: 'X', STATE: 'CA' }, geometry: { x: -118.25 + dx, y: 34.05 } })
    return new Response(JSON.stringify({ features: page0 ? [mk(1, 0.3), mk(2, 0.01)] : [mk(3, 0.05)], exceededTransferLimit: page0 }))
  }) as any
  try {
    const raw = await fetchFacilities('ems', { lat: 34.05, lng: -118.25 }, 50)
    assert.ok(calls.some((c) => c.includes('/51/query')), 'alt layer used')
    assert.ok(raw.length >= 3 && raw[0].kind.length > 0)
    assert.ok(raw.every((r) => /^F\d$/.test(r.name)), 'mixed-case NAME key is read')
    assert.ok(calls.some((c) => c.includes('/15/query')) && calls.some((c) => c.includes('/50/query')), 'both copies queried')
    const rup = makeRupture({ lat: 34.05, lng: -118.25, magnitude: 7, depthKm: 10 })
    const sum = analyseFacilities(rup, raw, 50, 2)
    assert.equal(sum.items.length, 2); assert.ok(sum.items[0].distKm <= sum.items[1].distKm)
    assert.ok(sum.items[0].dmgPct >= sum.items[1].dmgPct && sum.totalFound >= 3)
    assert.equal(facilityRadiusKm(5), 25); assert.equal(facilityRadiusKm(500), 100)
  } finally { globalThis.fetch = orig }
})

await t('risk-of-collapse colour bands + DoW Sites uses the MIRTA point layer only', async () => {
  const c = { neg: '#22c55e', mod: '#eab308', sig: '#f97316', sev: '#ef4444', crit: '#b91c1c' }
  const cases: [number, string][] = [[0, c.neg], [1.49, c.neg], [1.5, c.mod], [2.99, c.mod], [3, c.sig], [4.49, c.sig], [4.5, c.sev], [5.99, c.sev], [6, c.crit], [40, c.crit]]
  for (const [v, col] of cases) assert.equal(dmgColor(v), col, `pct ${v}`)
  assert.equal(Object.keys(FACILITY_CATEGORIES)[0], 'dow')
  const orig = globalThis.fetch; const urls: string[] = []
  globalThis.fetch = (async (u: string) => {
    urls.push(u)
    return new Response(JSON.stringify({ features: [{ attributes: { objectid: 1, SITE_NAME: 'Fort Test', COMPONENT: 'Army', STATE_TERR: 'CA' }, geometry: { x: -118.2, y: 34.05 } }] }))
  }) as any
  try {
    const raw = await fetchFacilities('dow', { lat: 34.05, lng: -118.25 }, 50)
    assert.ok(urls.every((u) => u.startsWith('https://services7.arcgis.com/n1YM8pTrFmm7L4hs/arcgis/rest/services/mirta/FeatureServer/0/query')), 'only layer 0 (points)')
    assert.equal(raw.length, 1); assert.equal(raw[0].name, 'Fort Test'); assert.ok(raw[0].kind.includes('Army')); assert.ok(raw[0].address.includes('CA'))
  } finally { globalThis.fetch = orig }
})

console.log(`\n${n} tests passed`)
