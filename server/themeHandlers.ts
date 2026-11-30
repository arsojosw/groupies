// Run through index.ts. The colours of the windows, panels and pop-ups at a table: the GM picks them, everybody sees them.
//   themeHello (ack: Theme)     the table's colours (asked on connect)
//   setTheme { bg, border, text, subtext } | null    GM only; null = back to the default; sent to everybody as "theme"
import type { Campaign } from "./store";

export type Theme = { bg: string; border: string; text: string; subtext: string };
export const DEFAULT_THEME: Theme = { bg: "#ffffff", border: "#bbbbbb", text: "#222222", subtext: "#777777" };
const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);

export function cleanTheme(raw: unknown): Theme {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { bg: hex(o.bg, DEFAULT_THEME.bg), border: hex(o.border, DEFAULT_THEME.border), text: hex(o.text, DEFAULT_THEME.text), subtext: hex(o.subtext, DEFAULT_THEME.subtext) };
}
export const themeOf = (camp: Campaign): Theme => cleanTheme((camp as { theme?: unknown }).theme);

type Ctx = { camp: Campaign; isGm: boolean; save: () => void; broadcast: (event: string, payload: unknown) => void };
type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;

export function registerThemeHandlers(socket: Sock, ctx: Ctx) {
  const { camp, isGm } = ctx;
  let count = 0;
  let since = Date.now();
  const allowed = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count <= 40;
  };
  const split = (a: unknown, b: unknown): [unknown, Ack | undefined] =>
    typeof a === "function" ? [undefined, a as Ack] : [a, typeof b === "function" ? (b as Ack) : undefined];

  socket.on("themeHello", (a: unknown, b: unknown) => {
    const [, ack] = split(a, b);
    if (allowed()) ack?.(themeOf(camp));
  });
  socket.on("setTheme", (a: unknown, b: unknown) => {
    const [p, ack] = split(a, b);
    if (!isGm) return void ack?.({ error: "Only the GM can do that" });
    if (!allowed()) return void ack?.({ error: "Too fast, wait a moment" });
    const t = p === null ? DEFAULT_THEME : cleanTheme(p);
    (camp as { theme?: Theme }).theme = p === null ? undefined : t;
    ctx.save();
    ctx.broadcast("theme", t);
    ack?.({ ok: true });
  });
}
