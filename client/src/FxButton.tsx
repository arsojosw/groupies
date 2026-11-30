import { useOnlyOnePopup } from "./onePopup";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { FxApi } from "./useFx";
import { EMITTERS } from "./fxPresets";
import { TrashIcon } from "./TrashIcon";
import { TintPicker } from "./TintPicker";

const SIZES: [number, string][] = [[0.6, "Small"], [1, "Normal"], [1.6, "Big"], [2.5, "Huge"]];
const label = (kind: string) => EMITTERS.find((e) => e.id === kind)?.label ?? kind;
const icon = (kind: string) => EMITTERS.find((e) => e.id === kind)?.icon ?? "✨";
const SPARKLE = "M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9zM5 15l.7 1.8 1.8.7-1.8.7L5 20l-.7-1.8L2.5 17.5l1.8-.7z";

// GM: the "map effects" button (below the notes button), its menu, and the bars for placing / deleting an effect
export function FxButton({ api, floating }: { api: FxApi; floating: CSSProperties }) {
  const [open, setOpen] = useState(false);
  useOnlyOnePopup("fx", open, () => setOpen(false)); // only one tool pop-up open at a time
  const [kind, setKind] = useState("torch");
  const [scale, setScale] = useState(1);
  const [tint, setTint] = useState<string | null>(null); // paid tiers: a colour for the new effect
  const [err, setErr] = useState("");
  const placing = api.draft !== null;
  const tintTimer = useRef<number | undefined>(undefined);
  const sel = api.selected ? api.emitters.find((e) => e.id === api.selected) : undefined;
  const bar: CSSProperties = {
    ...floating, position: "fixed", zIndex: 100, padding: "8px 10px", fontSize: 13,
    display: "flex", gap: 10, alignItems: "center", flexWrap: "nowrap",
  };
  const del = async () => {
    if (!sel) return;
    const r = await api.removeEmitter(sel.id);
    if (r.error) setErr(r.error);
  };
  // Esc stops placing; Delete / Backspace deletes the selected effect (not while typing)
  useEffect(() => {
    if (!placing && !sel) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (e.key === "Escape") { api.setDraft(null); api.select(null); }
      else if ((e.key === "Delete" || e.key === "Backspace") && sel && !placing && !typing) { e.preventDefault(); del(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const pill = (on: boolean): CSSProperties => ({
    padding: "3px 8px", fontSize: 13, cursor: "pointer", borderRadius: 14, color: "inherit",
    border: on ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: on ? "#f1c40f33" : "transparent",
  });

  return (
    <div style={{ position: "relative" }}>
      <button
        title="Map effects (torch, fireflies...)" aria-label="Map effects" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        style={{
          ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
          border: open || placing ? "3px solid #f1c40f" : "1px solid #bbb", background: open || placing ? "#fff6cc" : "#fff",
        }}
      >
        <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden><path d={SPARKLE} fill="#8e44ad" /></svg>
      </button>
      {open && (
        <div style={{ ...floating, position: "absolute", left: 52, top: 0, padding: "10px 12px", width: 250, fontSize: 13, zIndex: 5 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Effect on a spot of this map</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {EMITTERS.map((e) => (
              <button key={e.id} style={pill(kind === e.id)} onClick={() => setKind(e.id)} title={e.label}>{e.icon} {e.label}</button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 8, alignItems: "center" }}>
            Size
            {SIZES.map(([v, n]) => <button key={v} style={pill(scale === v)} onClick={() => setScale(v)}>{n}</button>)}
          </div>
          <TintPicker value={tint ?? undefined} allowed={api.canTint} onChange={setTint} />
          <button style={{ marginTop: 10 }} onClick={() => { setErr(""); api.select(null); api.setDraft({ kind, scale, ...(tint && api.canTint ? { tint } : {}) }); setOpen(false); }}>
            Place on map
          </button>
          {err && <div style={{ color: "#c0392b", marginTop: 6 }}>{err}</div>}
        </div>
      )}
      {placing && (
        <div style={{ ...bar, top: 12, left: 62 }}>
          <span>{icon(api.draft!.kind)} Tap the map to put the {label(api.draft!.kind).toLowerCase()} there.</span>
          <button onClick={() => api.setDraft(null)}>Cancel</button>
        </div>
      )}
      {!placing && sel && (
        <div style={{ ...bar, top: 12, left: 62 }}>
          <span style={{ whiteSpace: "nowrap" }}>{icon(sel.kind)} {label(sel.kind)} selected</span>
          <button onClick={del} style={{ color: "#c0392b", lineHeight: 0 }} title="Delete effect (Delete / Backspace key)" aria-label="Delete effect">
            <TrashIcon title="Delete effect (Delete / Backspace key)" />
          </button>
          {api.canTint && (
            <label style={{ display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }} title="Colour of this effect for everyone">
              Tint
              <input
                type="color" value={sel.tint ?? "#ffffff"} style={{ width: 30, height: 22, padding: 0 }}
                onChange={(e) => {
                  const c = e.target.value; // sent when the picker rests a moment
                  window.clearTimeout(tintTimer.current);
                  tintTimer.current = window.setTimeout(async () => setErr((await api.tintEmitter(sel.id, c)).error ?? ""), 300);
                }}
              />
              {sel.tint && <button style={{ fontSize: 12 }} onClick={async () => setErr((await api.tintEmitter(sel.id, null)).error ?? "")}>Normal</button>}
            </label>
          )}
          <button onClick={() => api.select(null)}>Close</button>
          {err && <span style={{ color: "#c0392b" }}>{err}</span>}
        </div>
      )}
    </div>
  );
}

// GM: small markers where the map effects are, to select one (players only see the effect itself)
export function FxHandles({ api, sc }: { api: FxApi; sc: (n: number) => string }) {
  if (!api.emitters.length) return null;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, zIndex: 99960 }}>
      {api.emitters.map((e) => {
        const on = api.selected === e.id;
        return (
          <div
            key={e.id} data-fx-id={e.id} title={`${label(e.kind)}: click to select`}
            style={{
              position: "absolute", left: e.x, top: e.y, width: sc(22), height: sc(22), transform: "translate(-50%, -50%)",
              borderRadius: "50%", cursor: "pointer", pointerEvents: "auto", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: sc(12), background: on ? "#fff6cc" : "#ffffffaa", border: on ? `${sc(2)} solid #f1c40f` : `${sc(1)} dashed #8e44ad`,
            }}
          >
            {icon(e.kind)}
          </div>
        );
      })}
    </div>
  );
}
