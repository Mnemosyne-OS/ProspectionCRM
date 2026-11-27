/**
 * The little geometry the campaign map needs (doc 198 §18): distances, a
 * frame around what is searched, and a projection onto the canvas.
 *
 * The projection is a plain equirectangular one, scaled by the cosine of the
 * frame's middle latitude. Over one country it is off by less than a pixel
 * against a conformal projection, and it needs no library.
 */
import type { GeoPoint } from '../countries/types';

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Bounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** The frame around some outlines (rings of thousandths of a degree, lon then lat). Null when there are none. */
export function boundsOfRings(rings: number[][]): Bounds | null {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const lon = ring[i] / 1000;
      const lat = ring[i + 1] / 1000;
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return Number.isFinite(west) ? { west, east, south, north } : null;
}

/** The frame that holds a circle of `radiusKm` around a point. */
export function boundsOfCircle(center: GeoPoint, radiusKm: number): Bounds {
  const dLat = (radiusKm / EARTH_KM) * (180 / Math.PI);
  const dLon = dLat / Math.max(0.1, Math.cos(rad(center.lat)));
  return { west: center.lon - dLon, east: center.lon + dLon, south: center.lat - dLat, north: center.lat + dLat };
}

/** A frame fitted in a canvas: how a point becomes a pixel, and how many pixels a km is. */
export interface View {
  width: number;
  height: number;
  /** Pixels per degree of latitude. */
  scale: number;
  /** Longitude degrees are narrower than latitude ones by this factor. */
  lonFactor: number;
  centerLon: number;
  centerLat: number;
  /** The pixel where the frame's middle lands: the middle of what the padding leaves free. */
  originX: number;
  originY: number;
}

/** Pixels kept free on each side: what covers the canvas there (a widget), plus a margin. */
export interface Padding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Fits `bounds` in a `width` × `height` canvas, inside the `padding` kept free on each side. */
export function fitView(bounds: Bounds, width: number, height: number, padding: number | Padding = 24): View {
  const p = typeof padding === 'number' ? { left: padding, right: padding, top: padding, bottom: padding } : padding;
  const freeW = Math.max(1, width - p.left - p.right);
  const freeH = Math.max(1, height - p.top - p.bottom);
  const centerLat = (bounds.south + bounds.north) / 2;
  const centerLon = (bounds.west + bounds.east) / 2;
  const lonFactor = Math.max(0.1, Math.cos(rad(centerLat)));
  const spanX = Math.max(1e-6, (bounds.east - bounds.west) * lonFactor);
  const spanY = Math.max(1e-6, bounds.north - bounds.south);
  const scale = Math.max(1e-6, Math.min(freeW / spanX, freeH / spanY));
  return { width, height, scale, lonFactor, centerLon, centerLat, originX: p.left + freeW / 2, originY: p.top + freeH / 2 };
}

/** A point of the ground → a pixel of the canvas (y grows downwards). */
export function project(view: View, lon: number, lat: number): { x: number; y: number } {
  return {
    x: view.originX + (lon - view.centerLon) * view.lonFactor * view.scale,
    y: view.originY - (lat - view.centerLat) * view.scale,
  };
}

/** How many pixels one km is on this view. */
export function pixelsPerKm(view: View): number {
  return view.scale * (180 / Math.PI) / EARTH_KM;
}

/** Is a point inside the canvas, give or take `margin` pixels? */
export function inView(view: View, point: GeoPoint, margin = 0): boolean {
  const { x, y } = project(view, point.lon, point.lat);
  return x >= -margin && y >= -margin && x <= view.width + margin && y <= view.height + margin;
}
