/**
 * Community facilities from The National Map "Structures" service (USGS):
 *   https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer
 * Queried live from the browser (ArcGIS REST /query, bounding-box envelope, paged at 2000 records).
 *
 * The service lists each layer twice (a "Labels" group and a "Features" group); both are queried and merged.
 *
 * Damage is NOT facility-specific: shaking at the site (same ground-motion model as the rest of the app) is
 * converted to a generic MMI -> mean damage ratio (see damageRatioAt in simulate.ts). It is an indicator of how
 * hard each location is shaken, not an engineering assessment of that building.
 */
import { type LatLng, bboxAround, haversineKm } from './geo.ts'
import type { RuptureModel } from './gmpe.ts'
import { damageRatioAt, mmiAt } from './simulate.ts'

export type FacilityCategory = 'dow' | 'hospitals' | 'ems' | 'police' | 'cityhalls'

export const STRUCTURES_URL = 'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer'

/** Military Installations, Ranges and Training Areas (MIRTA) "DoD Sites - Point" layer. Only the site centre points (layer 0) are used, never the boundary polygons (layer 1). */
export const MIRTA_URL = 'https://services7.arcgis.com/n1YM8pTrFmm7L4hs/arcgis/rest/services/mirta/FeatureServer'

interface LayerDef { id: number; alt: number; kind: string; url?: string }
export const FACILITY_CATEGORIES: Record<FacilityCategory, { title: string; layers: LayerDef[] }> = {
  dow: { title: 'DoW Sites', layers: [{ id: 0, alt: 0, kind: 'DoW site (centre point)', url: MIRTA_URL }] },
  hospitals: { title: 'Hospitals & Medical Centers', layers: [{ id: 14, alt: 49, kind: 'Hospital / medical center' }] },
  ems: {
    title: 'EMS',
    layers: [
      { id: 16, alt: 51, kind: 'Fire / EMS station' },
      { id: 15, alt: 50, kind: 'Ambulance service' },
    ],
  },
  police: { title: 'Police Stations', layers: [{ id: 18, alt: 53, kind: 'Police station' }] },
  cityhalls: { title: 'City & Town Halls', layers: [{ id: 4, alt: 39, kind: 'City / town hall' }] },
}

export interface RawFacility extends LatLng { id: string; name: string; kind: string; address: string }
export interface FacilityImpact extends RawFacility { distKm: number; mmi: number; pga: number; dmgPct: number }

export const MAX_FACILITIES_SHOWN = 25
export const facilityRadiusKm = (mmi5RadiusKm: number) => Math.min(100, Math.max(25, mmi5RadiusKm))

