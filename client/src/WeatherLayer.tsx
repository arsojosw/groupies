import { useEffect, useRef } from "react";
import type { Weather } from "./useWeather";
import { rgbOf } from "./TintPicker";

// Weather drawn on a transparent canvas over the whole screen. Clicks pass through. Nothing is saved or sent:
// every browser draws its own particles from the kind and the strength the GM chose.
type P = { x: number; y: number; vx: number; vy: number; r: number; a: number; ph: number; rot?: number; vr?: number; c?: string };

// pixels^2 per particle (sunlight: the floating dust in its rays)
const AREA_PER_PARTICLE = { rain: 5200, snow: 9000, embers: 14000, storm: 3400, autumn: 6500, sakura: 4200, sun: 9000 } as const;
const LEAVES = ["214,98,32", "190,60,30", "232,150,40", "160,90,40", "200,130,30"]; // autumn: orange, red, gold, brown
const PETALS = ["255,183,197", "255,201,214", "250,170,190", "255,225,232"]; // sakura
// harsh sunlight: where the rays come from (fractions of the screen) and the angles they fan out over (degrees, 0 = right, 90 = down)
const SUN: Record<string, { x: number; y: number; from: number; to: number }> = {
  sunlight_tl: { x: -0.05, y: -0.08, from: 15, to: 75 },
  sunlight_tc: { x: 0.5, y: -0.15, from: 55, to: 125 },
  sunlight_tr: { x: 1.05, y: -0.08, from: 105, to: 165 },
};
const STRENGTH = [0, 0.5, 1, 1.8];
const MAX_PARTICLES = 520;

// ---- storm lightning (batch 82) ----
// Strikes follow the clock, not Math.random: every second has a fixed chance of a strike, worked out from the
// second's number. So every player sees the same strike at the same moment (give or take their clock).
// Light / Medium / Heavy: how often it strikes, how many bolts, how many branches, how thick.
type Pt = [number, number];
type Strike = { at: number; bolts: { pts: Pt[]; w: number }[]; flicker: boolean };
const STORM: Record<1 | 2 | 3, { chance: number; bolts: [number, number]; branches: [number, number]; width: [number, number]; flicker: number }> = {
  1: { chance: 1 / 12, bolts: [1, 1], branches: [0, 2], width: [1.4, 2.2], flicker: 0.2 },
  2: { chance: 1 / 7, bolts: [1, 2], branches: [1, 3], width: [2, 3.2], flicker: 0.5 },
  3: { chance: 1 / 4, bolts: [1, 3], branches: [2, 5], width: [2.8, 4.5], flicker: 0.85 },
};
const FLASH = 0.8; // the white cover at its brightest
const FLASH_MS = 1000; // how long until the map is back to normal
const BOLT_MS = 450;

