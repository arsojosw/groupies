import { useEffect, useRef, useState } from "react";

// "Tint" row for map effects and weather: a colour, or the normal colours. Paid tiers only: on the Free tier it is
// shown locked, so the GM knows it exists. The colour is sent when the picker rests a moment.
export function TintPicker({ value, allowed, onChange, fallback = "#ffffff" }: {
  value?: string; allowed: boolean; onChange: (tint: string | null) => void; fallback?: string;
}) {
  const [local, setLocal] = useState(value ?? fallback);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => setLocal(value ?? fallback), [value, fallback]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, opacity: allowed ? 1 : 0.6 }}
      title={allowed ? "Colour of the effect for everyone" : "Colour tints are for paid tiers (Basic, Pro, Master)"}
    >
      Tint
      <input
        type="color" value={local} disabled={!allowed} aria-label="Tint colour"
        style={{ width: 34, height: 24, padding: 0, cursor: allowed ? "pointer" : "not-allowed" }}
        onChange={(e) => {
          const c = e.target.value;
          setLocal(c);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => onChange(c), 300);
        }}
      />
      {allowed ? (
        <button
          disabled={!value} onClick={() => { window.clearTimeout(timer.current); onChange(null); }}
          style={{ fontSize: 12 }} title="Back to the effect's own colours"
        >
          Normal colours
        </button>
      ) : (
        <span style={{ fontSize: 12 }}>🔒 Paid tiers only</span>
      )}
    </div>
  );
}

// "#rrggbb" -> [r, g, b]
export function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
// a few shades of one colour (lighter, itself, darker), for particles
export function tintPalette(hex: string): string[] {
  const [r, g, b] = rgbOf(hex);
  const mix = (k: number, t: number) => toHex(r + (t - r) * k, g + (t - g) * k, b + (t - b) * k);
  return [mix(0.55, 255), mix(0.25, 255), hex, mix(0.25, 0)];
}