async function getJson(url: string, signal?: AbortSignal, timeoutMs = 30000): Promise<any> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  const onAbort = () => ctrl.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const r = await fetch(url, { signal: ctrl.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const j = await r.json()
    if (j?.error) throw new Error(j.error.message ?? 'service error')
    return j
  } finally {
    clearTimeout(t)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Attribute lookup that ignores key case (ArcGIS returns the schema's spelling, which differs between layers). */
function attr(a: Record<string, unknown>, key: string): string {
  const k = Object.keys(a).find((x) => x.toUpperCase() === key)
  const v = k ? a[k] : undefined
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim()
}

/** Per-layer counts from the most recent load, printed to the browser console for debugging. */
export const facilityDiagnostics: Record<string, string> = {}

async function queryLayer(baseUrl: string, layerId: number, kind: string, center: LatLng, radiusKm: number, signal?: AbortSignal): Promise<RawFacility[]> {
  const bb = bboxAround(center, radiusKm)
  const out: RawFacility[] = []
  let offset = 0
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({
      where: '1=1',
      geometry: JSON.stringify({ xmin: bb.west, ymin: bb.south, xmax: bb.east, ymax: bb.north, spatialReference: { wkid: 4326 } }),
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: '*',
      returnGeometry: 'true',
      resultOffset: String(offset), resultRecordCount: '1000', f: 'json',
    })
    const j = await getJson(`${baseUrl}/${layerId}/query?${qs}`, signal)
    const feats: any[] = j.features ?? []
    for (const f of feats) {
      const g = f.geometry, a = f.attributes ?? {}
      if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) continue
      const addr = [attr(a, 'ADDRESS'), attr(a, 'CITY'), attr(a, 'STATE') || attr(a, 'STATE_TERR') || attr(a, 'STATENAMECODE')].filter(Boolean).join(', ')
      const name = attr(a, 'NAME') || attr(a, 'SITE_NAME') || attr(a, 'SITENAME') || attr(a, 'ADDRESSBUILDINGNAME') || `${kind} (name not in dataset)`
      const oid = attr(a, 'PERMANENT_IDENTIFIER') || attr(a, 'OBJECTID')
      const comp = attr(a, 'COMPONENT') || attr(a, 'SITEREPORTINGCOMPONENT')
      out.push({ id: oid ? `${baseUrl === STRUCTURES_URL ? '' : 'm'}${oid}` : `${g.y.toFixed(5)},${g.x.toFixed(5)}`, name, kind: comp ? `${kind} · ${comp}` : kind, address: addr, lat: g.y, lng: g.x })
    }
    if (!j.exceededTransferLimit || feats.length === 0) break
    offset += feats.length
  }
  return out
}

/**
 * Fetch every facility of a category inside the bounding box of the circle. The service publishes each layer
 * twice (Labels group / Features group). Both copies are queried and merged (duplicates removed by identifier or
 * by name + ~10 m position) so a sparse or label-only copy can't hide structures that the other copy has.
 */
export async function fetchFacilities(
  cat: FacilityCategory, center: LatLng, radiusKm: number, signal?: AbortSignal,
): Promise<RawFacility[]> {
  const merged = new Map<string, RawFacility>()
  const keyOf = (f: RawFacility) => `${f.name.toLowerCase()}|${f.lat.toFixed(4)}|${f.lng.toFixed(4)}`
  let lastErr: unknown = null, anyOk = false
  for (const l of FACILITY_CATEGORIES[cat].layers) {
    const base = l.url ?? STRUCTURES_URL
    for (const id of new Set([l.id, l.alt])) {
      try {
        const rows = await queryLayer(base, id, l.kind, center, radiusKm, signal)
        anyOk = true
        facilityDiagnostics[`${cat}/layer ${id}`] = `${rows.length} features`
        for (const r of rows) {
          const k = keyOf(r)
          const prev = merged.get(k)
          // prefer a record that has a real name over one with the placeholder
          if (!prev || (/name not in dataset/.test(prev.name) && !/name not in dataset/.test(r.name))) merged.set(k, r)
        }
      } catch (e) {
        if (signal?.aborted) throw e
        lastErr = e
        facilityDiagnostics[`${cat}/layer ${id}`] = `failed: ${(e as Error).message}`
      }
    }
  }
  if (!anyOk && lastErr) throw lastErr
  console.info('[facilities]', cat, facilityDiagnostics)
  return [...merged.values()]
}

export interface FacilitySummary {
  items: FacilityImpact[]   // nearest first
  totalFound: number        // within radius
  radiusKm: number
  mmi7Plus: number          // of the listed items
  meanDmgPct: number
}

/** Pure analysis step: distance filter -> nearest N -> shaking & damage at each. */
export function analyseFacilities(
  rup: RuptureModel, raw: RawFacility[], radiusKm: number, n = MAX_FACILITIES_SHOWN,
): FacilitySummary {
  const seen = new Set<string>()
  const near = raw
    .map((f) => ({ f, d: haversineKm(rup.quake, f) }))
    .filter(({ f, d }) => d <= radiusKm && !seen.has(f.id) && (seen.add(f.id), true))
    .sort((a, b) => a.d - b.d)
  const items = near.slice(0, n).map(({ f, d }) => {
    const m = mmiAt(rup, f)
    return { ...f, distKm: d, mmi: m.mmi, pga: m.pga, dmgPct: damageRatioAt(m.mmi) * 100 }
  })
  return {
    items, totalFound: near.length, radiusKm,
    mmi7Plus: items.filter((i) => i.mmi >= 6.5).length,
    meanDmgPct: items.length ? items.reduce((s, i) => s + i.dmgPct, 0) / items.length : 0,
  }
}
