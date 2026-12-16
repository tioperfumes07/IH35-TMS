#!/usr/bin/env tsx
/**
 * The Google geocoder is not configured in this process, so the booking geocode
 * recorded provider_unavailable. This stamps a ZIP or city center on the
 * November–December stops that still have no point, and says so on the row.
 * A stop that already has coordinates is left alone.
 */
import { withCurrentUser } from "../../apps/backend/src/auth/db.js";
import { setScopedCompanyContext } from "../../apps/backend/src/_helpers/scoped-company-context.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";

type Stop = { id: string; city: string | null; state: string | null; postal_code: string | null };
type Point = { lat: number; lng: number; source: "zip_center" | "city_center" };

async function zipCenter(zip: string): Promise<Point | null> {
  const res = await fetch(`https://api.zippopotam.us/us/${encodeURIComponent(zip)}`);
  if (!res.ok) return null;
  const body = await res.json() as { places?: Array<{ latitude: string; longitude: string }> };
  const place = body.places?.[0];
  if (!place) return null;
  return { lat: Number(place.latitude), lng: Number(place.longitude), source: "zip_center" };
}

async function cityCenter(city: string, state: string): Promise<Point | null> {
  const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
    city, state, country: "US", format: "json", limit: "1",
  });
  const res = await fetch(url, { headers: { "user-agent": "ih35-tms-stop-stamp/1.0" } });
  if (!res.ok) return null;
  const body = await res.json() as Array<{ lat: string; lon: string }>;
  const hit = body[0];
  if (!hit) return null;
  return { lat: Number(hit.lat), lng: Number(hit.lon), source: "city_center" };
}

const stops = await withCurrentUser(OWNER, async (client) => {
  await setScopedCompanyContext(client, OWNER, USMCA);
  const r = await client.query<Stop>(
    `SELECT s.id::text, s.city, s.state, s.postal_code
       FROM mdata.load_stops s
       JOIN mdata.loads l ON l.id = s.load_id
      WHERE l.operating_company_id = $1::uuid
        AND l.load_number ~ '^[0-9]+$'
        AND l.load_number::int >= 13734
        AND s.soft_deleted_at IS NULL
        AND s.latitude IS NULL`,
    [USMCA],
  );
  return r.rows;
});

const cache = new Map<string, Point | null>();
const values: string[] = [];
const params: unknown[] = [];
let missed = 0;
for (const stop of stops) {
  const zip = (stop.postal_code ?? "").trim();
  const key = zip ? `z:${zip}` : `c:${(stop.city ?? "").trim()}|${(stop.state ?? "").trim()}`;
  if (!cache.has(key)) {
    let point: Point | null = null;
    if (zip) point = await zipCenter(zip);
    else if (stop.city && stop.state) {
      await new Promise((r) => setTimeout(r, 1100));
      point = await cityCenter(stop.city, stop.state);
    }
    cache.set(key, point);
  }
  const point = cache.get(key);
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) {
    missed += 1;
    continue;
  }
  params.push(stop.id, point.lat, point.lng, point.source);
  const n = params.length;
  values.push(`($${n - 3}::uuid, $${n - 2}::float8, $${n - 1}::float8, $${n}::text)`);
}

if (values.length) {
  await withCurrentUser(OWNER, async (client) => {
    await setScopedCompanyContext(client, OWNER, USMCA);
    await client.query(
      `UPDATE mdata.load_stops AS s
          SET latitude = v.lat, longitude = v.lng,
              geocode_source = v.source, geocode_precision = 'locality', geocode_confidence = 0.5,
              geocode_attempted_at = now(), geocode_failure_reason = 'no_street_source_place_untried',
              updated_at = now()
         FROM (VALUES ${values.join(",")}) AS v(id, lat, lng, source)
        WHERE s.id = v.id AND s.latitude IS NULL`,
      params,
    );
  });
}

console.log(`STOPS ${stops.length} stamped=${values.length} missed=${missed} lookups=${cache.size}`);
