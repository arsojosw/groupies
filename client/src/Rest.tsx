import { useState } from "react";
import type { CSSProperties } from "react";
import type { SheetView } from "./sheetTypes";
import { socket } from "./socket";

// D&D 5e "Short rest" / "Long rest" buttons (under the portrait) and their pop-ups. The server does the rest itself
// (castSpell.ts takeRest): it rolls the Hit Dice, heals, gives back slots and features, and tells the chat.
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const call = (payload: unknown): Promise<{ ok?: boolean; error?: string; text?: string }> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
    socket.emit("sheetRest", payload, (r: { ok?: boolean; error?: string; text?: string }) => {
      window.clearTimeout(t);
      resolve(r ?? {});
    });
  });

// the Hit Dice left, biggest first (as the server counts them)
function diceLeft(sheet: SheetView): number[] {
  const v = sheet.values, d = sheet.derived as Record<string, unknown>;
  const pool: number[] = [];
  const add = (n: number, die: number) => { for (let i = 0; i < n; i++) pool.push(die); };
  add(num(v.level), num(v.hitDie) || 8);
  add(num(d.lv2), num(v.hitDie2) || 8);
  add(num(d.lv3), num(v.hitDie3) || 8);
  pool.sort((a, b) => b - a);
  return pool.slice(Math.min(pool.length, num(v.hitDiceUsed)));
}
const summary = (dice: number[]) => {
  const by = new Map<number, number>();
  for (const d of dice) by.set(d, (by.get(d) ?? 0) + 1);
  return [...by].map(([d, n]) => `${n}d${d}`).join(" + ") || "none";
};

export function RestButtons({ sheet }: { sheet: SheetView }) {
  const [open, setOpen] = useState<"short" | "long" | null>(null);
  const btn: CSSProperties = { width: "100%", height: 30, fontSize: 13, cursor: "pointer" };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
      <button type="button" style={btn} onClick={() => setOpen("short")} title="Spend Hit Dice to heal; Pact Magic slots and short-rest features come back">Short rest</button>
      <button type="button" style={btn} onClick={() => setOpen("long")} title="HP, Hit Dice, spell slots and features come back">Long rest</button>
      {open && <RestDialog sheet={sheet} kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RestDialog({ sheet, kind, onClose }: { sheet: SheetView; kind: "short" | "long"; onClose: () => void }) {
  const v = sheet.values, d = sheet.derived as Record<string, unknown>;
  const hp = num(v.hp), hpMax = num(d.hpMax), con = num(d.con_mod);
  const left = diceLeft(sheet);
  const [dice, setDice] = useState(left.length ? 1 : 0);
  const [untilFull, setUntilFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const go = async () => {
    setBusy(true);
    setErr("");
    const r = await call(kind === "short" ? { id: sheet.id, kind, ...(untilFull ? { untilFull: true } : { dice }) } : { id: sheet.id, kind });
    setBusy(false);
    if (r.error) return setErr(r.error);
    setDone(r.text ?? "Done.");
  };
  const feats = (Array.isArray(v.features) ? v.features : []) as Record<string, unknown>[];
  const back = feats.filter((f) => num(f.used) > 0 && (f.recharge === "short" || (kind === "long" && f.recharge === "long"))).length;
  return (
    <div
      role="dialog" aria-modal="true" aria-label={kind === "short" ? "Short rest" : "Long rest"}
      onPointerDown={(e: { target: unknown; currentTarget: unknown }) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "#0006", zIndex: 300000, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}
    >
      <div style={{ background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", border: "1px solid var(--vtt-border, #bbb)", borderRadius: 10, padding: 14, width: 340, maxWidth: "100%", boxShadow: "0 8px 30px #0007", fontSize: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>{kind === "short" ? "Short rest" : "Long rest"}</div>
        <div style={{ ...gray, marginTop: 2 }}>HP {hp} / {hpMax} · Hit Dice left: {summary(left)}</div>
        {done ? (
          <>
            <div style={{ marginTop: 10 }}>{done}</div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button type="button" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <>
            {kind === "short" ? (
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: untilFull ? 0.5 : 1 }}>
                  Hit Dice to spend
                  <input
                    type="number" className="vtt-nospin" min={0} max={left.length} value={dice} disabled={untilFull || !left.length}
                    onChange={(e) => setDice(Math.max(0, Math.min(left.length, Math.round(Number(e.target.value) || 0))))}
                    style={{ width: 56, font: "inherit", padding: "2px 4px" }}
                  />
                  <span style={gray}>of {left.length}</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" checked={untilFull} disabled={!left.length} onChange={(e) => setUntilFull(e.target.checked)} />
                  Roll until full HP <span style={gray}>(one die at a time, stops at max HP)</span>
                </label>
                <div style={gray}>
                  Each die heals its roll {con >= 0 ? "+" : "−"} {Math.abs(con)} (CON). Also back: Pact Magic slots{back ? `, ${back} feature${back === 1 ? "" : "s"}` : ""}.
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
                <div>After 8 hours of rest:</div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  <li>HP back to {hpMax}</li>
                  <li>All Hit Dice back</li>
                  <li>All spell slots and Pact Magic slots back</li>
                  {back > 0 && <li>{back} feature{back === 1 ? "" : "s"} can be used again</li>}
                  {num(v.exhaustion) > 0 && <li>Exhaustion {num(v.exhaustion)} → {num(v.exhaustion) - 1}</li>}
                </ul>
              </div>
            )}
            {err && <div style={{ color: "#c0392b", marginTop: 8 }}>{err}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={onClose}>Cancel</button>
              <button type="button" disabled={busy} onClick={go} style={{ fontWeight: 700 }}>
                {kind === "short" ? (untilFull || dice > 0 ? "🎲 Roll and rest" : "Rest") : "Take a long rest"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
