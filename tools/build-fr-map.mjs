/**
 * Builds src/countries/fr/data/departements.json, the outlines the campaign
 * map draws (doc 198 §18). Run by hand when the outlines must be refreshed:
 *
 *   node tools/build-fr-map.mjs <path to departements-version-simplifiee.geojson>
 *
 * Source: github.com/gregoiredavid/france-geojson, a conversion of IGN Admin
 * Express (Licence Ouverte). Mainland and Corsica only: overseas départements
 * are far from the frame, their companies are counted beside the map.
 *
 * Each ring is simplified (Douglas-Peucker, about 1 km) and stored as a flat
 * list of integers, longitude then latitude, in thousandths of a degree.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const TOLERANCE_DEG = 0.012;
const MIN_RING_POINTS = 4;

function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function simplify(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    let worst = 0;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = distToSegment(points[i], points[from], points[to]);
      if (d > worst) { worst = d; at = i; }
    }
    if (at !== -1 && worst > tolerance) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const source = process.argv[2];
if (!source) {
  console.error('usage: node tools/build-fr-map.mjs <departements-version-simplifiee.geojson>');
  process.exit(1);
}
const geo = JSON.parse(readFileSync(source, 'utf8'));
const out = {};
let points = 0;
for (const feature of geo.features) {
  const code = String(feature.properties.code);
  if (code.startsWith('97')) continue;
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  const rings = [];
  for (const polygon of polygons) {
    // The outer ring only: a hole (an enclave) is another département's outline.
    const ring = simplify(polygon[0], TOLERANCE_DEG);
    if (ring.length < MIN_RING_POINTS) continue;
    rings.push(ring.flatMap(([lon, lat]) => [Math.round(lon * 1000), Math.round(lat * 1000)]));
    points += ring.length;
  }
  if (rings.length) out[code] = rings;
}
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'countries', 'fr', 'data', 'departements.json');
writeFileSync(target, `${JSON.stringify(out)}\n`);
console.log(`${Object.keys(out).length} départements, ${points} points, ${JSON.stringify(out).length} bytes -> ${target}`);
