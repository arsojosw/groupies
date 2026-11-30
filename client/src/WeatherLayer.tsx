import { useEffect, useRef } from "react";
import type { Weather } from "./useWeather";
import { rgbOf } from "./TintPicker";

// Weather drawn on a transparent canvas over the whole screen. Clicks pass through. Nothing is saved or sent:
// every browser draws its own particles from the kind and the strength the GM chose.
type P = { x: number; y: number; vx: number; vy: number; r: number; a: number; ph: number };

const AREA_PER_PARTICLE = { rain: 5200, snow: 9000, embers: 14000, storm: 3400 } as const; // pixels^2 per particle
const STRENGTH = [0, 0.5, 1, 1.8];
const MAX_PARTICLES = 520;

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
    let flash = 0, nextFlash = 3 + Math.random() * 5;
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const tr = tint ? rgbOf(tint).join(",") : null; // "r,g,b" of the tint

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
        const per = AREA_PER_PARTICLE[kind];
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
        if (kind === "storm" && !reduce) {
          nextFlash -= dt;
          if (nextFlash <= 0) {
            flash = 0.45;
            nextFlash = rnd(4, 11);
          }
          if (flash > 0) {
            cx.fillStyle = `rgba(255,255,255,${flash})`;
            cx.fillRect(0, 0, w, h);
            flash = Math.max(0, flash - dt * 1.6);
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
