import type { GeoJSON } from 'geojson'

export const mono = { fontFamily: "'JetBrains Mono', monospace" } as const

export function formatUsd(usd: number): string {
  if (usd < 1e3) return '$0'
  if (usd < 1e6) return `$${(usd / 1e3).toFixed(0)}K`
  if (usd < 1e9) return `$${(usd / 1e6).toFixed(1)}M`
  if (usd < 1e12) return `$${(usd / 1e9).toFixed(2)}B`
  return `$${(usd / 1e12).toFixed(2)}T`
}
export function formatCount(n: number): string {
  if (n < 0.5) return '0'
  if (n < 1000) return Math.round(n).toLocaleString()
  if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}K`
  return `${(n / 1e6).toFixed(1)}M`
}
export const formatArea = (km2: number) => (km2 > 1000 ? `${(km2 / 1000).toFixed(0)}K km²` : `${km2.toFixed(0)} km²`)
export const formatDuration = (s: number) => (s < 60 ? `${s.toFixed(0)}s` : `${(s / 60).toFixed(1)} min`)

export function mmiColor(mmi: number): string {
  if (mmi < 4) return '#94a3b8'
  if (mmi < 5) return '#84cc16'
  if (mmi < 6) return '#eab308'
  if (mmi < 7) return '#f97316'
  if (mmi < 8) return '#ef4444'
  if (mmi < 9) return '#dc2626'
  return '#7f1d1d'
}
/** Risk-of-collapse bands (percent). Same colours as before, new thresholds. */
export const COLLAPSE_BANDS = [
  { max: 1.5, color: '#22c55e', label: 'Negligible', range: '< 1.5%' },
  { max: 3, color: '#eab308', label: 'Moderate', range: '1.5–2.99%' },
  { max: 4.5, color: '#f97316', label: 'Significant', range: '3.0–4.49%' },
  { max: 6, color: '#ef4444', label: 'Severe', range: '4.5–5.99%' },
  { max: Infinity, color: '#b91c1c', label: 'Critical', range: '≥ 6%' },
] as const
export function dmgColor(pct: number): string {
  // compare on the value as displayed (2 decimals) so 1.499 -> 1.50 falls in the Moderate band
  const v = Math.round(pct * 100) / 100
  return (COLLAPSE_BANDS.find((b) => v < b.max) ?? COLLAPSE_BANDS[4]).color
}
export const ALERT_COLORS = { green: '#22c55e', yellow: '#eab308', orange: '#f97316', red: '#dc2626' } as const

export function magnitudeCategory(m: number): string {
  if (m < 4) return 'Minor'
  if (m < 5) return 'Light'
  if (m < 6) return 'Moderate'
  if (m < 7) return 'Strong'
  if (m < 8) return 'Major'
  return 'Great'
}

export function circleGeoJSON(center: { lat: number; lng: number }, radiusKm: number): GeoJSON {
  const n = 72
  const lat0 = center.lat * (Math.PI / 180)
  const coords: [number, number][] = []
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI
    const dlat = (radiusKm / 6371) * Math.cos(a)
    const dlng = ((radiusKm / 6371) * Math.sin(a)) / Math.cos(lat0)
    coords.push([center.lng + dlng * (180 / Math.PI), center.lat + dlat * (180 / Math.PI)])
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] }, properties: {} }
}

export const MAP_STYLE = {
  version: 8 as const,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {
    satellite: {
      type: 'raster' as const,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256, attribution: 'Tiles © Esri', maxzoom: 19,
    },
    labels: {
      type: 'raster' as const,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256, maxzoom: 19,
    },
  },
  layers: [
    { id: 'satellite-layer', type: 'raster' as const, source: 'satellite' },
    { id: 'labels-layer', type: 'raster' as const, source: 'labels', paint: { 'raster-opacity': 0.8 } },
  ],
}
