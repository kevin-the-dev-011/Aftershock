/**
 * Gradient-boosting casualty model (trained offline by ml/train_gb.py on the USGS PAGER ExpoCat, 1960-2007).
 *
 *   log10(1 + deaths) = log10(1 + PAGER deaths) + f(features)
 *
 * f is a sum of shallow regression trees exported from scikit-learn's GradientBoostingRegressor to JSON.
 * Predicting is just walking the trees, so it runs in the browser with no ML library. Feature definitions
 * MUST match ml/gbm_data.py (tests/gb_parity.test.ts checks this against scikit-learn's own predictions).
 */
import { type Exposure, pagerLosses } from './loss.ts'

export interface GbTree { l: number[]; r: number[]; f: number[]; t: number[]; v: number[] }
export interface GbMetrics { n: number; rmse: number; mae: number; bias: number; spearman: number; within_x3: number; within_x10: number }
export interface GbIntervalBin { pred_lo: number; pred_hi: number; n: number; q10: number; q90: number }
export interface GbModel {
  format: string
  features: string[]
  init: number
  learning_rate: number
  n_trees: number
  trees: GbTree[]
  impute: { depth_km: number }
  intervals: GbIntervalBin[]
  injuries?: { n: number; median_ratio: number; geo_mean_ratio: number; ln_sigma: number; p10: number; p90: number; n_us: number; us_median_ratio: number | null }
  training: { source: string; events_used: number; events_with_deaths: number; years: [number, number]; hyperparameters: Record<string, number> }
  validation: {
    out_of_time_test_years: [number, number]
    out_of_time: Record<'PAGER' | 'PAGER + gradient boosting', GbMetrics>
    out_of_time_deadly: Record<'PAGER' | 'PAGER + gradient boosting', GbMetrics>
    grouped_cv: Record<'PAGER' | 'PAGER + gradient boosting', GbMetrics>
    grouped_cv_deadly: Record<'PAGER' | 'PAGER + gradient boosting', GbMetrics>
    grouped_cv_us: Record<'PAGER' | 'PAGER + gradient boosting', GbMetrics>
    bootstrap_all: { mae_diff: number; mae_diff_ci95: [number, number]; rmse_diff: number; rmse_diff_ci95: [number, number] }
    bootstrap_deadly: { mae_diff: number; mae_diff_ci95: [number, number]; rmse_diff: number; rmse_diff_ci95: [number, number] }
    interval_coverage: { nominal: number; gb_coverage_all: number; pager_G1_coverage_all: number; gb_coverage_pager_ge_1: number; pager_G1_coverage_pager_ge_1: number }
  }
}

const log10 = Math.log10

/** Sum of the boosted trees (the residual f). Comparisons use float32 like scikit-learn does. */
export function predictResidual(model: GbModel, x: number[]): number {
  const xf = x.map(Math.fround)
  let s = model.init
  for (const tr of model.trees) {
    let n = 0
    while (tr.l[n] !== -1) n = xf[tr.f[n]] <= tr.t[n] ? tr.l[n] : tr.r[n]
    s += model.learning_rate * tr.v[n]
  }
  return s
}

/** Same feature definitions as ml/gbm_data.py::make_features (order given by model.features). */
export function buildFeatures(model: GbModel, exposure: Exposure, magnitude: number, depthKm: number, pagerDeaths: number): number[] {
  const e = [exposure[5], exposure[6], exposure[7], exposure[8], exposure[9]]
  const total = e.reduce((a, b) => a + b, 0)
  const high = e[2] + e[3] + e[4]
  const feat: Record<string, number> = {
    mag: magnitude,
    depth_km: Math.min(100, Math.max(0, Number.isFinite(depthKm) ? depthKm : model.impute.depth_km)),
    log_e5: log10(1 + e[0]), log_e6: log10(1 + e[1]), log_e7: log10(1 + e[2]), log_e8: log10(1 + e[3]), log_e9: log10(1 + e[4]),
    log_total: log10(1 + total),
    frac_high: total > 0 ? high / total : 0,
    log_pager: log10(1 + pagerDeaths),
  }
  return model.features.map((name) => {
    if (!(name in feat)) throw new Error(`Unknown model feature: ${name}`)
    return feat[name]
  })
}

export interface GbEstimate {
  /** expected-size estimate averaged over times of day (multiply by the time-of-day factor yourself) */
  deaths: number
  low: number
  high: number
  pagerDeaths: number
  /** ln-ratio vs PAGER, for display: how much the model moved the estimate */
  factorVsPager: number
}

const fromLog = (v: number) => Math.max(0, 10 ** v - 1)

export function gbEstimate(model: GbModel, exposure: Exposure, magnitude: number, depthKm: number): GbEstimate {
  const pagerDeaths = pagerLosses(exposure).deaths
  // The model was trained only on events with people at MMI >= V; with nobody exposed there is nothing to predict.
  if (exposure[5] + exposure[6] + exposure[7] + exposure[8] + exposure[9] <= 0)
    return { deaths: 0, low: 0, high: 0, pagerDeaths, factorVsPager: 1 }
  const x = buildFeatures(model, exposure, magnitude, depthKm, pagerDeaths)
  const y = Math.max(0, log10(1 + pagerDeaths) + predictResidual(model, x))
  const bin = model.intervals.find((b) => y >= b.pred_lo && y < b.pred_hi) ?? model.intervals[model.intervals.length - 1]
  return {
    deaths: fromLog(y),
    low: fromLog(Math.max(0, y + bin.q10)),
    high: fromLog(y + bin.q90),
    pagerDeaths,
    factorVsPager: (1 + fromLog(y)) / (1 + pagerDeaths),
  }
}

let cache: Promise<GbModel | null> | null = null
/** Loads public/data/gb_model.json once; resolves null (panel hidden) if it is missing or malformed. */
export function loadGbModel(baseUrl: string = (import.meta as any).env?.BASE_URL ?? '/'): Promise<GbModel | null> {
  cache ??= fetch(`${baseUrl}data/gb_model.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && j.format === 'seismic-simulator-gbm-v1' && Array.isArray(j.trees) ? (j as GbModel) : null))
    .catch(() => null)
  return cache
}
