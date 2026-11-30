import { useState } from "react";
import type { CSSProperties } from "react";
import type { FieldDef, Row, Ruleset } from "./engineTypes";
import type { SheetView } from "./sheetTypes";
import { socket } from "./socket";

// D&D 5e spell slots on the sheet: for each level the number of slots (typed) and one tick box per slot
// (ticked = used). Pact Magic (Warlock) has its own section: its slots are all of one level and come back on a
// short rest. And the "Cast" pop-up of a spell: which slot to spend; casting tells the chat.
type Edit = (change: { set: string; value: number }) => void;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const ORD = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

function MaxInput({ def, value, disabled, onCommit, width = 44 }: { def?: FieldDef; value: number; disabled: boolean; onCommit: (n: number) => void; width?: number }) {
  return (
    <input
      key={`${def?.id}:${value}`} type="number" className="vtt-nospin" defaultValue={value} disabled={disabled || !def}
      min={def?.type === "number" ? def.min : 0} max={def?.type === "number" ? def.max : 9} aria-label={def?.label}
      title={def?.label} style={{ width, padding: "2px 4px", boxSizing: "border-box", font: "inherit" }}
      onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (e.target.value !== "" && !Number.isNaN(n) && n !== value) onCommit(n); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}
export function Boxes({ max, used, disabled, onSet, label }: { max: number; used: number; disabled: boolean; onSet: (used: number) => void; label: string }) {
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {Array.from({ length: max }, (_, i) => (
        <input
          key={i} type="checkbox" checked={i < used} disabled={disabled}
          aria-label={`${label}: slot ${i + 1} ${i < used ? "used" : "available"}`}
          title={i < used ? "Used (click to give it back)" : "Available (click to mark as used)"}
          style={{ width: 18, height: 18, margin: 0, cursor: disabled ? "default" : "pointer", accentColor: "#8e44ad" }}
          // ticking a box uses it and the ones before it; unticking gives it back with the ones after it
          onChange={() => onSet(i < used ? i : i + 1)}
        />
      ))}
    </span>
  );
}

