import { useState } from 'react'
import { Brain, ChevronRight } from 'lucide-react'
import { gbEstimate, type GbMetrics, type GbModel } from './science/gb.ts'
import { timeOfDayFactor } from './science/loss.ts'
import type { SimResult } from './science/simulate.ts'
import { formatCount, mono } from './ui.ts'

const f2 = (x: number) => x.toFixed(2)
const pct = (x: number) => `${Math.round(x * 100)}%`

function verdict(b: { mae_diff: number; mae_diff_ci95: [number, number] }): string {
  const [lo, hi] = b.mae_diff_ci95
  if (hi < 0) return `Lower average error than PAGER (difference ${f2(b.mae_diff)}, 95% CI ${f2(lo)} to ${f2(hi)}).`
  if (lo > 0) return `Higher average error than PAGER (difference +${f2(b.mae_diff)}, 95% CI +${f2(lo)} to +${f2(hi)}).`
  return `No statistically clear difference from PAGER (difference ${b.mae_diff >= 0 ? '+' : ''}${f2(b.mae_diff)}, 95% CI ${f2(lo)} to ${f2(hi)}).`
}

function Row({ label, p, g }: { label: string; p: GbMetrics; g: GbMetrics }) {
  return (
    <tr className="border-t border-border">
      <td className="py-1.5 pr-2 text-foreground">{label}<span className="text-muted-foreground"> (n={p.n})</span></td>
      <td className="py-1.5 text-right tabular-nums" style={mono}>{f2(p.mae)}</td>
      <td className="py-1.5 text-right tabular-nums font-semibold" style={mono}>{f2(g.mae)}</td>
      <td className="py-1.5 text-right tabular-nums" style={mono}>{pct(p.within_x3)}</td>
      <td className="py-1.5 text-right tabular-nums font-semibold" style={mono}>{pct(g.within_x3)}</td>
    </tr>
  )
}

/** Machine-learning (gradient boosting) casualty estimate shown beside PAGER, with its validation record. */
export default function GbPanel({ model, result }: { model: GbModel; result: SimResult }) {
  const [open, setOpen] = useState(false)
  const tod = timeOfDayFactor(result.input.timeOfDay)
  const est = gbEstimate(model, result.exposure, result.input.magnitude, result.input.depthKm)
  const v = model.validation
  const ratio = est.pagerDeaths > 0.05 ? est.deaths / est.pagerDeaths : null
  const [y0, y1] = model.training.years
  const [t0, t1] = v.out_of_time_test_years

  return (
    <div className="rounded-xl border-2 border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 p-4 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-violet-700 dark:text-violet-300 uppercase tracking-wide flex items-center gap-1.5">
          <Brain className="w-3.5 h-3.5" />ML estimate · gradient boosting
        </p>
        <span className="text-[11px] font-semibold text-violet-700/80 dark:text-violet-300/80">Deaths</span>
      </div>
      <p className="text-3xl font-black text-violet-700 dark:text-violet-300 leading-none" style={mono}>~{formatCount(est.deaths * tod)}</p>
      <p className="text-xs text-violet-700/80 dark:text-violet-300/80">
        80% range {formatCount(est.low * tod)} – {formatCount(est.high * tod)}
        {ratio !== null && <> · {ratio >= 1 ? `${ratio.toFixed(1)}× PAGER` : `${(1 / ratio).toFixed(1)}× below PAGER`}</>}
      </p>
      <p className="text-xs text-muted-foreground">
        PAGER's estimate corrected by {model.n_trees} boosted decision trees trained on {model.training.events_used.toLocaleString()} real earthquakes ({y0}–{y1}).
      </p>
      <p className="text-xs text-foreground">
        <b>Held-out test {t0}–{t1}:</b> {verdict(v.bootstrap_all)}
      </p>

      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground">
        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />How well does it work?
      </button>
      {open && (
        <div className="space-y-2 text-xs text-muted-foreground">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide">
                <th className="text-left font-semibold pb-1">Test set</th>
                <th className="text-right font-semibold pb-1" title="Mean absolute error in log10(1+deaths); 0.5 ≈ a factor of 3">PAGER err</th>
                <th className="text-right font-semibold pb-1">ML err</th>
                <th className="text-right font-semibold pb-1" title="Share of events predicted within a factor of ~3">PAGER ≤×3</th>
                <th className="text-right font-semibold pb-1">ML ≤×3</th>
              </tr>
            </thead>
            <tbody>
              <Row label={`Held-out ${t0}–${t1}`} p={v.out_of_time.PAGER} g={v.out_of_time['PAGER + gradient boosting']} />
              <Row label="…events with deaths" p={v.out_of_time_deadly.PAGER} g={v.out_of_time_deadly['PAGER + gradient boosting']} />
              <Row label="Cross-validation, all years" p={v.grouped_cv.PAGER} g={v.grouped_cv['PAGER + gradient boosting']} />
              <Row label="…events with deaths" p={v.grouped_cv_deadly.PAGER} g={v.grouped_cv_deadly['PAGER + gradient boosting']} />
              <Row label="…United States only" p={v.grouped_cv_us.PAGER} g={v.grouped_cv_us['PAGER + gradient boosting']} />
            </tbody>
          </table>
          <p>Error is measured in log10(1 + deaths); lower is better. Events with deaths only: {verdict(v.bootstrap_deadly)}</p>
          <p>
            Nominal 80% ranges actually contained the true death toll {pct(v.interval_coverage.gb_coverage_all)} of the time for this model
            versus {pct(v.interval_coverage.pager_G1_coverage_all)} for PAGER's own ranges (all events; out-of-sample for the ML model).
          </p>
          <p>
            <b>What the number means:</b> the model predicts the <i>typical</i> (median-type) toll on a log scale. Death tolls are heavy-tailed, so for rare catastrophes the real
            toll can be far above it, and summed over the whole historical catalog it under-predicts total deaths. Use the 80% range, not just the central value.
          </p>
          <p>
            <b>Caveats:</b> only {model.training.events_with_deaths} of {model.training.events_used.toLocaleString()} training events had deaths, few of them in the US; events with no recorded toll are treated as zero deaths;
            PAGER's parameters were fitted to these same events, which favors PAGER; and population exposure here comes from Census block groups, whereas the training data used global gridded population.
            Treat the ML number as a second opinion, not a replacement.
          </p>
        </div>
      )}
    </div>
  )
}
