/**
 * Community facilities from The National Map "Structures" service (USGS):
 *   https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer
 * Queried live from the browser (ArcGIS REST /query, bounding-box envelope, paged at 2000 records).
 *
 * The service lists each layer twice (a "Labels" group and a "Features" group, same data), so every layer has a
 * primary id and an alternate id that is used if the primary request fails.
 *
 * Damage is NOT facility-specific: shaking at the site (same ground-motion model as the rest of the app) is
 * converted to a generic MMI -> mean damage ratio (see damageRatioAt in simulate.ts). It is an indicator of how
 * hard each location is shaken, not an engineering assessment of that building.
 */
import { type LatLng, bboxAround, haversineKm } from './geo.ts'
import type { RuptureModel } from './gmpe.ts'
import { damageRatioAt, mmiAt } from './simulate.ts'

export type FacilityCategory = 'hospitals' | 'ems' | 'police' | 'cityhalls'

export const STRUCTURES_URL = 'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer'

interface LayerDef { id: number; alt: number; kind: string }
export const FACILITY_CATEGORIES: Record<FacilityCategory, { title: string; layers: LayerDef[] }> = {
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

async function queryLayer(layerId: number, kind: string, center: LatLng, radiusKm: number, signal?: AbortSignal): Promise<RawFacility[]> {
  const bb = bboxAround(center, radiusKm)
  const out: RawFacility[] = []
  let offset = 0
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({
      where: '1=1',
      geometry: `${bb.west},${bb.south},${bb.east},${bb.north}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: 'OBJECTID,NAME,ADDRESS,CITY,STATE',
      returnGeometry: 'true', orderByFields: 'OBJECTID',
      resultOffset: String(offset), resultRecordCount: '2000', f: 'json',
    })
    const j = await getJson(`${STRUCTURES_URL}/${layerId}/query?${qs}`, signal)
    const feats: any[] = j.features ?? []
    for (const f of feats) {
      const g = f.geometry, a = f.attributes ?? {}
      if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) continue
      const addr = [a.ADDRESS, a.CITY, a.STATE].filter((s: unknown) => typeof s === 'string' && s.trim()).join(', ')
      out.push({ id: `${layerId}-${a.OBJECTID}`, name: (a.NAME || 'Unnamed facility').toString().trim(), kind, address: addr, lat: g.y, lng: g.x })
    }
    if (!j.exceededTransferLimit || feats.length === 0) break
    offset += feats.length
  }
  return out
}

/** Fetch every facility of a category inside the bounding box of the circle (primary layer id, alternate on failure). */
export async function fetchFacilities(
  cat: FacilityCategory, center: LatLng, radiusKm: number, signal?: AbortSignal,
): Promise<RawFacility[]> {
  const all: RawFacility[] = []
  for (const l of FACILITY_CATEGORIES[cat].layers) {
    try {
      all.push(...(await queryLayer(l.id, l.kind, center, radiusKm, signal)))
    } catch (e) {
      if (signal?.aborted) throw e
      all.push(...(await queryLayer(l.alt, l.kind, center, radiusKm, signal)))
    }
  }
  return all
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
