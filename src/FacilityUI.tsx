import { ChevronRight, Loader2, X } from 'lucide-react'
import type { ReactElement } from 'react'
import type { FacilityCategory, FacilityImpact, FacilitySummary } from './science/facilities.ts'
import { dmgColor, mono } from './ui.ts'

/** Map / list symbol for each facility category, filled with the damage colour. */
export function FacilityIcon({ cat, color, size = 18 }: { cat: FacilityCategory; color: string; size?: number }) {
  const s = { stroke: 'white', strokeWidth: 1.4, strokeLinejoin: 'round' as const }
  const shapes: Record<FacilityCategory, ReactElement> = {
    // plus
    hospitals: <path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill={color} {...s} />,
    // maltese cross with a circle in the middle
    ems: (
      <>
        <path d="M7.5 1.5 12 5l4.5-3.5-2.3 8.3 8.3-2.3L19 12l3.5 4.5-8.3-2.3 2.3 8.3L12 19l-4.5 3.5 2.3-8.3-8.3 2.3L5 12 1.5 7.5l8.3 2.3z" fill={color} {...s} />
        <circle cx="12" cy="12" r="3" fill="white" stroke={color} strokeWidth="1.4" />
      </>
    ),
    // badge: shield outline with a star
    police: (
      <>
        <path d="M12 1.8 20 4.8v7c0 5-3.6 8.4-8 10-4.4-1.6-8-5-8-10v-7z" fill="white" fillOpacity="0.92" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
        <path d="m12 6.6 1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5z" fill={color} />
      </>
    ),
    // sword: blade pointing up-right, crossguard, grip and pommel
    dow: (
      <g transform="rotate(45 12 12)">
        <path d="M12 0.8 14.4 4V14.2H9.6V4z" fill={color} {...s} strokeWidth={1} />
        <rect x="5.8" y="14.2" width="12.4" height="2.4" rx="1.1" fill={color} {...s} strokeWidth={1} />
        <rect x="10.7" y="16.6" width="2.6" height="4.2" fill={color} {...s} strokeWidth={1} />
        <circle cx="12" cy="21.9" r="1.6" fill={color} {...s} strokeWidth={1} />
      </g>
    ),
    // town hall: pediment, columns, base
    cityhalls: (
      <>
        <path d="M12 1.5 22.5 8H1.5z" fill={color} {...s} strokeWidth={1} />
        <rect x="3.5" y="9.5" width="3.4" height="9" fill={color} {...s} strokeWidth={1} />
        <rect x="10.3" y="9.5" width="3.4" height="9" fill={color} {...s} strokeWidth={1} />
        <rect x="17.1" y="9.5" width="3.4" height="9" fill={color} {...s} strokeWidth={1} />
        <rect x="1.5" y="19.5" width="21" height="3" fill={color} {...s} strokeWidth={1} />
      </>
    ),
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block' }}>
      {shapes[cat]}
    </svg>
  )
}

export type FacilityState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; data: FacilitySummary }

export function FacilityPanel({
  cat, title, open, state, selectedId, onToggle, onSelect, onRetry,
}: {
  cat: FacilityCategory; title: string; open: boolean; state?: FacilityState
  selectedId: string | null; onToggle: () => void; onSelect: (f: FacilityImpact | null) => void; onRetry: () => void
}) {
  const src = cat === 'dow' ? 'the DoD MIRTA service' : 'The National Map'
  const data = state?.status === 'done' ? state.data : null
  const selected = data?.items.find((i) => i.id === selectedId) ?? null
  return (
    <div className="space-y-3">
      <button
        onClick={onToggle}
        className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all text-base font-semibold ${
          open ? 'border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/30 text-orange-700 dark:text-orange-400'
               : 'border-border hover:border-foreground/20 text-foreground hover:bg-muted'}`}
      >
        <div className="flex items-center gap-2.5">
          <FacilityIcon cat={cat} color={open ? '#f97316' : '#64748b'} size={20} />
          {title}
        </div>
        <ChevronRight className={`w-5 h-5 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && state?.status === 'loading' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted rounded-lg px-3 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />Loading from {src}…
        </div>
      )}
      {open && state?.status === 'error' && (
        <div className="rounded-xl border border-border p-3 space-y-2">
          <p className="text-xs text-destructive">Could not load this layer from {src} ({state.message}).</p>
          <button onClick={onRetry} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border hover:bg-muted">Retry</button>
        </div>
      )}
      {open && data && (
        data.items.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-xl border border-border p-3">None found within {data.radiusKm.toFixed(0)} km of the epicenter in the dataset.</p>
        ) : (
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-2.5 bg-muted/40 border-b border-border text-xs text-muted-foreground">
              Nearest {data.items.length} of {data.totalFound} within {data.radiusKm.toFixed(0)} km · mean risk of collapse {data.meanDmgPct.toFixed(1)}%
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-border">
              {data.items.map((f) => (
                <button key={f.id} onClick={() => onSelect(f.id === selectedId ? null : f)}
                  className={`w-full flex items-center justify-between px-4 py-3 text-left transition-colors hover:bg-muted ${f.id === selectedId ? 'bg-muted' : ''}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <FacilityIcon cat={cat} color={dmgColor(f.dmgPct)} size={16} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{f.name}</p>
                      <p className="text-xs text-muted-foreground">{f.distKm.toFixed(1)} km · MMI {f.mmi.toFixed(1)}</p>
                    </div>
                  </div>
                  <span className="text-sm font-bold tabular-nums shrink-0 ml-2" style={{ color: dmgColor(f.dmgPct) }}>{f.dmgPct.toFixed(f.dmgPct < 10 ? 1 : 0)}%</span>
                </button>
              ))}
            </div>
          </div>
        )
      )}
      {open && selected && (
        <div className="rounded-xl border border-border p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{selected.kind}</p>
              <p className="text-base font-bold text-foreground mt-0.5 leading-snug">{selected.name}</p>
              {selected.address && <p className="text-sm text-muted-foreground mt-0.5">{selected.address}</p>}
            </div>
            <button onClick={() => onSelect(null)} className="text-muted-foreground hover:text-foreground ml-1 shrink-0 mt-0.5"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'Risk of collapse', value: `${selected.dmgPct.toFixed(1)}%`, color: dmgColor(selected.dmgPct) },
              { label: 'MMI', value: selected.mmi.toFixed(1) },
              { label: 'PGA', value: `${selected.pga.toFixed(2)}g` },
            ].map(({ label, value, color }) => (
              <div key={label} className="bg-muted rounded-xl p-3 text-center">
                <p className="text-xs font-semibold text-muted-foreground">{label}</p>
                <p className="text-base font-bold mt-0.5" style={{ color, ...mono }}>{value}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">{selected.distKm.toFixed(1)} km from epicenter. Risk of collapse is a generic estimate from the shaking intensity (MMI) at this location, assuming modern building codes. It is not an assessment of this specific building.</p>
        </div>
      )}
    </div>
  )
}