export function SpellSlots({ rs, sheet, canEdit, edit }: { rs: Ruleset; sheet: SheetView; canEdit: (id: string) => boolean; edit: Edit }) {
  const v = sheet.values;
  const def = (id: string) => rs.fields.find((f) => f.id === id);
  const [all, setAll] = useState(false);
  const levels = Array.from({ length: 9 }, (_, i) => i + 1);
  const withSlots = levels.filter((n) => num(v[`slots${n}_max`]) > 0);
  const shown = all || !withSlots.length ? levels : levels.filter((n) => n <= Math.max(...withSlots));
  const hasPact = !!def("pact_slots_max");
  const isWarlock = [1, 2, 3].some((s) => /warlock/i.test(String(v[s === 1 ? "className" : `className${s}`] ?? "")));
  const showPact = hasPact && (num(v.pact_slots_max) > 0 || isWarlock);
  const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid var(--vtt-border, #f0f0f0)", padding: "3px 0", minHeight: 28 };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div style={{ ...gray, display: "flex", gap: 8 }}>
        <span style={{ width: 62 }}>Level</span><span style={{ width: 44 }}>Slots</span><span>Tick a box when the slot is used</span>
      </div>
      {shown.map((n) => {
        const max = num(v[`slots${n}_max`]);
        const used = Math.min(max, num(v[`slots${n}_used`]));
        return (
          <div key={n} style={row}>
            <span style={{ width: 62, fontSize: 13 }}>Level {n}</span>
            <MaxInput def={def(`slots${n}_max`)} value={max} disabled={!canEdit(`slots${n}_max`)} onCommit={(x) => edit({ set: `slots${n}_max`, value: x })} />
            <Boxes max={max} used={used} label={`Level ${n}`} disabled={!canEdit(`slots${n}_used`)} onSet={(u) => edit({ set: `slots${n}_used`, value: u })} />
            {max > 0 && <span style={{ ...gray, marginLeft: "auto" }}>{max - used} left</span>}
          </div>
        );
      })}
      {shown.length < 9 && (
        <button type="button" style={{ alignSelf: "flex-start", fontSize: 12, marginTop: 4 }} onClick={() => setAll(true)}>Show all levels</button>
      )}
      {showPact && (() => {
        const max = num(v.pact_slots_max);
        const used = Math.min(max, num(v.pact_slots_used));
        return (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Pact Magic <span style={{ ...gray, fontWeight: 400 }}>(Warlock: all slots of one level, back on a short rest)</span></div>
            <div style={row}>
              <span style={{ width: 62, fontSize: 13 }} title="The level of every Pact Magic slot">Level</span>
              <MaxInput def={def("pact_level")} value={num(v.pact_level) || 1} disabled={!canEdit("pact_level")} onCommit={(x) => edit({ set: "pact_level", value: x })} />
              <span style={{ fontSize: 13 }}>Slots</span>
              <MaxInput def={def("pact_slots_max")} value={max} disabled={!canEdit("pact_slots_max")} onCommit={(x) => edit({ set: "pact_slots_max", value: x })} />
              <Boxes max={max} used={used} label="Pact Magic" disabled={!canEdit("pact_slots_used")} onSet={(u) => edit({ set: "pact_slots_used", value: u })} />
              {max > 0 && <span style={{ ...gray, marginLeft: "auto" }}>{max - used} left</span>}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// ---------------------------------------------------------------- casting
type Opt = { slot: number | "pact"; label: string; left: number };
export const castCall = (payload: unknown): Promise<{ ok?: boolean; error?: string; noSlot?: boolean }> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
    socket.emit("sheetCast", payload, (r: { ok?: boolean; error?: string; noSlot?: boolean }) => {
      window.clearTimeout(t);
      resolve(r ?? {});
    });
  });

export function CastDialog({ sheet, spell, isGm, onClose }: { sheet: SheetView; spell: Row; isGm: boolean; onClose: () => void }) {
  const v = sheet.values;
  const level = Math.max(1, Math.min(9, Math.round(num(spell.level))));
  const name = String(spell.name ?? "").trim() || "this spell";
  // only slots of the spell's level or higher, on levels this sheet has slots for
  const opts: Opt[] = [];
  for (let n = level; n <= 9; n++) {
    const max = num(v[`slots${n}_max`]);
    if (max > 0) opts.push({ slot: n, label: `Level ${n}`, left: Math.max(0, max - num(v[`slots${n}_used`])) });
  }
  const pl = num(v.pact_level);
  if (num(v.pact_slots_max) > 0 && pl >= level) {
    opts.push({ slot: "pact", label: `Pact Magic (level ${pl})`, left: Math.max(0, num(v.pact_slots_max) - num(v.pact_slots_used)) });
  }
  const first = opts.find((o) => o.left > 0) ?? opts[0];
  const [pick, setPick] = useState<number | "pact" | null>(first ? first.slot : null);
  const [confirm, setConfirm] = useState<string | null>(null); // the "no slot left: cast anyway?" question
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (force: boolean) => {
    setBusy(true);
    setErr("");
    const r = await castCall({ id: sheet.id, row: spell.id, slot: pick ?? 0, force });
    setBusy(false);
    if (r.noSlot && !force) return setConfirm(r.error ?? "No spell slot left");
    if (r.error) return setErr(r.error);
    onClose();
  };
  const chosen = opts.find((o) => o.slot === pick);
  const ask = (why: string) => setConfirm(why);
  return (
    <div
      role="dialog" aria-modal="true" aria-label={`Cast ${name}`}
      onPointerDown={(e: { target: unknown; currentTarget: unknown }) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "#0006", zIndex: 300000, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}
    >
      <div style={{ background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", border: "1px solid var(--vtt-border, #bbb)", borderRadius: 10, padding: 14, width: 320, maxWidth: "100%", boxShadow: "0 8px 30px #0007", fontSize: 14 }}>
        {confirm === null ? (
          <>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Cast {name}</div>
            <div style={gray}>A {ORD[level]}-level spell: it needs a slot of level {level} or higher.</div>
            {opts.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 10 }}>
                {opts.map((o) => (
                  <label key={String(o.slot)} style={{ display: "flex", gap: 8, alignItems: "center", opacity: o.left ? 1 : 0.6 }}>
                    <input type="radio" name="castslot" checked={pick === o.slot} onChange={() => setPick(o.slot)} />
                    <span style={{ flex: 1 }}>{o.label}</span>
                    <span style={gray}>{o.left ? `${o.left} left` : "none left"}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div style={{ marginTop: 10, color: "#c0392b" }}>This sheet has no spell slot of level {level} or higher.</div>
            )}
            {err && <div style={{ color: "#c0392b", marginTop: 8 }}>{err}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={onClose}>Cancel</button>
              {opts.length ? (
                <button
                  type="button" disabled={busy || pick === null}
                  onClick={() => (chosen && chosen.left < 1 ? ask(`No ${chosen.slot === "pact" ? "Pact Magic" : `level ${chosen.slot}`} spell slot left.`) : send(false))}
                  style={{ fontWeight: 700 }}
                >
                  Cast
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => { setPick(0); ask(`No spell slot of level ${level} or higher.`); }}>Cast anyway…</button>
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ fontWeight: 700, fontSize: 16, color: "#c0392b" }}>⚠ Spell slot can't be used</div>
            <div style={{ marginTop: 6 }}>{confirm} Do you want to cast {name} anyway?</div>
            {!isGm && <div style={{ ...gray, marginTop: 6 }}>The GM will get a whisper that you cast it without a spell slot.</div>}
            {err && <div style={{ color: "#c0392b", marginTop: 8 }}>{err}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => setConfirm(null)}>No</button>
              <button type="button" disabled={busy} onClick={() => send(true)} style={{ fontWeight: 700 }}>Yes, cast it</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
