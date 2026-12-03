import { useEffect, useRef } from "react";
import { EMITTER_RADIUS, PRESETS, type Preset } from "./fxPresets";
import { tintPalette } from "./TintPicker";
import type { FxApi } from "./useFx";

// One canvas for all particle effects: spell areas (drawings with an effect), token effects and auras, map emitters.
// It sits inside the map layer (so effects are above tokens and below names, notes stay readable), but it is only as
// big as the visible part of the map: each frame it is moved to what you see, so big maps cost nothing extra.
const CELL = 40;
const MAX_PARTICLES = 1500;
const MAX_REDUCED = 400;

type Pt = [number, number];
type DrawingLike = { id: string; points: Pt[]; fx?: string | null; fxMode?: string | null };
type TokenLike = { id: string; x: number; y: number; size: number };
type ViewLike = { x: number; y: number; z: number; w: number; h: number };

type Source =
  | { key: string; p: Preset; kind: "area"; poly: Pt[]; box: [number, number, number, number]; rate: number; color?: string }
  | { key: string; p: Preset; kind: "disc" | "ring" | "orbit"; cx: number; cy: number; r: number; rate: number; color?: string; inward?: boolean; colors?: string[] };
type Particle = {
  x: number; y: number; vx: number; vy: number; born: number; life: number; size: number; img: HTMLCanvasElement; p: Preset;
  seed: number; clip?: Pt[]; orbit?: { cx: number; cy: number; a: number; r: number; w: number; inward: boolean };
};
type Bolt = { pts: Pt[]; born: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

// soft glowing dot, one per colour, drawn once
const sprites = new Map<string, HTMLCanvasElement>();
function sprite(color: string): HTMLCanvasElement {
  let c = sprites.get(color);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprites.set(color, c);
  return c;
}

function inside(poly: Pt[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function polyArea(poly: Pt[]) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return Math.abs(s / 2);
}
function pointIn(src: Extract<Source, { kind: "area" }>): Pt {
  const [x0, y0, x1, y1] = src.box;
  for (let k = 0; k < 10; k++) {
    const x = rnd(x0, x1), y = rnd(y0, y1);
    if (inside(src.poly, x, y)) return [x, y];
  }
  return src.poly[0];
}
function boltBetween(a: Pt, b: Pt): Pt[] {
  const pts: Pt[] = [a];
  const n = 7;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const j = (Math.random() - 0.5) * len * 0.22;
    const nx = -(b[1] - a[1]) / (len || 1), ny = (b[0] - a[0]) / (len || 1);
    pts.push([a[0] + (b[0] - a[0]) * t + nx * j, a[1] + (b[1] - a[1]) * t + ny * j]);
  }
  pts.push(b);
  return pts;
}

export function FxLayer({ api, drawings, tokens, reduce, ftPerSquare, getView }: {
  api: FxApi; drawings: DrawingLike[]; tokens: Record<string, TokenLike>; reduce: boolean; ftPerSquare: number; getView: () => ViewLike;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useRef({ api, drawings, tokens, reduce, ftPerSquare, getView });
  data.current = { api, drawings, tokens, reduce, ftPerSquare, getView };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    if (!g) return;
    let parts: Particle[] = [];
    let bolts: Bolt[] = [];
    let waves: { x: number; y: number; max: number; born: number; color: string; ms: number }[] = []; // thunder, force, psychic
    const acc = new Map<string, number>();
    let last = performance.now();
    let raf = 0;
    let wasEmpty = false;

    const sources = (now: number): Source[] => {
      const { api: a, drawings: ds, tokens: ts, reduce: red, ftPerSquare: fps } = data.current;
      const out: Source[] = [];
      const k = red ? 0.35 : 1;
      // spell areas: lasting ones, and the ones bursting right now (also just-removed ones, from the burst's copy)
      const seen = new Set<string>();
      const addArea = (key: string, fx: string, poly: Pt[], boost: number) => {
        const p = PRESETS[fx];
        if (!p || poly.length < 3) return;
        const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
        const squares = Math.max(0.5, polyArea(poly) / (CELL * CELL));
        out.push({ key, p, kind: "area", poly, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], rate: Math.min(400, p.rate * squares * boost) * k });
      };
      for (const d of ds) {
        if (!d.fx) continue;
        const b = a.bursts[d.id];
        if (b && b.until > now) { addArea(d.id, d.fx, d.points, 2.2); seen.add(d.id); }
        else if (d.fxMode === "lasting") { addArea(d.id, d.fx, d.points, 1); seen.add(d.id); }
      }
      for (const [id, b] of Object.entries(a.bursts)) if (!seen.has(id) && b.until > now && b.fx && b.points) addArea(id, b.fx, b.points, 2.2);
      // token effects and auras
      for (const [id, f] of Object.entries(a.tokenFx)) {
        const t = ts[id];
        if (!t) continue;
        const r = (t.size * CELL) / 2, cx = t.x + r, cy = t.y + r;
        for (const name of f.list) {
          const p = PRESETS[name];
          if (!p) continue;
          if (name === "torch") {
            // a small torch (the map effect's "Small" size) held at the top left of the token
            const small = 0.6, side = t.size * CELL;
            out.push({ key: `${id}:torch`, p, kind: "disc", cx: t.x + side * 0.12, cy: t.y + side * 0.12, r: (EMITTER_RADIUS.torch ?? 6) * small, rate: p.rate * small * k });
            continue;
          }
          const orbit = !!p.orbit;
          out.push({ key: `${id}:${name}`, p, kind: orbit ? "orbit" : "disc", cx, cy, r: orbit ? r * 1.15 : r * 0.85, rate: p.rate * t.size * k });
        }
        if (f.aura) {
          const R = r + (f.aura.ft / Math.max(1, fps)) * CELL;
          out.push({ key: `${id}:aura`, p: PRESETS.aura, kind: "ring", cx, cy, r: R, rate: PRESETS.aura.rate * (R / CELL) * k, color: f.aura.color });
        }
      }
      // map emitters
      for (const e of a.emitters) {
        const p = PRESETS[e.kind];
        if (!p) continue;
        const r = (EMITTER_RADIUS[e.kind] ?? 10) * e.scale;
        out.push({
          key: e.id, p, kind: p.orbit ? "orbit" : "disc", cx: e.x, cy: e.y, r, rate: p.rate * e.scale * k, inward: e.kind === "portal",
          colors: e.tint ? tintPalette(e.tint) : undefined, // paid tiers: the GM's colour
        });
      }
      return out;
    };

    const spawn = (s: Source, now: number) => {
      const p = s.p;
      const color = s.color ?? pick(("colors" in s && s.colors) || p.colors);
      let x: number, y: number;
      let orbit: Particle["orbit"];
      if (s.kind === "area") [x, y] = pointIn(s);
      else if (s.kind === "ring") {
        const a = rnd(0, Math.PI * 2);
        x = s.cx + Math.cos(a) * s.r; y = s.cy + Math.sin(a) * s.r;
      } else if (s.kind === "orbit") {
        const a = rnd(0, Math.PI * 2), r = s.inward ? s.r * rnd(0.7, 1.1) : s.r * rnd(0.95, 1.05);
        orbit = { cx: s.cx, cy: s.cy, a, r, w: rnd(1.6, 2.6) * (Math.random() < 0.5 && !s.inward ? -1 : 1), inward: !!s.inward };
        x = s.cx + Math.cos(a) * r; y = s.cy + Math.sin(a) * r;
      } else {
        const a = rnd(0, Math.PI * 2), d = Math.sqrt(Math.random()) * s.r;
        x = s.cx + Math.cos(a) * d; y = s.cy + Math.sin(a) * d;
      }
      const ang = p.dir === undefined ? rnd(0, Math.PI * 2) : p.dir + rnd(-(p.spread ?? 0), p.spread ?? 0);
      const sp = rnd(p.speed[0], p.speed[1]);
      parts.push({
        x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, born: now, life: rnd(p.life[0], p.life[1]),
        size: rnd(p.size[0], p.size[1]), img: sprite(color), p, seed: Math.random() * 1000, orbit,
        clip: s.kind === "area" ? s.poly : undefined, // spell-area particles stay inside their shape
      });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { getView: gv, reduce: red, api: a } = data.current;
      const v = gv();
      if (!v.w || !v.h || !v.z) return;
      const list = sources(now);
      if (!list.length && !parts.length && !bolts.length && !waves.length) {
        if (!wasEmpty) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); wasEmpty = true; }
        return;
      }
      wasEmpty = false;
      // place the canvas over what is visible, in map pixels
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const W = Math.round(v.w * dpr), H = Math.round(v.h * dpr);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const left = -v.x / v.z, top = -v.y / v.z;
      cv.style.left = `${left}px`; cv.style.top = `${top}px`;
      cv.style.width = `${v.w / v.z}px`; cv.style.height = `${v.h / v.z}px`;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
      const view = { x0: left - 80, y0: top - 80, x1: left + v.w / v.z + 80, y1: top + v.h / v.z + 80 };

      // spawn
      const cap = red ? MAX_REDUCED : MAX_PARTICLES;
      const keys = new Set<string>();
      for (const s of list) {
        keys.add(s.key);
        const far = s.kind === "area"
          ? s.box[2] < view.x0 || s.box[0] > view.x1 || s.box[3] < view.y0 || s.box[1] > view.y1
          : s.cx + s.r < view.x0 || s.cx - s.r > view.x1 || s.cy + s.r < view.y0 || s.cy - s.r > view.y1;
        if (far) continue;
        let n = (acc.get(s.key) ?? 0) + s.rate * dt;
        const mine = s.p.maxPerSource;
        while (n >= 1 && parts.length < cap) {
          if (mine && parts.filter((q) => q.p === s.p).length >= mine * (red ? 0.5 : 1)) { n = 0; break; }
          spawn(s, now);
          n -= 1;
        }
        acc.set(s.key, Math.min(n, 5));
        // lightning bolts
        if (s.p.bolts && (s.kind === "area" || s.kind === "disc") && Math.random() < s.p.bolts * dt * (red ? 0.4 : 1)) {
          if (s.kind === "area") bolts.push({ pts: boltBetween(pointIn(s), pointIn(s)), born: now });
          else {
            // a token: short arcs across it (paralyzed / stunned)
            const a = Math.random() * Math.PI * 2, b = a + rnd(1.6, 3.2), r = s.r * 1.05;
            bolts.push({ pts: boltBetween([s.cx + Math.cos(a) * r, s.cy + Math.sin(a) * r], [s.cx + Math.cos(b) * r, s.cy + Math.sin(b) * r]), born: now });
          }
        }
      }
      // shock waves in areas
      for (const s of list) {
        if (s.kind === "area" && s.p.waves && Math.random() < s.p.waves * dt * (red ? 0.4 : 1) && waves.length < 40) {
          const [x, y] = pointIn(s);
          const span = Math.min(s.box[2] - s.box[0], s.box[3] - s.box[1]);
          waves.push({ x, y, max: Math.max(30, span * rnd(0.25, 0.5)), born: now, color: s.p.waveColor ?? "#ffffff", ms: s.p === PRESETS.thunder ? 550 : 1100 });
        }
      }
      for (const kk of [...acc.keys()]) if (!keys.has(kk)) acc.delete(kk);

      // underlays and rings (drawn under the particles)
      for (const s of list) {
        if (s.kind === "area" && s.p.underlay) {
          g.globalCompositeOperation = "source-over";
          g.fillStyle = s.p.underlay;
          g.beginPath();
          s.poly.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.closePath();
          g.fill();
        } else if (s.kind === "ring" || (s.kind === "orbit" && s.p === PRESETS.concentration)) {
          const pulse = 0.5 + 0.5 * Math.sin(now / 400);
          g.globalCompositeOperation = "source-over";
          g.strokeStyle = s.color ?? "#a77bff";
          g.globalAlpha = 0.35 + 0.35 * pulse;
          g.lineWidth = 2.5;
          g.beginPath();
          g.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
          g.stroke();
          if (s.kind === "ring") {
            g.globalAlpha = 0.07 + 0.04 * pulse;
            g.fillStyle = s.color ?? "#ffffff";
            g.fill();
          }
        } else if (s.kind === "disc" && s.p === PRESETS.frozen) {
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = 0.22;
          g.fillStyle = "#aee0ff";
          g.beginPath();
          g.arc(s.cx, s.cy, s.r / 0.85, 0, Math.PI * 2);
          g.fill();
        } else if (s.kind === "disc" && s.p === PRESETS.invisible) {
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = 0.18 + 0.1 * Math.sin(now / 250);
          g.fillStyle = "#e6f0ff";
          g.beginPath();
          g.arc(s.cx, s.cy, s.r / 0.85, 0, Math.PI * 2);
          g.fill();
        }
      }

      // move and draw particles (spell-area ones clipped to their shape)
      const keep: Particle[] = [];
      const clipped = new Map<Pt[], Particle[]>();
      const draw = (q: Particle) => {
        const p = q.p;
        const t = (now - q.born) / q.life;
        const fade = t < 0.15 ? t / 0.15 : (1 - t) / 0.85;
        let alpha = (p.alpha ?? 1) * fade;
        if (p.blink) alpha *= 0.35 + 0.65 * Math.max(0, Math.sin(now / 300 + q.seed));
        const size = q.size * (1 + ((p.grow ?? 1) - 1) * t);
        g.globalCompositeOperation = p.blend ?? "source-over";
        g.globalAlpha = Math.max(0, Math.min(1, alpha));
        g.drawImage(q.img, q.x - size * 2, q.y - size * 2, size * 4, size * 4);
      };
      for (const q of parts) {
        const t = (now - q.born) / q.life;
        if (t >= 1) continue;
        const p = q.p;
        if (q.orbit) {
          q.orbit.a += q.orbit.w * dt;
          if (q.orbit.inward) q.orbit.r *= 1 - 0.6 * dt;
          q.x = q.orbit.cx + Math.cos(q.orbit.a) * q.orbit.r;
          q.y = q.orbit.cy + Math.sin(q.orbit.a) * q.orbit.r;
        } else {
          if (p.wander) { q.vx += (Math.random() - 0.5) * p.wander * 2 * dt * 10; q.vy += (Math.random() - 0.5) * p.wander * 2 * dt * 10; }
          if (p.gravity) q.vy += p.gravity * dt;
          if (p.drag) { const f = Math.max(0, 1 - p.drag * dt); q.vx *= f; q.vy *= f; }
          q.x += q.vx * dt;
          q.y += q.vy * dt;
        }
        keep.push(q);
        if (q.x < view.x0 || q.x > view.x1 || q.y < view.y0 || q.y > view.y1) continue;
        if (q.clip) {
          const l = clipped.get(q.clip);
          if (l) l.push(q);
          else clipped.set(q.clip, [q]);
        } else draw(q);
      }
      for (const [poly, list2] of clipped) {
        g.save();
        g.beginPath();
        poly.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
        g.clip();
        list2.forEach(draw);
        g.restore();
      }
      parts = keep;

      // lightning bolts
      const liveBolts: Bolt[] = [];
      for (const b of bolts) {
        const t = (now - b.born) / 160;
        if (t >= 1) continue;
        liveBolts.push(b);
        g.globalCompositeOperation = "lighter";
        for (const [w, col, al] of [[7, "#6fb7ff", 0.35], [2.2, "#ffffff", 1]] as const) {
          g.globalAlpha = al * (1 - t);
          g.strokeStyle = col;
          g.lineWidth = w;
          g.lineJoin = "round";
          g.beginPath();
          b.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.stroke();
        }
      }
      bolts = liveBolts;
      // shock waves: rings that grow and fade
      waves = waves.filter((wv) => now - wv.born < wv.ms);
      for (const wv of waves) {
        const t = (now - wv.born) / wv.ms;
        g.globalCompositeOperation = "lighter";
        g.globalAlpha = 0.75 * (1 - t);
        g.strokeStyle = wv.color;
        g.lineWidth = 2 + 4 * (1 - t);
        g.beginPath();
        g.arc(wv.x, wv.y, Math.max(1, wv.max * (0.15 + 0.85 * t)), 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
      a.pruneBursts(now);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvas} aria-hidden
      style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, pointerEvents: "none", zIndex: 99950 }}
    />
  );
}
