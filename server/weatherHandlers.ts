// Run through index.ts. The weather effect of a map (rain, snow...): the GM sets it, everybody sees it.
//   weatherHello (ack: { kind, level })     the weather of the open map (asked on connect and when the map changes)
//   setWeather { kind, level, tint? }       GM only; saved with the open map and sent to everybody as "weather"
//                                           tint "#rrggbb" (or null = the normal colours): only for a GM on a paid tier
//   the hello's answer also has canTint (GM on a paid tier)
import type { Campaign } from "./store";

// sunlight_tl / _tc / _tr: harsh sunlight rays from the top left corner, the top centre or the top right corner
export const WEATHER_KINDS = ["none", "rain", "snow", "embers", "storm", "fog", "mist", "autumn", "sakura", "sunlight_tl", "sunlight_tc", "sunlight_tr"] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];
export type Weather = { kind: WeatherKind; level: 1 | 2 | 3; tint?: string };
export const TINT_PAID_ONLY = "Colour tints are for paid tiers (Basic, Pro, Master)";
const hex = (v: unknown) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null);

export function cleanWeather(raw: unknown): Weather {
  const o = (raw && typeof raw === "object" ? raw : {}) as { kind?: unknown; level?: unknown; tint?: unknown };
  const kind = WEATHER_KINDS.find((k) => k === o.kind) ?? "none";
  const n = Math.round(Number(o.level));
  const level = (n === 1 || n === 3 ? n : 2) as 1 | 2 | 3;
  const tint = hex(o.tint);
  return tint && kind !== "none" ? { kind, level, tint } : { kind, level };
}

export const weatherOf = (camp: Campaign): Weather => cleanWeather((camp.map as { weather?: unknown }).weather);

type Ctx = {
  camp: Campaign;
  isGm: boolean;
  save: () => void;
  broadcast: (event: string, payload: unknown) => void; // to everybody at the table
  paid?: () => boolean; // the campaign's GM is on a paid tier (colour tints)
};
type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;

export function registerWeatherHandlers(socket: Sock, ctx: Ctx) {
  const { camp, isGm } = ctx;
  // a small limit per connection, so nobody can flood the table
  let count = 0;
  let since = Date.now();
  const allowed = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count <= 30;
  };
  const split = (a: unknown, b: unknown): [unknown, Ack | undefined] =>
    typeof a === "function" ? [undefined, a as Ack] : [a, typeof b === "function" ? (b as Ack) : undefined];

  socket.on("weatherHello", (a: unknown, b: unknown) => {
    const [, ack] = split(a, b);
    if (!allowed()) return;
    const w = weatherOf(camp);
    const canTint = !!ctx.paid?.();
    if (!canTint) delete w.tint; // a GM who left the paid tiers keeps the weather, without its colour
    ack?.({ ...w, canTint: isGm && canTint });
  });

  socket.on("setWeather", (a: unknown, b: unknown) => {
    const [p, ack] = split(a, b);
    if (!isGm) return void ack?.({ error: "Only the GM can do that" });
    if (!allowed()) return void ack?.({ error: "Too fast, wait a moment" });
    const w = cleanWeather(p);
    if (w.tint && !ctx.paid?.()) return void ack?.({ error: TINT_PAID_ONLY });
    (camp.map as { weather?: Weather }).weather = w.kind === "none" ? undefined : w;
    ctx.save();
    ctx.broadcast("weather", w);
    ack?.({ ok: true });
  });
}
