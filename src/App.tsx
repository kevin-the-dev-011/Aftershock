import 'maplibre-gl/dist/maplibre-gl.css'
import { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import Map, { Marker, Source, Layer } from 'react-map-gl/maplibre'
import type { MapRef, MapMouseEvent } from 'react-map-gl/maplibre'
import {
  Activity, AlertTriangle, ChevronRight, Crosshair, Database, Layers, MapPin, Moon, Shield, Sun, X, Zap, BookOpen, Waves, Route,
} from 'lucide-react'
import { simulate, siteImpact, type SimResult } from './science/simulate.ts'
import { makeRupture } from './science/gmpe.ts'
import { mmiLabel, mmiRoman } from './science/gmice.ts'
import { getVs30, nehrpClass, vs30Region } from './science/vs30.ts'
import { ruptureDurationSec } from './science/rupture.ts'
import { INDOOR_SHARE, TIME_OF_DAY_LABELS, type TimeOfDay, GDP_YEAR, fatalityRate } from './science/loss.ts'
import { analyseRecurrence, type RecurrenceResult } from './science/recurrence.ts'
import { loadFaults, nearestPlausibleFaults, type Fault, type FaultMatch } from './science/faults.ts'
import { infrastructureData, type InfrastructureSite } from './data/infrastructure.ts'
import {
  FACILITY_CATEGORIES, analyseFacilities, facilityRadiusKm, fetchFacilities, type FacilityCategory, type FacilityImpact,
} from './science/facilities.ts'
import { FacilityIcon, FacilityPanel, type FacilityState } from './FacilityUI.tsx'
import GbPanel from './GbPanel.tsx'
import { loadGbModel, type GbModel } from './science/gb.ts'
import {
  ALERT_COLORS, COLLAPSE_BANDS, MAP_STYLE, circleGeoJSON, dmgColor, formatArea, formatCount, formatDuration, formatUsd,
  magnitudeCategory, mmiColor, mono,
} from './ui.ts'

type InfraDamage = InfrastructureSite & { dmgPct: number; lossUsd: number; casualties: number; mmi: number; dist: number }

function SiteIcon({ type, color, size = 16 }: { type: InfrastructureSite['type']; color: string; size?: number }) {
  const c = size / 2
  const s = { fill: color, stroke: 'white', strokeWidth: 1.5, strokeLinejoin: 'round' as const }
  const shapes: Record<string, React.ReactElement> = {
    military: <polygon points={`${c},2 ${size - 2},${size - 2} 2,${size - 2}`} {...s} />,
    federal: <rect x="2" y="2" width={size - 4} height={size - 4} rx="1.5" {...s} />,
    nuclear: <polygon points={`${c},2 ${size - 2},${c} ${c},${size - 2} 2,${c}`} {...s} />,
    critical: <circle cx={c} cy={c} r={c - 2} {...s} />,
  }
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} style={{ display: 'block' }}>{shapes[type] ?? shapes.critical}</svg>
}

function ParamSlider({ label, value, min, max, step, decimals = 0, onChange, unit, badge }: {
  label: string; value: number; min: number; max: number; step: number; decimals?: number
  onChange: (v: number) => void; unit?: string; badge?: string
}) {
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState('')
  const pct = ((value - min) / (max - min)) * 100
  const display = decimals > 0 ? value.toFixed(decimals) : String(value)
  const commit = (str: string) => {
    const n = parseFloat(str)
    if (!isNaN(n)) {
      const c = Math.min(Math.max(n, min), max)
      onChange(decimals > 0 ? parseFloat(c.toFixed(decimals)) : Math.round(c))
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="text-base font-semibold text-foreground shrink-0">{label}</label>
        <div className="flex items-center gap-2 shrink-0">
          <input type="number" min={min} max={max} step={step} value={editing ? raw : display}
            onFocus={() => { setEditing(true); setRaw(display) }} onChange={(e) => setRaw(e.target.value)}
            onBlur={() => { commit(raw); setEditing(false) }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="w-20 text-right text-2xl font-bold bg-transparent border-b-2 border-border focus:border-primary outline-none text-foreground tabular-nums transition-colors py-0.5" style={mono} />
          {unit && <span className="text-sm font-medium text-muted-foreground">{unit}</span>}
          {badge && <span className="text-xs bg-muted text-muted-foreground px-2.5 py-1 rounded-md font-semibold whitespace-nowrap">{badge}</span>}
        </div>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full"
        style={{ background: `linear-gradient(to right, #e63946 0%, #e63946 ${pct}%, var(--slider-track) ${pct}%, var(--slider-track) 100%)` }} />
    </div>
  )
}

function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-muted p-4">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{label}</p>
      <p className="text-2xl font-bold mt-1 text-foreground leading-none" style={mono}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-1.5">{sub}</p>}
    </div>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">{children}</p>
}

function AlertPill({ level }: { level: keyof typeof ALERT_COLORS }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase rounded-full px-2 py-0.5 text-white" style={{ background: ALERT_COLORS[level] }}>
      PAGER {level}
    </span>
  )
}

const TOD: { id: TimeOfDay; icon: string; sub: string }[] = [
  { id: '2am', icon: '🌙', sub: 'Night' }, { id: '2pm', icon: '☀️', sub: 'Day' }, { id: '5pm', icon: '🌆', sub: 'Evening' },
]

