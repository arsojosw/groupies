// Run through index.ts. Map notes: an icon with a short text on a spot of a map. Every map has its own notes.
//   notesHello (ack: Note[])         the notes of the open map (asked on connect and when the map changes)
//   noteAdd { icon, text, color, x, y }   GM only; sent to everybody as "noteAdded"
//   noteDelete { id }                GM only; sent to everybody as "noteRemoved"
// Showing and hiding the text is done on each screen, nothing is saved for it.
import { randomUUID } from "node:crypto";
import type { Campaign } from "./store";

export const NOTE_ICONS = [
  "pin", "heart", "home", "star", "flag", "skull", "exclamation", "cross",
  "circle", "square", "triangle", "diamond", "hexagon",
] as const;
export type Note = { id: string; icon: string; text: string; color: string; x: number; y: number };
export const MAX_NOTES = 100; // on one map
export const MAX_NOTE_TEXT = 200;

// the notes live on the map itself (like its weather), so they are saved with it
export const notesOf = (camp: Campaign): Note[] => {
  const m = camp.map as { notes?: Note[] };
  return (m.notes ??= []);
};

export function cleanNote(raw: unknown, w: number, h: number): Note | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const icon = NOTE_ICONS.find((i) => i === o.icon);
  const text = typeof o.text === "string" ? o.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, MAX_NOTE_TEXT) : "";
  const x = Number(o.x);
  const y = Number(o.y);
  if (!icon || !text || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const color = typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : "#e74c3c";
  const cl = (n: number, hi: number) => Math.round(Math.min(hi, Math.max(0, n)) * 10) / 10;
  return { id: randomUUID(), icon, text, color, x: cl(x, w), y: cl(y, h) };
}

type Ctx = {
  camp: Campaign;
  isGm: boolean;
  save: () => void;
  broadcast: (event: string, payload: unknown) => void; // to everybody at the table
};
type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;

export function registerNotesHandlers(socket: Sock, ctx: Ctx) {
  const { camp, isGm } = ctx;
  let count = 0;
  let since = Date.now();
  const allowed = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count <= 30;
  };
  const split = (a: unknown, b: unknown): [unknown, Ack | undefined] =>
    typeof a === "function" ? [undefined, a as Ack] : [a, typeof b === "function" ? (b as Ack) : undefined];

  socket.on("notesHello", (a: unknown, b: unknown) => {
    const [, ack] = split(a, b);
    if (allowed()) ack?.(notesOf(camp));
  });

  socket.on("noteAdd", (a: unknown, b: unknown) => {
    const [p, ack] = split(a, b);
    if (!isGm) return void ack?.({ error: "Only the GM can do that" });
    if (!allowed()) return void ack?.({ error: "Too fast, wait a moment" });
    const list = notesOf(camp);
    if (list.length >= MAX_NOTES) return void ack?.({ error: `A map can have ${MAX_NOTES} notes at most` });
    const n = cleanNote(p, camp.map.w, camp.map.h);
    if (!n) return void ack?.({ error: "A note needs an icon, some text and a spot on the map" });
    list.push(n);
    ctx.save();
    ctx.broadcast("noteAdded", n);
    ack?.({ ok: true });
  });

  socket.on("noteDelete", (a: unknown, b: unknown) => {
    const [p, ack] = split(a, b);
    if (!isGm) return void ack?.({ error: "Only the GM can do that" });
    if (!allowed()) return void ack?.({ error: "Too fast, wait a moment" });
    const id = (p as { id?: unknown } | undefined)?.id;
    const list = notesOf(camp);
    const i = list.findIndex((n) => n.id === id);
    if (i < 0) return void ack?.({ ok: true });
    list.splice(i, 1);
    ctx.save();
    ctx.broadcast("noteRemoved", id);
    ack?.({ ok: true });
  });
}
