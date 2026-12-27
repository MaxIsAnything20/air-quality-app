import { PurpleAirReading, aqiLevelFromValue, pm25ToAqi } from '../types'
import { ApiNotConfiguredError } from './apiError'

// Always our own `/api/purpleair` path — handled by the Vite dev middleware
// in dev (vite.config.ts) and by api/purpleair.ts in production. Same
// pattern as airnow.ts: neither the client nor this file ever sees
// PURPLEAIR_API_KEY, the server layer attaches it as the X-API-Key header.
// See README "Deploying this for real".
const BASE_URL = '/api/purpleair'

const FIELDS = [
  'name',
  'latitude',
  'longitude',
  'pm2.5_cf_1',
  'pm2.5_cf_1_a',
  'pm2.5_cf_1_b',
  'humidity',
  'last_seen'
]

interface PurpleAirApiResponse {
  fields: string[]
  data: (string | number | null)[][]
}

/**
 * EPA's US-wide PM2.5 correction for PurpleAir sensors, as used on the
 * AirNow Fire and Smoke Map (Barkjohn et al., EPA). PurpleAir's raw cf_1
 * reading runs high compared with official monitors, so this is applied
 * before converting to AQI.
 *
 * The original single equation (0.524 * PA - 0.0862 * RH + 5.75) was fit on
 * mostly low-concentration data and strongly UNDER-predicts in heavy smoke,
 * which is exactly when this app matters most. EPA's extended version is
 * piecewise in the raw reading (x = pm2.5_cf_1, RH = relative humidity %):
 *
 *   x < 30          0.524x - 0.0862RH + 5.75
 *   30 <= x < 50    blend of the low and mid equations
 *   50 <= x < 210   0.786x - 0.0862RH + 5.75
 *   210 <= x < 260  blend of the mid and high equations
 *   x >= 260        2.966 + 0.69x + 8.84e-4 * x^2
 *
 * Blends are linear in x so the curve has no jumps at the boundaries.
 */
export function applyEpaCorrection(pm25Raw: number, humidity: number): number {
  const x = Math.max(0, pm25Raw)
  const low = 0.524 * x - 0.0862 * humidity + 5.75
  const mid = 0.786 * x - 0.0862 * humidity + 5.75
  const high = 2.966 + 0.69 * x + 8.84e-4 * x * x

  let corrected: number
  if (x < 30) {
    corrected = low
  } else if (x < 50) {
    const w = x / 20 - 3 / 2 // 0 at x=30, 1 at x=50
    corrected = w * mid + (1 - w) * low
  } else if (x < 210) {
    corrected = mid
  } else if (x < 260) {
    const w = x / 50 - 21 / 5 // 0 at x=210, 1 at x=260
    corrected = w * high + (1 - w) * mid
  } else {
    corrected = high
  }
  return Math.max(0, corrected)
}

/**
 * Each outdoor PurpleAir has two laser counters (channels A and B), and the
 * combined pm2.5_cf_1 field is their average. If one channel fails or gets
 * dirty it can read far too high, which drags the average up and can trigger
 * a false divergence alert. Following EPA's data-cleaning approach for the
 * Fire and Smoke Map, a reading is dropped when the channels disagree by more
 * than 5 ug/m3 AND by more than 70% of their mean. Both conditions are
 * needed: at very low readings a few ug/m3 is a big percentage but harmless,
 * and at high readings a fixed gap of 5 is normal noise.
 * Returns true when the reading should be trusted. If a sensor only reports
 * one channel (or neither), there is nothing to compare, so it's kept.
 */
export function channelsAgree(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true
  const diff = Math.abs(a - b)
  const mean = (a + b) / 2
  if (mean <= 0) return true
  return !(diff > 5 && diff / mean > 0.7)
}

export interface BoundingBox {
  nwLat: number
  nwLng: number
  seLat: number
  seLng: number
}

/** A roughly-square bounding box (in degrees) around a point, `radiusKm` out
 *  in each direction — PurpleAir's search API filters by box, not radius. */
export function boundingBoxAround(lat: number, lng: number, radiusKm: number): BoundingBox {
  const latDelta = radiusKm / 111
  const lngDelta = radiusKm / (111 * Math.cos((lat * Math.PI) / 180))
  return {
    nwLat: lat + latDelta,
    nwLng: lng - lngDelta,
    seLat: lat - latDelta,
    seLng: lng + lngDelta
  }
}

export async function fetchPurpleAirSensors(box: BoundingBox): Promise<PurpleAirReading[]> {
  const params = new URLSearchParams({
    fields: FIELDS.join(','),
    location_type: '0', // outside sensors only, excludes indoor units
    max_age: '3600', // drop anything that hasn't reported in the last hour
    nwlat: String(box.nwLat),
    nwlng: String(box.nwLng),
    selat: String(box.seLat),
    selng: String(box.seLng)
  })

  const res = await fetch(`${BASE_URL}/v1/sensors?${params}`)
  if (res.status === 501) {
    const body = await res.json().catch(() => null)
    throw new ApiNotConfiguredError(body?.error ?? 'PurpleAir API key is not configured on the server.')
  }
  if (!res.ok) {
    throw new Error(`PurpleAir request failed: ${res.status}`)
  }

  const body: PurpleAirApiResponse = await res.json()
  const idx = (field: string) => body.fields.indexOf(field)
  const nameIdx = idx('name')
  const latIdx = idx('latitude')
  const lngIdx = idx('longitude')
  const pm25Idx = idx('pm2.5_cf_1')
  const pm25AIdx = idx('pm2.5_cf_1_a')
  const pm25BIdx = idx('pm2.5_cf_1_b')
  const humidityIdx = idx('humidity')
  const lastSeenIdx = idx('last_seen')
  const sensorIndexIdx = idx('sensor_index')

  const now = Date.now()

  return body.data
    .map((row): PurpleAirReading | null => {
      const lat = Number(row[latIdx])
      const lng = Number(row[lngIdx])
      const pm25Raw = Number(row[pm25Idx])
      const humidity = Number(row[humidityIdx])
      const lastSeen = Number(row[lastSeenIdx]) // unix seconds
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(pm25Raw)) return null

      // Skip sensors whose two internal channels disagree: one of them is
      // probably faulty, so the averaged reading can't be trusted.
      const pm25A = pm25AIdx >= 0 ? Number(row[pm25AIdx] ?? NaN) : NaN
      const pm25B = pm25BIdx >= 0 ? Number(row[pm25BIdx] ?? NaN) : NaN
      if (!channelsAgree(pm25A, pm25B)) return null

      const pm25 = applyEpaCorrection(pm25Raw, Number.isFinite(humidity) ? humidity : 50)
      const aqi = pm25ToAqi(pm25)

      return {
        id: Number(row[sensorIndexIdx]) || 0,
        name: String(row[nameIdx] ?? 'Unnamed sensor'),
        lat,
        lng,
        pm25: Math.round(pm25 * 10) / 10,
        aqi,
        level: aqiLevelFromValue(aqi),
        updatedMinutesAgo: Number.isFinite(lastSeen)
          ? Math.max(0, Math.round((now / 1000 - lastSeen) / 60))
          : 0
      }
    })
    .filter((r): r is PurpleAirReading => r !== null)
}