export default function App() {
  const [dark, setDark] = useState(() => { try { return localStorage.getItem('seismic-theme') === 'dark' } catch { return false } })
  const toggleDark = () => setDark((d) => { const n = !d; try { localStorage.setItem('seismic-theme', n ? 'dark' : 'light') } catch { /* ignore */ } return n })

  const mapRef = useRef<MapRef>(null)
  const resetView = useCallback(() => mapRef.current?.flyTo({ center: [-98.35, 39.5], zoom: 3.6, duration: 1000 }), [])

  const [epicenter, setEpicenter] = useState<{ lat: number; lng: number } | null>(null)
  const [magnitude, setMagnitude] = useState(6.5)
  const [depthKm, setDepthKm] = useState(10)
  const [depthUnit, setDepthUnit] = useState<'km' | 'mi'>('km')
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('2am')
  const [isSimulating, setIsSimulating] = useState(false)
  const [isShaking, setIsShaking] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<SimResult | null>(null)
  const [showInfra, setShowInfra] = useState(false)
  const [selectedSite, setSelectedSite] = useState<InfraDamage | null>(null)
  const [showMethods, setShowMethods] = useState(false)
  const [faults, setFaults] = useState<Fault[] | null>(null)
  const [faultsMissing, setFaultsMissing] = useState(false)
  const [recur, setRecur] = useState<(RecurrenceResult & { catalogueN: number }) | null>(null)
  const [recurBusy, setRecurBusy] = useState(false)
  const [recurErr, setRecurErr] = useState<string | null>(null)
  const [facOpen, setFacOpen] = useState<Partial<Record<FacilityCategory, boolean>>>({})
  const [facState, setFacState] = useState<Partial<Record<FacilityCategory, FacilityState>>>({})
  const [selFac, setSelFac] = useState<{ cat: FacilityCategory; id: string } | null>(null)
  const facRun = useRef(0)

  const [gbModel, setGbModel] = useState<GbModel | null>(null)
  useEffect(() => { loadFaults().then(setFaults).catch(() => setFaultsMissing(true)) }, [])
  useEffect(() => { loadGbModel().then(setGbModel) }, [])

  const resetOutputs = () => { facRun.current++; setFacOpen({}); setFacState({}); setSelFac(null); setResults(null); setShowInfra(false); setSelectedSite(null); setRecur(null); setRecurErr(null); setError(null) }
  const handleMapClick = useCallback((e: MapMouseEvent) => {
    const { lat, lng } = e.lngLat
    if (lat < 23 || lat > 50 || lng < -127.5 || lng > -64.5) return
    setEpicenter({ lat, lng }); resetOutputs()
  }, [])
  const clearAll = () => { setEpicenter(null); resetOutputs() }

  const handleSimulate = useCallback(async () => {
    if (!epicenter || isSimulating) return
    setIsSimulating(true); resetOutputs()
    setIsShaking(true)
    const shakeDur = Math.min(600 + magnitude * 180, 2200)
    const shakeEnd = Date.now() + shakeDur
    setTimeout(() => setIsShaking(false), shakeDur)
    try {
      setStatus('Computing ground motion…')
      const r = await simulate({ ...epicenter, magnitude, depthKm, timeOfDay }, setStatus)
      const remaining = shakeEnd - Date.now() + 300
      if (remaining > 0) await new Promise((res) => setTimeout(res, remaining))
      setResults(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Simulation failed')
    } finally {
      setStatus(null); setIsSimulating(false)
    }
  }, [epicenter, magnitude, depthKm, timeOfDay, isSimulating])

  const loadFacilities = async (cat: FacilityCategory) => {
    if (!results) return
    const run = facRun.current
    setFacState((s) => ({ ...s, [cat]: { status: 'loading' } }))
    try {
      const radius = facilityRadiusKm(results.radiiKm[5])
      const raw = await fetchFacilities(cat, results.input, radius)
      const data = analyseFacilities(makeRupture(results.input), raw, radius)
      if (run === facRun.current) setFacState((s) => ({ ...s, [cat]: { status: 'done', data } }))
    } catch (e) {
      if (run === facRun.current) setFacState((s) => ({ ...s, [cat]: { status: 'error', message: e instanceof Error ? e.message : 'request failed' } }))
    }
  }
  const toggleFac = (cat: FacilityCategory) => {
    const open = !facOpen[cat]
    setFacOpen((o) => ({ ...o, [cat]: open }))
    if (open && !facState[cat]) loadFacilities(cat)
    if (!open && selFac?.cat === cat) setSelFac(null)
  }
  const selectFac = (cat: FacilityCategory, f: FacilityImpact | null) => {
    setSelFac(f ? { cat, id: f.id } : null)
    if (f) mapRef.current?.flyTo({ center: [f.lng, f.lat], zoom: Math.max(mapRef.current.getZoom(), 10.5), duration: 800 })
  }
  const FAC_CATS = Object.keys(FACILITY_CATEGORIES) as FacilityCategory[]
  const anyFacOpen = FAC_CATS.some((c) => facOpen[c])

  const runRecurrence = async () => {
    if (!epicenter) return
    setRecurBusy(true); setRecurErr(null)
    try { setRecur(await analyseRecurrence(epicenter, 100, 50)) }
    catch (e) { setRecurErr(e instanceof Error ? e.message : 'Could not load the USGS catalogue') }
    finally { setRecurBusy(false) }
  }

  const infraDamages: InfraDamage[] = useMemo(() => {
    if (!results || !epicenter || !showInfra) return []
    const rup = makeRupture(results.input)
    return infrastructureData.map((s) => {
      const r = siteImpact(rup, s, timeOfDay)
      return { ...s, dmgPct: r.damageRatio * 100, lossUsd: r.lossUsd, casualties: r.casualties, mmi: r.mmi, dist: r.distKm }
    }).sort((a, b) => b.dmgPct - a.dmgPct)
  }, [results, epicenter, showInfra, timeOfDay])

  const nearFaults: FaultMatch[] = useMemo(
    () => (epicenter && faults ? nearestPlausibleFaults(epicenter, magnitude, faults, 5) : []),
    [epicenter, faults, magnitude],
  )

  const vs30 = epicenter ? getVs30(epicenter.lat, epicenter.lng) : null
  const depthMax = depthUnit === 'mi' ? 62 : 100
  const depthDisplay = depthUnit === 'mi' ? Math.round(depthKm * 0.62137) : depthKm
  const setDepthDisplay = (v: number) => setDepthKm(depthUnit === 'mi' ? Math.round(v * 1.60934) : v)

  const rad = results?.radiiKm
  const strongR = rad ? (rad[7] > 0 ? rad[7] : rad[6]) : 0
  const modR = rad ? rad[6] : 0
  const strongGeo = results && epicenter && strongR > 0 ? circleGeoJSON(epicenter, strongR) : null
  const modGeo = results && epicenter && modR > 0 ? circleGeoJSON(epicenter, modR) : null
  const rupDur = ruptureDurationSec(magnitude)
  const outOfRange = magnitude < 3 || magnitude > 8.5
  const exposureMax = results ? Math.max(1, ...([5, 6, 7, 8, 9] as const).map((b) => results.exposure[b])) : 1
  const maxFaultM = nearFaults.length ? nearFaults[0].maxMagnitude : null
  void maxFaultM

  return (
    <div className={dark ? 'dark' : ''} style={{ width: '100vw', height: '100vh' }}>
      <div className="w-full h-full flex flex-col bg-background text-foreground overflow-hidden" style={{ animation: isShaking ? 'quake 1.6s cubic-bezier(0.36,0.07,0.19,0.97)' : 'none' }}>
        <header className="h-14 shrink-0 flex items-center justify-between px-5 bg-card border-b border-border shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-primary flex items-center justify-center shrink-0"><Activity className="w-4 h-4 text-white" /></div>
            <div>
              <p className="font-bold text-base text-foreground leading-none">Seismic Simulator</p>
              <p className="text-xs text-muted-foreground mt-0.5">NGA-West2 ground motion · USGS PAGER losses · Census 2020 population</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {results && (
              <div className="hidden sm:flex items-center gap-1.5 text-sm text-muted-foreground bg-muted rounded-lg px-3 py-1.5">
                <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />Assessment active
              </div>
            )}
            <button onClick={toggleDark} className="w-9 h-9 flex items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors text-muted-foreground hover:text-foreground" aria-label="Toggle dark mode">
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <div className="flex-1 flex min-h-0 flex-col md:flex-row">
          <div className="flex-[7] relative min-h-[40vh]">
            <Map ref={mapRef} initialViewState={{ longitude: -98.35, latitude: 39.5, zoom: 3.6 }} style={{ width: '100%', height: '100%' }}
              mapStyle={MAP_STYLE} maxBounds={[-127.5, 22.5, -64.0, 50.2]} minZoom={3} onClick={handleMapClick} cursor={!epicenter ? 'crosshair' : 'default'}>
              {modGeo && (
                <Source id="moderate" type="geojson" data={modGeo}>
                  <Layer id="moderate-fill" type="fill" paint={{ 'fill-color': '#f97316', 'fill-opacity': 0.08 }} />
                  <Layer id="moderate-line" type="line" paint={{ 'line-color': '#f97316', 'line-opacity': 0.6, 'line-width': 1.5, 'line-dasharray': [4, 2] }} />
                </Source>
              )}
              {strongGeo && (
                <Source id="severe" type="geojson" data={strongGeo}>
                  <Layer id="severe-fill" type="fill" paint={{ 'fill-color': '#e63946', 'fill-opacity': 0.16 }} />
                  <Layer id="severe-line" type="line" paint={{ 'line-color': '#e63946', 'line-opacity': 0.9, 'line-width': 2 }} />
                </Source>
              )}
              {showInfra && infraDamages.map((site) => (
                <Marker key={site.id} longitude={site.lng} latitude={site.lat} anchor="center">
                  <button onClick={(e) => { e.stopPropagation(); setSelectedSite(site.id === selectedSite?.id ? null : site) }} title={site.name}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                      filter: selectedSite?.id === site.id ? 'drop-shadow(0 0 6px rgba(249,115,22,0.9))' : 'drop-shadow(0 1px 3px rgba(0,0,0,0.5))',
                      transform: site.dmgPct > 20 ? 'scale(1.25)' : 'scale(1)', transition: 'transform 0.15s, filter 0.15s' }}>
                    <SiteIcon type={site.type} color={dmgColor(site.dmgPct)} size={site.dmgPct > 10 ? 20 : 15} />
                  </button>
                </Marker>
              ))}
              {FAC_CATS.map((cat) => {
                const st = facState[cat]
                if (!facOpen[cat] || st?.status !== 'done') return null
                return st.data.items.map((f) => (
                  <Marker key={f.id} longitude={f.lng} latitude={f.lat} anchor="center">
                    <button onClick={(e) => { e.stopPropagation(); selectFac(cat, selFac?.id === f.id ? null : f) }} title={`${f.name} — ${f.dmgPct.toFixed(1)}% risk of collapse`}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                        filter: selFac?.id === f.id ? 'drop-shadow(0 0 6px rgba(249,115,22,0.95))' : 'drop-shadow(0 1px 3px rgba(0,0,0,0.55))',
                        transform: selFac?.id === f.id ? 'scale(1.35)' : 'scale(1)', transition: 'transform 0.15s, filter 0.15s' }}>
                      <FacilityIcon cat={cat} color={dmgColor(f.dmgPct)} size={18} />
                    </button>
                  </Marker>
                ))
              })}
              {epicenter && (
                <Marker longitude={epicenter.lng} latitude={epicenter.lat} anchor="center">
                  <div style={{ pointerEvents: 'none', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                    <div style={{ position: 'absolute', width: 38, height: 38, borderRadius: '50%', border: '1.5px dashed rgba(230,57,70,0.65)' }} />
                    <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#e63946', border: '2.5px solid white', boxShadow: '0 0 0 3px rgba(230,57,70,0.25), 0 2px 8px rgba(0,0,0,0.3)' }} />
                  </div>
                </Marker>
              )}
            </Map>
            {!epicenter && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-card/90 backdrop-blur border border-border shadow-sm rounded-full px-5 py-2 pointer-events-none">
                <p className="text-sm font-medium text-muted-foreground whitespace-nowrap flex items-center gap-2"><MapPin className="w-3.5 h-3.5" />Click the map to place an epicenter</p>
              </div>
            )}
            <button onClick={resetView} className="absolute top-4 right-4 bg-card/90 backdrop-blur border border-border shadow-sm rounded-xl px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted transition-colors flex items-center gap-2">
              <Crosshair className="w-4 h-4" />Reset view
            </button>
            {results && rad && (
              <div className="absolute bottom-4 left-4 bg-card/92 backdrop-blur border border-border rounded-xl shadow-sm p-4" style={{ minWidth: 200 }}>
                <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2.5">Shaking zones (median MMI)</p>
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5"><div className="w-5 h-0.5 rounded-full bg-red-500 shrink-0" />
                    <span className="text-sm text-foreground">{rad[7] > 0 ? `MMI ≥ VII — ${rad[7].toFixed(0)} km` : `MMI ≥ VI — ${rad[6].toFixed(0)} km`}</span></div>
                  {rad[7] > 0 && <div className="flex items-center gap-2.5"><div className="w-5 shrink-0" style={{ borderTop: '2px dashed #f97316' }} />
                    <span className="text-sm text-foreground">MMI ≥ VI — {rad[6].toFixed(0)} km</span></div>}
                  <p className="text-xs text-muted-foreground">MMI ≥ V: {rad[5].toFixed(0)} km{rad[8] > 0 ? ` · ≥ VIII: ${rad[8].toFixed(0)} km` : ''}</p>
                </div>
                {(showInfra || anyFacOpen) && (
                  <div className="border-t border-border mt-3 pt-3">
                    <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2">Site risk of collapse</p>
                    <div className="space-y-1.5">
                      {COLLAPSE_BANDS.map((b) => (
                        <div key={b.label} className="flex items-center gap-2"><div className="w-3 h-3 rounded-sm shrink-0" style={{ background: b.color }} /><span className="text-sm text-foreground">{b.label} <span className="text-xs text-muted-foreground">{b.range}</span></span></div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <aside className="flex-[3] flex flex-col bg-card border-l border-border min-h-0" style={{ minWidth: 350, maxWidth: 430 }}>
            <div className="flex-1 overflow-y-auto">
              <div className="px-6 py-6 space-y-6">
                <div className="space-y-3">
                  <SectionLabel>Epicenter</SectionLabel>
                  {epicenter ? (
                    <div className="rounded-xl bg-muted p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-base font-bold text-foreground" style={mono}>{epicenter.lat.toFixed(4)}°N, {Math.abs(epicenter.lng).toFixed(4)}°W</p>
                          {vs30 && <p className="text-sm text-muted-foreground mt-1">{vs30Region(epicenter.lat, epicenter.lng).name}<span className="text-muted-foreground/60"> · Vs30 ≈ {vs30} m/s</span></p>}
                        </div>
                        <button onClick={clearAll} className="shrink-0 text-sm text-muted-foreground hover:text-destructive transition-colors font-medium">Clear</button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border-2 border-dashed border-border bg-muted/30 p-5 flex items-center gap-3 text-muted-foreground"><MapPin className="w-5 h-5 shrink-0" /><p className="text-base">Click the map to drop a pin</p></div>
                  )}
                </div>
                <div className="border-t border-border" />

                <div className="space-y-6">
                  <SectionLabel>Earthquake Parameters</SectionLabel>
                  <ParamSlider label="Magnitude" value={magnitude} min={3} max={9} step={0.1} decimals={1} onChange={setMagnitude} unit="Mw" badge={magnitudeCategory(magnitude)} />
                  {outOfRange && <p className="text-xs text-amber-600 dark:text-amber-400 -mt-3">Outside M 3–8.5, where the models are calibrated — treat results as indicative.</p>}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-base font-semibold text-foreground shrink-0">Depth</label>
                      <div className="flex items-center gap-2 shrink-0">
                        <input type="number" min={1} max={depthMax} step={1} value={depthDisplay} onChange={(e) => setDepthDisplay(Number(e.target.value))}
                          onBlur={(e) => { const n = Number(e.target.value); if (!isNaN(n)) setDepthDisplay(Math.min(Math.max(n, 1), depthMax)) }}
                          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                          className="w-20 text-right text-2xl font-bold bg-transparent border-b-2 border-border focus:border-primary outline-none text-foreground tabular-nums transition-colors py-0.5" style={mono} />
                        <div className="flex rounded-lg overflow-hidden border border-border text-xs font-bold">
                          {(['km', 'mi'] as const).map((u) => (
                            <button key={u} onClick={() => setDepthUnit(u)} className={`px-2.5 py-1.5 transition-colors ${depthUnit === u ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`}>{u}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <input type="range" min={1} max={depthMax} step={1} value={depthDisplay} onChange={(e) => setDepthDisplay(Number(e.target.value))} className="w-full"
                      style={{ background: `linear-gradient(to right, #e63946 0%, #e63946 ${((depthDisplay - 1) / (depthMax - 1)) * 100}%, var(--slider-track) ${((depthDisplay - 1) / (depthMax - 1)) * 100}%, var(--slider-track) 100%)` }} />
                    <div className="flex justify-between text-xs font-medium text-muted-foreground"><span>Shallow crust</span><span>Typical ≤ 25 km</span><span>Deep</span></div>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between"><label className="text-base font-semibold text-foreground">Time of Day</label><span className="text-xs text-muted-foreground">scales deaths by occupancy</span></div>
                    <div className="grid grid-cols-3 gap-2">
                      {TOD.map(({ id, icon, sub }) => (
                        <button key={id} onClick={() => setTimeOfDay(id)} className={`flex flex-col items-center gap-1 py-2.5 rounded-xl border-2 transition-all text-sm font-semibold ${timeOfDay === id ? 'border-primary bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:text-foreground hover:border-foreground/20'}`}>
                          <span className="text-lg">{icon}</span><span>{id.toUpperCase()}</span><span className="text-xs font-medium opacity-70">{sub}</span>
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">{TIME_OF_DAY_LABELS[timeOfDay]} · ~{Math.round(INDOOR_SHARE[timeOfDay] * 100)}% of residents indoors (generalisation)</p>
                  </div>
                </div>
                <div className="border-t border-border" />

                <div className="space-y-2">
                  <button onClick={handleSimulate} disabled={!epicenter || isSimulating}
                    className="w-full py-3.5 rounded-xl bg-primary text-white font-bold text-base flex items-center justify-center gap-2.5 hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{ boxShadow: epicenter && !isSimulating ? '0 4px 18px rgba(230,57,70,0.35)' : undefined }}>
                    {isSimulating ? <><Activity className="w-5 h-5 animate-spin" /> Simulating…</> : <><Zap className="w-5 h-5" /> Simulate Earthquake</>}
                  </button>
                  {status && <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted rounded-lg px-3 py-2"><Database className="w-3.5 h-3.5 shrink-0 animate-pulse" />{status}</div>}
                  {error && <p className="text-xs text-destructive">{error}</p>}
                  {!epicenter && !isSimulating && <p className="text-xs text-center text-muted-foreground">Select an epicenter on the map first</p>}
                </div>

                {results && (
                  <div className="space-y-5">
                    <div className="border-t border-border" />
                    <div className="flex items-center justify-between">
                      <div>
                        <SectionLabel>Damage Assessment</SectionLabel>
                        <div className="flex items-center gap-1.5 mt-1">
                          <Database className="w-3 h-3 text-muted-foreground" />
                          <span className={`text-xs font-semibold ${results.populationSource === 'census2020' ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {results.populationSource === 'census2020' ? `Live Census 2020 · ${results.populationNote?.split(' ')[0]} block groups` : 'Estimated population (Census unreachable)'}
                          </span>
                        </div>
                      </div>
                      <button onClick={resetOutputs} className="flex items-center gap-1.5 text-sm font-semibold px-3 py-1.5 rounded-lg border border-border text-muted-foreground hover:border-destructive hover:text-destructive hover:bg-destructive/5 transition-all"><X className="w-3.5 h-3.5" />Clear</button>
                    </div>

                    {results.warnings.length > 0 && (
                      <div className="rounded-xl border border-amber-300/60 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-1">
                        {results.warnings.map((w) => <p key={w} className="text-xs text-amber-700 dark:text-amber-300 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />{w}</p>)}
                      </div>
                    )}

                    <div className="rounded-xl border border-border p-5">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-sm font-semibold text-muted-foreground">Intensity near epicenter</p>
                          <div className="flex items-baseline gap-2.5 mt-1">
                            <span className="text-5xl font-black leading-none" style={{ color: mmiColor(results.epicenter.mmi), ...mono }}>{results.epicenter.mmi.toFixed(1)}</span>
                            <div>
                              <p className="text-lg font-bold" style={{ color: mmiColor(results.epicenter.mmi) }}>MMI {mmiRoman(results.epicenter.mmi)}</p>
                              <p className="text-sm font-medium text-muted-foreground leading-none mt-0.5">{mmiLabel(results.epicenter.mmi)}</p>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 ml-4">
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Median PGA</p>
                          <p className="text-xl font-bold text-foreground mt-1" style={mono}>{results.epicenter.pgaG.toFixed(3)}g</p>
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground mt-3">Median motion on Vs30 {results.epicenter.vs30} m/s ground; actual values vary ±1 MMI unit with local soil &amp; rupture details.</p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <StatTile label="Est. Economic Loss" value={formatUsd(results.economicUsd)} sub={`${formatUsd(results.economicRange.low)} – ${formatUsd(results.economicRange.high)} (P10–P90)`} />
                      <StatTile label="Area MMI ≥ V" value={formatArea(Math.PI * results.radiiKm[5] ** 2)} sub={`radius ${results.radiiKm[5].toFixed(0)} km`} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <StatTile label="Rupture Duration" value={formatDuration(rupDur)} sub={`${results.rupture.lengthKm.toFixed(0)} × ${results.rupture.widthKm.toFixed(0)} km rupture (W&C 1994)`} />
                      <StatTile label="Exposed (MMI ≥ V)" value={formatCount(results.totalExposed)} sub={`of ${formatCount(results.totalPopulation)} within ${results.fetchRadiusKm.toFixed(0)} km`} />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-3"><SectionLabel>Casualty Estimates</SectionLabel></div>
                      <div className="rounded-xl border-2 border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20 p-4 mb-3">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-bold text-red-600 dark:text-red-400 uppercase tracking-wide">Estimated Deaths</p>
                          <AlertPill level={results.fatalityAlert} />
                        </div>
                        <p className="text-4xl font-black text-red-600 dark:text-red-400 mt-1 leading-none" style={mono}>~{formatCount(results.deaths)}</p>
                        <p className="text-xs text-red-500 dark:text-red-400/70 mt-1.5">P10–P90: {formatCount(results.deathsRange.low)} – {formatCount(results.deathsRange.high)} · USGS PAGER empirical model</p>
                      </div>
                      <div className="rounded-xl border border-border p-4" style={{ borderLeftWidth: 3, borderLeftColor: '#f97316' }}>
                        <p className="text-xs font-bold uppercase tracking-wide" style={{ color: '#f97316' }}>Injuries (rough)</p>
                        <p className="text-3xl font-black leading-none mt-1" style={{ color: '#f97316', ...mono }}>~{formatCount(results.injuries)}</p>
                        <p className="text-xs text-muted-foreground mt-1">{formatCount(results.injuriesRange.low)} – {formatCount(results.injuriesRange.high)} · ≈35 injured per death (PAGER has no injury model)</p>
                      </div>
                      {gbModel && <div className="mt-3"><GbPanel model={gbModel} result={results} /></div>}
                      <p className="text-xs text-muted-foreground mt-2">Ranges are 80 % intervals of a lognormal loss distribution; real casualty counts can fall well outside them, especially for single-building failures.</p>
                    </div>

                    <div className="rounded-xl border border-border p-4">
                      <SectionLabel>Population by shaking intensity</SectionLabel>
                      <div className="mt-3 space-y-2">
                        {([9, 8, 7, 6, 5] as const).map((b) => (
                          <div key={b} className="flex items-center gap-2 text-xs">
                            <span className="w-14 font-semibold text-foreground shrink-0">MMI {mmiRoman(b)}{b === 9 ? '+' : ''}</span>
                            <div className="flex-1 h-2.5 rounded-full bg-muted overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(results.exposure[b] / exposureMax) * 100}%`, background: mmiColor(b) }} /></div>
                            <span className="w-14 text-right tabular-nums text-muted-foreground" style={mono}>{formatCount(results.exposure[b])}</span>
                            <span className="w-12 text-right tabular-nums text-muted-foreground" style={mono} title="PAGER fatality rate">{(fatalityRate(b) * 1e5).toFixed(fatalityRate(b) * 1e5 < 10 ? 1 : 0)}</span>
                          </div>
                        ))}
                        <p className="text-[11px] text-muted-foreground">Last column: PAGER deaths per 100,000 exposed. Populations below MMI V contribute no modelled losses.</p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border p-4">
                      <SectionLabel>Site Conditions &amp; Model</SectionLabel>
                      <p className="text-base font-semibold text-foreground mt-2">{nehrpClass(results.epicenter.vs30)}</p>
                      <p className="text-sm text-muted-foreground mt-0.5">Vs30 ≈ {results.epicenter.vs30} m/s (regional estimate)</p>
                      <p className="text-sm text-muted-foreground mt-1">{results.rupture.region}</p>
                    </div>

                    {/* Recurrence */}
                    <div className="rounded-xl border border-border p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <SectionLabel>Local seismicity (USGS ComCat)</SectionLabel>
                        <Waves className="w-4 h-4 text-muted-foreground" />
                      </div>
                      {!recur && (
                        <button onClick={runRecurrence} disabled={recurBusy} className="w-full py-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted transition-colors disabled:opacity-50">
                          {recurBusy ? 'Querying USGS catalogue…' : 'Estimate recurrence (100 km, 50 yr)'}
                        </button>
                      )}
                      {recurErr && <p className="text-xs text-destructive">{recurErr}</p>}
                      {recur && (
                        <div className="space-y-2 text-sm">
                          <div className="grid grid-cols-3 gap-2">
                            <StatTile label="b-value" value={recur.b.toFixed(2)} sub={`± ${recur.bErr.toFixed(2)}`} />
                            <StatTile label="Mc" value={recur.mc.toFixed(1)} sub={`${recur.n} events`} />
                            <StatTile label="Max seen" value={recur.maxObserved.toFixed(1)} sub="in 50 yr" />
                          </div>
                          <p className="text-foreground">M ≥ {magnitude.toFixed(1)}: about <b>1 per {recur.returnPeriodYears(magnitude) >= 10 ? Math.round(recur.returnPeriodYears(magnitude)).toLocaleString() : recur.returnPeriodYears(magnitude).toFixed(1)} yr</b> within 100 km (declustered; {(recur.probability(magnitude, 50) * 100).toFixed(recur.probability(magnitude, 50) < 0.1 ? 1 : 0)}% chance in 50 yr, Poisson).</p>
                          {(recur.extrapolated(magnitude) || recur.lowCount) && (
                            <p className="text-xs text-amber-600 dark:text-amber-400">{recur.extrapolated(magnitude) ? 'Extrapolated well beyond the largest observed event — the real rate for large events is poorly constrained by 50 yr of small quakes. ' : ''}{recur.lowCount ? 'Few events: b-value is uncertain.' : ''}</p>
                          )}
                          <p className="text-xs text-muted-foreground">Gutenberg–Richter, Aki–Utsu MLE, Gardner–Knopoff declustering. Not a substitute for USGS National Seismic Hazard Model rates.</p>
                        </div>
                      )}
                    </div>

                    {/* Faults */}
                    <div className="rounded-xl border border-border p-4 space-y-2">
                      <div className="flex items-center justify-between"><SectionLabel>Faults that could host M{magnitude.toFixed(1)}</SectionLabel><Route className="w-4 h-4 text-muted-foreground" /></div>
                      {faultsMissing && <p className="text-xs text-muted-foreground">Fault dataset not bundled in this build (see README: export faults.json from your parquet file).</p>}
                      {faults && nearFaults.length === 0 && <p className="text-xs text-muted-foreground">No mapped fault within 300 km is long enough to host this magnitude (Wells &amp; Coppersmith 1994).</p>}
                      {nearFaults.map(({ fault, distanceKm, maxMagnitude }) => (
                        <div key={fault.id} className="flex items-start justify-between gap-2 text-sm">
                          <div className="min-w-0"><p className="font-medium text-foreground truncate">{fault.name}</p><p className="text-xs text-muted-foreground">{fault.lengthKm.toFixed(0)} km · {fault.slipSense || fault.style}{fault.slipRate != null ? ` · ${fault.slipRate} mm/yr` : ''}</p></div>
                          <div className="text-right shrink-0"><p className="font-bold tabular-nums" style={mono}>{distanceKm.toFixed(0)} km</p><p className="text-xs text-muted-foreground">Mmax {maxMagnitude.toFixed(1)}</p></div>
                        </div>
                      ))}
                    </div>

                    <div className="border-t border-border" />
                    <div className="space-y-3">
                      <button onClick={() => setShowInfra((v) => !v)} className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all text-base font-semibold ${showInfra ? 'border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/30 text-orange-700 dark:text-orange-400' : 'border-border hover:border-foreground/20 text-foreground hover:bg-muted'}`}>
                        <div className="flex items-center gap-2.5"><Shield className="w-5 h-5" />Gov &amp; Military Infrastructure</div>
                        <ChevronRight className={`w-5 h-5 transition-transform ${showInfra ? 'rotate-90' : ''}`} />
                      </button>
                      {showInfra && infraDamages.length > 0 && (
                        <div className="rounded-xl border border-border overflow-hidden">
                          <div className="max-h-60 overflow-y-auto divide-y divide-border">
                            {infraDamages.slice(0, 20).map((site) => (
                              <button key={site.id} onClick={() => setSelectedSite(site.id === selectedSite?.id ? null : site)} className={`w-full flex items-center justify-between px-4 py-3 text-left transition-colors hover:bg-muted ${selectedSite?.id === site.id ? 'bg-muted' : ''}`}>
                                <div className="flex items-center gap-3 min-w-0"><SiteIcon type={site.type} color={dmgColor(site.dmgPct)} size={16} /><span className="text-sm font-medium text-foreground truncate">{site.name}</span></div>
                                <div className="flex items-center gap-2 shrink-0 ml-2">
                                  <span className="text-sm font-bold tabular-nums" style={{ color: dmgColor(site.dmgPct) }}>{site.dmgPct.toFixed(site.dmgPct < 10 ? 1 : 0)}%</span>
                                  {site.lossUsd > 1e6 && <span className="text-xs text-muted-foreground">{formatUsd(site.lossUsd)}</span>}
                                </div>
                              </button>
                            ))}
                          </div>
                          {infraDamages.filter((s) => s.dmgPct < 0.1).length > 0 && (
                            <div className="px-4 py-2.5 border-t border-border bg-muted/40 flex items-center gap-2 text-muted-foreground"><Layers className="w-3.5 h-3.5" /><span className="text-sm">{infraDamages.filter((s) => s.dmgPct < 0.1).length} facilities with negligible damage</span></div>
                          )}
                        </div>
                      )}
                      {selectedSite && showInfra && (
                        <div className="rounded-xl border border-border p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide capitalize">{selectedSite.type} facility</p>
                              <p className="text-base font-bold text-foreground mt-0.5 leading-snug">{selectedSite.name}</p>
                              <p className="text-sm text-muted-foreground mt-0.5">{selectedSite.description}</p>
                            </div>
                            <button onClick={() => setSelectedSite(null)} className="text-muted-foreground hover:text-foreground ml-1 shrink-0 mt-0.5"><X className="w-4 h-4" /></button>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {[{ label: 'Damage', value: `${selectedSite.dmgPct.toFixed(1)}%`, color: dmgColor(selectedSite.dmgPct) }, { label: 'Est. Loss', value: formatUsd(selectedSite.lossUsd) }, { label: 'Casualties', value: `~${formatCount(selectedSite.casualties)}` }].map(({ label, value, color }) => (
                              <div key={label} className="bg-muted rounded-xl p-3 text-center"><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className="text-base font-bold mt-0.5" style={{ color }}>{value}</p></div>
                            ))}
                          </div>
                          <p className="text-xs text-muted-foreground">{selectedSite.dist.toFixed(0)} km from epicenter · MMI {selectedSite.mmi.toFixed(1)} at site</p>
                          <p className="text-[11px] text-muted-foreground">Generic MMI→damage-ratio curve; personnel and replacement values are illustrative placeholders.</p>
                        </div>
                      )}
                    </div>
                    <div className="space-y-3">
                      {FAC_CATS.map((cat) => (
                        <FacilityPanel key={cat} cat={cat} title={FACILITY_CATEGORIES[cat].title} open={!!facOpen[cat]} state={facState[cat]}
                          selectedId={selFac?.cat === cat ? selFac.id : null} onToggle={() => toggleFac(cat)}
                          onSelect={(f) => selectFac(cat, f)} onRetry={() => loadFacilities(cat)} />
                      ))}
                    </div>
                  </div>
                )}

                <div className="border-t border-border pt-4">
                  <button onClick={() => setShowMethods((v) => !v)} className="w-full flex items-center justify-between text-sm font-semibold text-foreground">
                    <span className="flex items-center gap-2"><BookOpen className="w-4 h-4" />Methods, data &amp; limitations</span>
                    <ChevronRight className={`w-4 h-4 transition-transform ${showMethods ? 'rotate-90' : ''}`} />
                  </button>
                  {showMethods && (
                    <div className="mt-3 space-y-2 text-xs text-muted-foreground leading-relaxed">
                      <p><b className="text-foreground">Rupture:</b> Wells &amp; Coppersmith (1994) length/width scaling; finite-fault distances averaged over strike directions (the strike is unknown).</p>
                      <p><b className="text-foreground">Ground motion:</b> Boore et al. (2014) NGA-West2 west of ~104.5°W; Atkinson &amp; Boore (2006, 2011 stress-drop modification) in the central/eastern US. Cross-checked against OpenQuake to numerical precision. Median values only.</p>
                      <p><b className="text-foreground">Intensity:</b> Worden et al. (2012) PGA→MMI as used by USGS ShakeMap.</p>
                      <p><b className="text-foreground">Population:</b> 2020 Census block groups (TIGERweb), counted within the MMI ≥ IV–V footprint (max 250 km).</p>
                      <p><b className="text-foreground">Losses:</b> USGS PAGER empirical model (Jaiswal &amp; Wald 2010/2013), US parameters; GDP per capita {GDP_YEAR} (World Bank). PAGER alert colours follow its 1/100/1000-death and $1M/$100M/$1B thresholds.</p>
                      <p><b className="text-foreground">Generalisations:</b> time-of-day occupancy factor; injuries ≈ 35× deaths; coarse regional Vs30; infrastructure damage curve and inventory values are illustrative.</p>
                      {gbModel && <p><b className="text-foreground">Machine learning:</b> a gradient-boosting model (scikit-learn, exported to JSON and run in your browser) learns corrections to PAGER's death estimate from {gbModel.training.events_used.toLocaleString()} real earthquakes in the USGS PAGER ExpoCat ({gbModel.training.years[0]}–{gbModel.training.years[1]}). Validated on held-out years and by grouped cross-validation against PAGER; metrics are shown in the ML panel. Source and code: ml/ folder.</p>}
                      <p><b className="text-foreground">Facilities:</b> hospitals, fire/EMS and ambulance stations, police stations and city/town halls come live from The National Map Structures service (USGS). The nearest 25 are shown. “DoW Sites” are the centre points of DoD installations, ranges and training areas from the MIRTA service (boundaries are not used). Risk of collapse is a generic estimate from the shaking (MMI) at each location, assuming modern building codes, not building-specific.</p>
                      <p><b className="text-foreground">Not modelled:</b> building inventory, fires, tsunami, liquefaction/landslides, aftershocks, directivity, basin effects, response and healthcare capacity.</p>
                    </div>
                  )}
                </div>
                <div className="flex items-start gap-2.5 pt-1 pb-2 text-muted-foreground/70">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <p className="text-xs leading-relaxed">Educational scenario tool. Order-of-magnitude estimates with large uncertainty; not for emergency planning or official use.</p>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
