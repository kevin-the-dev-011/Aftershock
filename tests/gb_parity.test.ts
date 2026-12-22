// Verifies the browser tree evaluator reproduces scikit-learn's predictions exactly.
// Run: node --experimental-strip-types --no-warnings tests/gb_parity.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { predictResidual, buildFeatures, gbEstimate, type GbModel } from '../src/science/gb.ts'
import { emptyExposure, pagerLosses } from '../src/science/loss.ts'

const model: GbModel = JSON.parse(readFileSync(new URL('../public/data/gb_model.json', import.meta.url), 'utf8'))
const fx = JSON.parse(readFileSync(new URL('./fixtures/gb_parity.json', import.meta.url), 'utf8'))

assert.deepEqual(fx.features, model.features, 'feature order differs between fixture and model')
let worst = 0
fx.X.forEach((x: number[], i: number) => { worst = Math.max(worst, Math.abs(predictResidual(model, x) - fx.pred_resid[i])) })
assert.ok(worst < 1e-9, `tree evaluator differs from scikit-learn by ${worst}`)
console.log(`ok   tree evaluator matches scikit-learn on ${fx.X.length} rows (max diff ${worst.toExponential(2)})`)

// feature builder: hand-computed row (mirrors ml/gbm_data.py::make_features)
{
  const e = emptyExposure(); e[5] = 1000; e[6] = 100; e[7] = 10; e[8] = 0; e[9] = 0
  const f = buildFeatures(model, e, 6.5, 12, 3)
  const byName = Object.fromEntries(model.features.map((n, i) => [n, f[i]]))
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`)
  close(byName.mag, 6.5); close(byName.depth_km, 12); close(byName.log_e5, Math.log10(1001)); close(byName.log_e8, 0)
  close(byName.log_total, Math.log10(1111)); close(byName.frac_high, 10 / 1110); close(byName.log_pager, Math.log10(4))
  console.log('ok   feature builder matches the Python definitions')
}

// end-to-end behaviour
{
  const none = gbEstimate(model, emptyExposure(), 6, 10)
  assert.equal(none.deaths, 0); assert.equal(none.pagerDeaths, 0)
  const e = emptyExposure(); e[6] = 2e6; e[7] = 5e5; e[8] = 1e5
  const g = gbEstimate(model, e, 7, 10)
  assert.ok(g.deaths >= 0 && g.low <= g.deaths && g.deaths <= g.high && Number.isFinite(g.high))
  assert.ok(Math.abs(g.pagerDeaths - pagerLosses(e).deaths) < 1e-9)
  console.log(`ok   gbEstimate sane (PAGER ${g.pagerDeaths.toFixed(1)} -> GB ${g.deaths.toFixed(1)}, range ${g.low.toFixed(1)}-${g.high.toFixed(1)})`)
}
console.log('gb parity tests passed')
