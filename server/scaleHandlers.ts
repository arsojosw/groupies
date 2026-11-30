// Run through index.ts. Feet per square of every map: each map can have its own scale (default: the table's setting, 5 ft).
//   scaleHello (ack: { scales, def })   scales: { mapId: feetPerSquare } of the maps that have their own value; def: the table's default
//   setScale { mapId, ft }              GM only. ft: 1 to 100 (one decimal). Empty / null: back to the table's default
// Server -> everybody: "scales" ({ scales, def }). index.ts also sends "measure" (the rulers) when the open map's scale changes.
import type { Campaign } from "./store";

export const MIN_FT = 1;
export const MAX_FT = 100;

export function cleanFt(raw: unknown): number | null | undefined {
  if (raw === null || raw === undefined || raw === "") return null; // clear: use the table's default
  const n = Number(raw);
  if (!Number.isFinite(n) || n < MIN_FT || n > MAX_FT) return undefined; // not valid
  return Math.round(n * 10) / 10;
}

export function scalesOf(camp: Campaign): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, m] of Object.entries(camp.maps ?? {})) {
    const v = (m as { ftPerSquare?: unknown }).ftPerSquare;
    if (typeof v === "number" && v >= MIN_FT && v <= MAX_FT) out[id] = v;
  }
  return out;
}

// What the screen needs: the maps' own values and the default for the others (the table setting, 5 ft at first)
export const scaleInfo = (camp: Campaign) => ({
  scales: scalesOf(camp),
  def: Math.min(MAX_FT, Math.max(MIN_FT, Number((camp as { measure?: { ftPerSquare?: number } }).measure?.ftPerSquare) || 5)),
});

type Ctx = {
  camp: Campaign;
  isGm: boolean;
  save: () => void;
  broadcast: (event: string, payload: unknown) => void;
  changed: () => void; // the open map's scale may have changed: send "measure" again (index.ts)
};
type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;

export function registerScaleHandlers(socket: Sock, ctx: Ctx) {
  const { camp, isGm } = ctx;
  let count = 0;
  let since = Date.now();
  const allowed = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count <= 30;
  };
  const split = (a: unknown, b: unknown): [any, Ack | undefined] =>
    typeof a === "function" ? [undefined, a as Ack] : [a, typeof b === "function" ? (b as Ack) : undefined];

  socket.on("scaleHello", (a: unknown, b: unknown) => {
    const [, ack] = split(a, b);
    if (allowed()) ack?.(scaleInfo(camp));
  });

  socket.on("setScale", (a: unknown, b: unknown) => {
    const [p, ack] = split(a, b);
    if (!isGm) return void ack?.({ error: "Only the GM can do that" });
    if (!allowed()) return void ack?.({ error: "Too fast, wait a moment" });
    const map = typeof p?.mapId === "string" ? camp.maps?.[p.mapId] : undefined;
    if (!map) return void ack?.({ error: "That map no longer exists" });
    const ft = cleanFt(p.ft);
    if (ft === undefined) return void ack?.({ error: `Feet per square must be ${MIN_FT} to ${MAX_FT}` });
    const m = map as { ftPerSquare?: number };
    if (ft === null) delete m.ftPerSquare;
    else m.ftPerSquare = ft;
    ctx.save();
    ctx.broadcast("scales", scaleInfo(camp));
    ctx.changed();
    ack?.({ ok: true });
  });
}