// a small seeded random generator: the same second gives the same numbers on every computer
function seeded(n: number): () => number {
  let a = (n ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// the strike of one second (or null), sized to a w x h screen
function strikeOf(sec: number, level: 1 | 2 | 3, w: number, h: number): Strike | null {
  const r = seeded(sec * 31 + level);
  const s = STORM[level];
  if (r() >= s.chance) return null;
  const between = (a: number, b: number) => a + r() * (b - a);
  const count = Math.round(between(s.bolts[0], s.bolts[1]));
  const bolts: Strike["bolts"] = [];
  for (let k = 0; k < count; k++) {
    const width = between(s.width[0], s.width[1]) * (k ? 0.75 : 1);
    // the main bolt: from above the top of the screen down to the ground, zig-zagging
    const x0 = between(0.08, 0.92) * w, gy = between(0.5, 0.95) * h;
    const steps = 14;
    const drift = (between(-0.12, 0.12) * w) / steps;
    const pts: Pt[] = [[x0, -12]];
    for (let i = 1; i <= steps; i++) {
      const [px] = pts[i - 1];
      pts.push([px + drift + (r() - 0.5) * w * 0.05, -12 + ((gy + 12) * i) / steps]);
    }
    bolts.push({ pts, w: width });
    // branches: shorter forks that split off sideways and down
    const nb = Math.round(between(s.branches[0], s.branches[1]));
    for (let b = 0; b < nb; b++) {
      const from = pts[2 + Math.floor(r() * (steps - 5))];
      const side = r() < 0.5 ? -1 : 1;
      const len = 3 + Math.floor(r() * 4);
      const seg = (gy / steps) * 0.8;
      const br: Pt[] = [from];
      for (let i = 1; i <= len; i++) {
        const [px, py] = br[i - 1];
        br.push([px + side * seg * between(0.3, 0.9), py + seg * between(0.4, 1)]);
      }
      bolts.push({ pts: br, w: width * 0.5 });
    }
  }
  return { at: sec * 1000 + Math.floor(r() * 900), bolts, flicker: r() < s.flicker };
}

// white cover: up to 80% in a blink, holds, (sometimes a second flicker), then fades back over the second
function flashAt(age: number, flicker: boolean): number {
  if (age < 0 || age >= FLASH_MS) return 0;
  if (age < 50) return age / 50;
  if (age < 140) return 1;
  if (flicker && age < 200) return 0.4;
  if (flicker && age < 260) return 1;
  const from = flicker ? 260 : 140;
  return 1 - (age - from) / (FLASH_MS - from);
}
// the bolt itself: bright, flickers with the flash, gone after 450 ms
function boltAt(age: number, flicker: boolean): number {
  if (age < 0 || age >= BOLT_MS) return 0;
  if (flicker && age >= 140 && age < 200) return 0.3;
  return age < 260 ? 1 : 1 - (age - 260) / (BOLT_MS - 260);
}

export function WeatherLayer({ weather, reduce }: { weather: Weather; reduce: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const kind = weather.kind;
  const level = weather.level;
  const tint = weather.tint; // paid tiers: one colour for the whole weather

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || kind === "none") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const cx: CanvasRenderingContext2D = ctx;
    const cv: HTMLCanvasElement = canvas;
    let w = 1, h = 1, raf = 0, last = performance.now(), t = 0;
    let particles: P[] = [];
    let strikes: Strike[] = []; // storm: strikes now on screen
    let lastSec = Math.floor(Date.now() / 1000) - 2; // the last second already looked at
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const tr = tint ? rgbOf(tint).join(",") : null; // "r,g,b" of the tint
    const sun = SUN[kind];
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
    // sunlight: the rays (angle, width, strength, phase), made once
    const nRays = 4 + level * 2;
    const rays = sun ? Array.from({ length: nRays }, (_, i) => ({
      ang: (sun.from + ((sun.to - sun.from) * (i + rnd(0.2, 0.8))) / nRays) * (Math.PI / 180),
      wid: rnd(3.5, 9) * (Math.PI / 180), a: rnd(0.5, 1), ph: rnd(0, 6.28), sp: rnd(0.25, 0.6),
    })) : [];

    const make = (anywhere: boolean): P => {
      const base: P = { x: rnd(0, w), y: anywhere ? rnd(0, h) : -10, vx: 0, vy: 0, r: 1, a: 1, ph: rnd(0, 6.28) };
      if (kind === "rain" || kind === "storm") {
        const heavy = kind === "storm" ? 1.3 : 1;
        base.vy = rnd(800, 1200) * heavy;
        base.vx = -rnd(80, 160) * heavy;
        base.a = rnd(0.25, 0.6);
      } else if (kind === "snow") {
        base.vy = rnd(30, 90);
        base.vx = rnd(-15, 15);
        base.r = rnd(1.5, 4);
        base.a = rnd(0.5, 0.95);
      } else if (kind === "embers") {
        base.y = anywhere ? rnd(0, h) : h + 10;
        base.vy = -rnd(30, 120);
        base.vx = rnd(-20, 20);
        base.r = rnd(1, 3);
      } else if (kind === "autumn" || kind === "sakura") {
        const leaf = kind === "autumn";
        base.y = anywhere ? rnd(0, h) : -20;
        base.x = anywhere ? rnd(0, w) : rnd(-w * 0.2, w);
        base.vy = leaf ? rnd(35, 75) : rnd(25, 55);
        base.vx = leaf ? rnd(-10, 25) : rnd(15, 45); // petals drift on the wind
        base.r = leaf ? rnd(7, 12) : rnd(4.5, 7.5);
        base.a = rnd(0.75, 1);
        base.rot = rnd(0, 6.28);
        base.vr = rnd(-2.2, 2.2);
        base.c = pick(leaf ? LEAVES : PETALS);
      } else if (sun) {
        // dust floating in the light
        base.y = rnd(0, h);
        base.vy = rnd(-8, 8);
        base.vx = rnd(-8, 8);
        base.r = rnd(1, 2.4);
        base.a = rnd(0.45, 0.95);
      } else if (kind === "fog" || kind === "mist") {
        base.y = rnd(0, h);
        base.vx = rnd(6, 22);
        base.r = rnd(0.25, 0.45) * Math.min(w, h) + 60;
        base.a = rnd(0.5, 1);
      }
      return base;
    };

    const seed = () => {
      let n = 9 + level * 3; // fog and mist: big soft clouds that overlap and pile up
      if (kind !== "fog" && kind !== "mist") {
        const per = AREA_PER_PARTICLE[sun ? "sun" : (kind as keyof typeof AREA_PER_PARTICLE)];
        n = Math.round(((w * h) / per) * STRENGTH[level] * (reduce ? 0.35 : 1));
      }
      n = Math.max(8, Math.min(MAX_PARTICLES, n));
      particles = Array.from({ length: n }, () => make(true));
    };

    const fit = () => {
      const r = cv.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      cv.width = w;
      cv.height = h;
      seed();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      cx.clearRect(0, 0, w, h);

      if (kind === "fog" || kind === "mist") {
        // fog is thick and grey (a cloud is 75% see-through at its middle on Medium; overlapping clouds are darker), mist is the same in white
        const k = [0, 0.17, 0.25, 0.34][level] * (reduce ? 0.7 : 1);
        const rgb = tr ?? (kind === "fog" ? "120,126,132" : "255,255,255");
        for (const p of particles) {
          p.x += p.vx * dt;
          if (p.x - p.r > w) p.x = -p.r;
          const g = cx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
          g.addColorStop(0, `rgba(${rgb},${k * p.a})`);
          g.addColorStop(0.6, `rgba(${rgb},${k * p.a * 0.6})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          cx.fillStyle = g;
          cx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
        }
      } else if (sun) {
        // harsh sunlight: a warm glow at the source, rays fanning out (slowly breathing), dust in the light
        const sx = sun.x * w, sy = sun.y * h, len = Math.hypot(w, h) * 1.25;
        const rgb = tr ?? "255,236,170";
        const k = [0, 0.16, 0.26, 0.38][level] * (reduce ? 0.7 : 1);
        const glow = cx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(w, h) * 0.6);
        glow.addColorStop(0, `rgba(${rgb},${k * 1.8})`);
        glow.addColorStop(0.35, `rgba(${rgb},${k * 0.5})`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
        cx.fillStyle = glow;
        cx.fillRect(0, 0, w, h);
        for (const r of rays) {
          const pulse = 0.55 + 0.45 * Math.sin(t * r.sp + r.ph);
          const g = cx.createLinearGradient(sx, sy, sx + Math.cos(r.ang) * len, sy + Math.sin(r.ang) * len);
          g.addColorStop(0, `rgba(${rgb},${k * r.a * pulse * 2.2})`);
          g.addColorStop(0.6, `rgba(${rgb},${k * r.a * pulse * 0.9})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          cx.fillStyle = g;
          cx.beginPath();
          cx.moveTo(sx, sy);
          cx.lineTo(sx + Math.cos(r.ang - r.wid / 2) * len, sy + Math.sin(r.ang - r.wid / 2) * len);
          cx.lineTo(sx + Math.cos(r.ang + r.wid / 2) * len, sy + Math.sin(r.ang + r.wid / 2) * len);
          cx.closePath();
          cx.fill();
        }
        for (const p of particles) {
          p.x += (p.vx + Math.sin(t * 0.7 + p.ph) * 6) * dt;
          p.y += p.vy * dt;
          if (p.x < -5) p.x = w + 5; else if (p.x > w + 5) p.x = -5;
          if (p.y < -5) p.y = h + 5; else if (p.y > h + 5) p.y = -5;
          cx.fillStyle = `rgba(${rgb},${p.a * (0.5 + 0.5 * Math.sin(t * 1.5 + p.ph))})`;
          cx.beginPath();
          cx.arc(p.x, p.y, p.r, 0, 6.2832);
          cx.fill();
        }
      } else if (kind === "autumn" || kind === "sakura") {
        // falling leaves / petals: they sway, turn and flip as they fall
        const leaf = kind === "autumn";
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.x += (p.vx + Math.sin(t * (leaf ? 1.1 : 1.6) + p.ph) * (leaf ? 30 : 22)) * dt;
          p.y += p.vy * dt;
          p.rot = (p.rot ?? 0) + (p.vr ?? 0) * dt;
          if (p.y > h + 20 || p.x > w + 30 || p.x < -40) { particles[i] = make(false); continue; }
          const flip = Math.abs(Math.sin(t * 1.3 + p.ph)) * 0.75 + 0.25; // seen from the side as it turns
          cx.save();
          cx.translate(p.x, p.y);
          cx.rotate(p.rot ?? 0);
          cx.scale(1, flip);
          cx.fillStyle = `rgba(${tr ?? p.c},${p.a})`;
          cx.beginPath();
          if (leaf) {
            // a pointed leaf with a stem line
            cx.moveTo(-p.r, 0);
            cx.quadraticCurveTo(0, -p.r * 0.75, p.r, 0);
            cx.quadraticCurveTo(0, p.r * 0.75, -p.r, 0);
            cx.fill();
            cx.strokeStyle = `rgba(90,45,20,${p.a * 0.6})`;
            cx.lineWidth = 0.8;
            cx.beginPath();
            cx.moveTo(-p.r * 1.2, 0);
            cx.lineTo(p.r * 0.8, 0);
            cx.stroke();
          } else {
            // a petal: round, with a small notch at its tip
            cx.moveTo(0, -p.r);
            cx.bezierCurveTo(p.r, -p.r, p.r, p.r * 0.6, 0, p.r);
            cx.bezierCurveTo(-p.r, p.r * 0.6, -p.r, -p.r, 0, -p.r);
            cx.fill();
          }
          cx.restore();
        }
      } else {
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (kind === "snow") p.x += Math.sin(t * 1.2 + p.ph) * 18 * dt;
          if (kind === "embers") p.x += Math.sin(t * 2 + p.ph) * 25 * dt;
          const gone = kind === "embers" ? p.y < -10 : p.y > h + 10 || p.x < -20 || p.x > w + 20;
          if (gone) particles[i] = make(false);
          if (kind === "rain" || kind === "storm") {
            cx.strokeStyle = `rgba(${tr ?? "190,210,255"},${p.a})`;
            cx.lineWidth = 1;
            cx.beginPath();
            cx.moveTo(p.x, p.y);
            cx.lineTo(p.x + p.vx * 0.025, p.y + p.vy * 0.025);
            cx.stroke();
          } else if (kind === "snow") {
            cx.fillStyle = `rgba(${tr ?? "255,255,255"},${p.a})`;
            cx.beginPath();
            cx.arc(p.x, p.y, p.r, 0, 6.2832);
            cx.fill();
          } else {
            const flicker = 0.6 + 0.4 * Math.sin(t * 9 + p.ph);
            cx.fillStyle = tr ? `rgba(${tr},${0.9 * flicker})` : `rgba(255,${Math.round(120 + 80 * flicker)},40,${0.9 * flicker})`;
            cx.beginPath();
            cx.arc(p.x, p.y, p.r, 0, 6.2832);
            cx.fill();
          }
        }
        if (kind === "storm") {
          // lightning: look at each new second of the clock; a strike shows the bolts, then the white flash
          const clock = Date.now();
          const sec = Math.floor(clock / 1000);
          for (let n = lastSec + 1; n <= sec; n++) {
            const st = strikeOf(n, level, w, h);
            if (st) strikes.push(st);
          }
          lastSec = sec;
          strikes = strikes.filter((st) => clock - st.at < FLASH_MS);
          const glow = tr ?? "90,160,255";
          // first the white cover: the whole map turns white (80%), then back to normal within a second. Reduce effects: a soft 15%.
          let cover = 0;
          for (const st of strikes) cover = Math.max(cover, flashAt(clock - st.at, st.flicker && !reduce));
          if (cover > 0) {
            cx.fillStyle = `rgba(255,255,255,${cover * (reduce ? 0.15 : FLASH)})`;
            cx.fillRect(0, 0, w, h);
          }
          // then the bolts on top, so they still show through the flash
          for (const st of strikes) {
            const a = boltAt(clock - st.at, st.flicker && !reduce); // Reduce effects: no second flicker
            if (a <= 0) continue;
            cx.save();
            cx.lineJoin = "round";
            cx.lineCap = "round";
            for (const b of st.bolts) {
              // the same look as the token and drawing lightning: a wide blue glow and a thin white core
              for (const [mul, col, al] of [[6, glow, 0.22], [2.6, glow, 0.6], [1, "255,255,255", 1]] as const) {
                cx.strokeStyle = `rgba(${col},${al * a * (reduce ? 0.6 : 1)})`;
                cx.lineWidth = b.w * mul;
                cx.beginPath();
                b.pts.forEach(([x, y], k) => (k ? cx.lineTo(x, y) : cx.moveTo(x, y)));
                cx.stroke();
              }
            }
            cx.restore();
          }
        }
      }
      raf = requestAnimationFrame(frame);
    };

    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(cv);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [kind, level, reduce, tint]);

  if (kind === "none") return null;
  return (
    <canvas
      ref={ref} aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 60 }}
    />
  );
}
