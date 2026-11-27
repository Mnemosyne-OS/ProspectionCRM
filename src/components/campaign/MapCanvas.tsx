/**
 * The campaign's map (doc 198 §18): the country's outlines, the searched zone,
 * and one dot per company the registry answered, placed where the registry
 * says it is.
 *
 * What moves says what happens (skill style-cartouche §7): the light sweeps
 * the zone only while registry pages are being read, a dot pops when its page
 * lands, and at rest nothing is drawn again. The outlines are painted once on
 * a layer of their own; a frame only adds the sweep and the dots. The marker
 * of the company being worked on is a DOM element moved by `transform`, so a
 * minutes-long preparation repaints nothing.
 *
 * No tiles and no map library: the zone is never sent to a map server.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CountryPack } from '../../countries/types';
import { fitView, pixelsPerKm, project, type View } from '../../model/geo';
import { zoneBounds, type Candidate, type Zone } from '../../model/campaign';

interface Props {
  pack: CountryPack;
  zone?: Zone;
  candidates: Candidate[];
  picked: ReadonlySet<string>;
  focusId: string | null;
  /** The company being worked on right now (its site read, its draft written). */
  activeId?: string | null;
  scanning: boolean;
  onFocus(id: string | null): void;
  label: string;
  /** A distance in the person's language, written on the rings ("5 km"). */
  kmLabel(km: number): string;
  /** Pixels of the canvas hidden by the widgets on each side: the zone is framed in what is left. */
  cover?: { left: number; right: number };
}

const MARGIN_PX = 28;
const POP_MS = 600;
const POP_STAGGER_MS = 28;
const HIT_RADIUS_PX = 12;
const TAU = Math.PI * 2;

const COLOR_VARS = ['line', 'zone', 'zone-line', 'dot', 'dot-best', 'dot-muted', 'dot-book', 'text', 'sweep'] as const;
type Colors = Record<typeof COLOR_VARS[number], string>;

function readColors(el: Element): Colors {
  const css = getComputedStyle(el);
  const out = {} as Colors;
  // The variables are set in styles.css; were one missing, the text colour of the theme stands in.
  for (const name of COLOR_VARS) out[name] = css.getPropertyValue(`--map-${name}`).trim() || css.color;
  return out;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A ring of thousandths of a degree → a path on the view. */
function trace(path: Path2D, ring: number[], view: View): void {
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const { x, y } = project(view, ring[i] / 1000, ring[i + 1] / 1000);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.closePath();
}

/** A round step for the distance rings: 1, 2, 5, 10, 20 km, so three or four fit in the circle. */
function ringStepKm(radiusKm: number): number {
  for (const step of [1, 2, 5, 10, 20]) if (radiusKm / step <= 4) return step;
  return 25;
}

function dotRadius(c: Candidate): number {
  if (c.status !== 'open') return 3;
  if (c.score === undefined) return 3.5;
  return c.score >= 5 ? 7 : c.score === 4 ? 5.5 : c.score === 3 ? 4 : 3;
}

const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** The map canvas, its focus and activity markers, and the name under the pointer. */
export function MapCanvas({ pack, zone, candidates, picked, focusId, activeId, scanning, onFocus, label, kmLabel, cover }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  // Everything the frame loop reads, kept current without restarting the loop.
  const live = useRef({ candidates, picked, scanning, zone });
  live.current = { candidates, picked, scanning, zone };
  const kmRef = useRef(kmLabel);
  kmRef.current = kmLabel;
  const births = useRef(new Map<string, number>());
  const raf = useRef(0);
  const layer = useRef<{ canvas: HTMLCanvasElement; zonePath: Path2D | null } | null>(null);
  const colors = useRef<Colors | null>(null);

  const coverLeft = cover?.left ?? 0;
  const coverRight = cover?.right ?? 0;
  const view = useMemo<View | null>(() => {
    if (!size.width || !size.height) return null;
    const bounds = zoneBounds(zone ?? { kind: 'country' }, pack);
    return bounds ? fitView(bounds, size.width, size.height, { left: MARGIN_PX + coverLeft, right: MARGIN_PX + coverRight, top: MARGIN_PX, bottom: MARGIN_PX }) : null;
  }, [zone, pack, size, coverLeft, coverRight]);
  const viewRef = useRef(view);
  viewRef.current = view;

  // The canvas follows its box.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setSize({ width: Math.round(el.clientWidth), height: Math.round(el.clientHeight) });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The host changes the theme by rewriting variables on <html>: read the colours again.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'class'] });
    return () => mo.disconnect();
  }, []);

  const frame = useCallback((now: number) => {
    raf.current = 0;
    const el = canvas.current;
    const v = viewRef.current;
    const base = layer.current;
    const col = colors.current;
    if (!el || !v || !base || !col) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const dpr = el.width / v.width;
    const { candidates: list, picked: ticks, scanning: sweeping, zone: z } = live.current;
    const still = reducedMotion();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.drawImage(base.canvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // The light that reads the zone, only while pages are being read.
    if (sweeping && !still) {
      ctx.save();
      ctx.fillStyle = col.sweep;
      if (z?.kind === 'near') {
        const c = project(v, z.place.point.lon, z.place.point.lat);
        const r = z.radiusKm * pixelsPerKm(v);
        const head = (now / 2400) * TAU;
        for (let i = 0; i < 24; i++) {
          ctx.globalAlpha = 0.3 * (1 - i / 24);
          ctx.beginPath();
          ctx.moveTo(c.x, c.y);
          ctx.arc(c.x, c.y, r, head - (i + 1) * 0.04, head - i * 0.04);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        if (base.zonePath) ctx.clip(base.zonePath);
        const band = v.width * 0.16;
        const x = ((now / 2200) % 1) * (v.width + band) - band;
        for (let i = 0; i < 16; i++) {
          ctx.globalAlpha = 0.28 * ((i + 1) / 16);
          ctx.fillRect(x + (i * band) / 16, 0, band / 16 + 0.5, v.height);
        }
      }
      ctx.restore();
    }

    let moving = sweeping && !still;
    for (const c of list) {
      if (!c.point) continue;
      const { x, y } = project(v, c.point.lon, c.point.lat);
      const born = births.current.get(c.id) ?? 0;
      const age = still ? 1 : Math.min(1, Math.max(0, (now - born) / POP_MS));
      if (age <= 0) { moving = true; continue; }
      if (age < 1) moving = true;
      const r = dotRadius(c) * (age < 1 ? Math.max(0.1, easeOutBack(age)) : 1);
      const best = c.status === 'open' && c.score !== undefined && c.score >= 4;
      const quiet = c.status === 'optedOut' || (c.status === 'open' && c.score !== undefined && c.score <= 2);
      ctx.globalAlpha = quiet ? 0.6 : 1;
      if (c.status === 'optedOut') {
        ctx.strokeStyle = col['dot-muted'];
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.stroke();
      } else {
        ctx.fillStyle = c.status === 'inBook' ? col['dot-book'] : best ? col['dot-best'] : quiet ? col['dot-muted'] : col.dot;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
      }
      if (ticks.has(c.id)) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col['dot-best'];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, r + 3.5, 0, TAU);
        ctx.stroke();
      }
      if (age < 1) {
        ctx.globalAlpha = 0.7 * (1 - age);
        ctx.strokeStyle = col.dot;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, dotRadius(c) + 16 * age, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (moving) raf.current = requestAnimationFrame(frame);
  }, []);

  const kick = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(frame);
  }, [frame]);

  // Rule 13: the loop dies with the screen.
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); raf.current = 0; }, []);

  // The fixed layer: outlines, the zone, the distance rings. Painted once per view, zone or theme.
  useEffect(() => {
    const el = canvas.current;
    if (!el || !view || typeof Path2D === 'undefined') return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(view.width * dpr);
    el.height = Math.round(view.height * dpr);
    const off = document.createElement('canvas');
    off.width = el.width;
    off.height = el.height;
    const ctx = off.getContext('2d');
    if (!ctx) return;
    const col = readColors(el);
    colors.current = col;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const outlines = pack.outlines ?? {};
    const zoneCodes = zone?.kind === 'regions' ? new Set(zone.regionCodes) : zone?.kind === 'country' ? new Set(Object.keys(outlines)) : new Set<string>();
    const all = new Path2D();
    const zonePath = new Path2D();
    for (const [code, rings] of Object.entries(outlines)) {
      for (const ring of rings) {
        trace(all, ring, view);
        if (zoneCodes.has(code)) trace(zonePath, ring, view);
      }
    }
    if (zoneCodes.size) {
      ctx.fillStyle = col.zone;
      ctx.fill(zonePath);
    }
    ctx.strokeStyle = col.line;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    ctx.stroke(all);
    if (zoneCodes.size && zone?.kind === 'regions') {
      ctx.strokeStyle = col['zone-line'];
      ctx.lineWidth = 1.4;
      ctx.stroke(zonePath);
    }

    if (zone?.kind === 'near') {
      const c = project(view, zone.place.point.lon, zone.place.point.lat);
      const ppk = pixelsPerKm(view);
      ctx.fillStyle = col.zone;
      ctx.beginPath();
      ctx.arc(c.x, c.y, zone.radiusKm * ppk, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = col['zone-line'];
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // Distance rings with their km, and a cross on the place itself.
      const step = ringStepKm(zone.radiusKm);
      ctx.lineWidth = 1;
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillStyle = col.text;
      ctx.strokeStyle = col.line;
      for (let km = step; km < zone.radiusKm; km += step) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, km * ppk, 0, TAU);
        ctx.stroke();
        ctx.fillText(kmRef.current(km), c.x + 4, c.y - km * ppk - 3);
      }
      ctx.strokeStyle = col['zone-line'];
      ctx.beginPath();
      ctx.moveTo(c.x - 6, c.y);
      ctx.lineTo(c.x + 6, c.y);
      ctx.moveTo(c.x, c.y - 6);
      ctx.lineTo(c.x, c.y + 6);
      ctx.stroke();
      ctx.fillText(zone.place.label, c.x + 8, c.y + 14);
    }

    layer.current = { canvas: off, zonePath: zoneCodes.size ? zonePath : null };
    kick();
  }, [view, zone, pack, themeTick, kick]);

  // A company seen for the first time gets its birth, a little after the one before it.
  useEffect(() => {
    const now = performance.now();
    const known = births.current;
    const ids = new Set(candidates.map((c) => c.id));
    for (const id of [...known.keys()]) if (!ids.has(id)) known.delete(id);
    let fresh = 0;
    for (const c of candidates) {
      if (known.has(c.id)) continue;
      known.set(c.id, now + fresh * POP_STAGGER_MS);
      fresh++;
    }
    kick();
  }, [candidates, kick]);

  useEffect(() => { kick(); }, [picked, scanning, kick]);

  const at = (id: string | null | undefined) => {
    const c = id ? candidates.find((x) => x.id === id) : undefined;
    return c?.point && view ? { c, ...project(view, c.point.lon, c.point.lat) } : undefined;
  };
  const focus = at(focusId);
  const active = at(activeId);
  const hover = at(hoverId);
  const named = hover ?? focus;

  function nearest(e: React.PointerEvent | React.MouseEvent): string | null {
    const el = canvas.current;
    if (!el || !view) return null;
    const box = el.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    let best: string | null = null;
    let bestD = HIT_RADIUS_PX;
    for (const c of candidates) {
      if (!c.point) continue;
      const { x, y } = project(view, c.point.lon, c.point.lat);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) { bestD = d; best = c.id; }
    }
    return best;
  }

  return (
    <div className="campaign-map" ref={wrap}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        style={{ width: size.width || undefined, height: size.height || undefined }}
        onPointerMove={(e) => { const id = nearest(e); if (id !== hoverId) setHoverId(id); }}
        onPointerLeave={() => setHoverId(null)}
        onClick={(e) => onFocus(nearest(e))}
      />
      {active && <span className="map-marker working" style={{ transform: `translate(${active.x}px, ${active.y}px)` }} aria-hidden="true" />}
      {focus && <span className="map-marker focus" style={{ transform: `translate(${focus.x}px, ${focus.y}px)` }} aria-hidden="true" />}
      {named && (
        <span className="map-name" style={{ transform: `translate(${Math.min(named.x + 12, Math.max(0, size.width - 220))}px, ${Math.max(4, named.y - 30)}px)` }}>
          {named.c.hit.name}{named.c.hit.site?.city ?? named.c.hit.city ? ` · ${named.c.hit.site?.city ?? named.c.hit.city}` : ''}
        </span>
      )}
    </div>
  );
}
