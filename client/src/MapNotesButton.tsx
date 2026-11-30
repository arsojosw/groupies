import { useOnlyOnePopup } from "./onePopup";
import { useEffect, useState } from "react";
import { TrashIcon } from "./TrashIcon";
import type { CSSProperties } from "react";
import type { MapNotesApi } from "./useMapNotes";
import { NOTE_COLORS, NOTE_GLYPHS, NOTE_ICON_IDS, NoteGlyph, type NoteDraft } from "./NoteIcons";

const MAX_TEXT = 200;

// GM: the round Notes button (below the polygon button), the note form, and the two small bars:
// "tap the map to place it" and "note selected: delete".
export function MapNotesButton({
  api, floating, draft, setDraft,
}: {
  api: MapNotesApi; floating: CSSProperties; draft: NoteDraft | null; setDraft: (d: NoteDraft | null) => void;
}) {
  const [open, setOpen] = useState(false);
  useOnlyOnePopup("notes", open, () => setOpen(false)); // only one tool pop-up open at a time
  const [icon, setIcon] = useState("pin");
  const [color, setColor] = useState(NOTE_COLORS[0]);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const placing = draft !== null;
  const ready = text.trim().length > 0;
  const pill = (active: boolean): CSSProperties => ({
    cursor: "pointer", borderRadius: 8, padding: 3, display: "flex", alignItems: "center", justifyContent: "center",
    border: active ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #ccc)", background: active ? "#f1c40f33" : "transparent", color: "inherit",
  });
  const bar: CSSProperties = {
    ...floating, position: "fixed", zIndex: 100, padding: "8px 10px", fontSize: 13,
    display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
  };
  const del = async () => {
    if (!api.selected) return;
    const r = await api.remove(api.selected);
    if (r.error) setErr(r.error);
  };

  // Delete / Backspace: delete the selected note (not while typing in a box, not while placing one)
  useEffect(() => {
    if (!api.selected || placing) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if ((e.key === "Delete" || e.key === "Backspace") && !typing) {
        e.preventDefault();
        del();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div style={{ position: "relative" }}>
      <button
        title="Map notes" aria-label="Map notes" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        style={{
          ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
          border: open || placing ? "3px solid #f1c40f" : "1px solid #bbb", background: open || placing ? "#fff6cc" : "#fff",
        }}
      >
        <NoteGlyph icon="pin" color="#e74c3c" size={20} />
      </button>

      {open && (
        <div style={{ ...floating, position: "absolute", left: 52, top: 0, padding: "10px 12px", width: 260, fontSize: 13, zIndex: 5 /* batch 46: theme colours */ }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>New note on this map</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 5 }}>
            {NOTE_ICON_IDS.map((id) => (
              <button key={id} title={NOTE_GLYPHS[id].label} aria-label={NOTE_GLYPHS[id].label} style={pill(icon === id)} onClick={() => setIcon(id)}>
                <NoteGlyph icon={id} color={color} size={24} />
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 5, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
            {NOTE_COLORS.map((c) => (
              <button
                key={c} aria-label={`Colour ${c}`} onClick={() => setColor(c)}
                style={{ width: 22, height: 22, borderRadius: "50%", background: c, cursor: "pointer", border: color === c ? "3px solid #f1c40f" : "1px solid #888", padding: 0 }}
              />
            ))}
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Pick a colour" style={{ width: 26, height: 24, padding: 0 }} />
          </div>
          <textarea
            value={text} maxLength={MAX_TEXT} rows={4} placeholder="Write the note..."
            onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT))}
            style={{ width: "100%", boxSizing: "border-box", marginTop: 8, resize: "vertical", fontFamily: "inherit", fontSize: 13 }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
            <span style={{ color: text.length >= MAX_TEXT ? "#c0392b" : "#666" }}>{text.length}/{MAX_TEXT}</span>
            <button
              disabled={!ready}
              onClick={() => { setErr(""); setDraft({ icon, color, text: text.trim() }); setOpen(false); }}
            >
              Place on map
            </button>
          </div>
          {err && <div style={{ color: "#c0392b", marginTop: 6 }}>{err}</div>}
        </div>
      )}

      {placing && (
        <div style={{ ...bar, top: 12, left: 62 }}>
          <NoteGlyph icon={draft.icon} color={draft.color} size={22} />
          <span>Tap the map to put the note there.</span>
          <button onClick={() => setDraft(null)}>Cancel</button>
        </div>
      )}
      {!placing && api.selected && (
        <div style={{ ...bar, bottom: 16, left: "50%", transform: "translateX(-50%)" }}>
          <span style={{ whiteSpace: "nowrap" }}>Note selected</span>
          <button onClick={del} style={{ color: "#c0392b", lineHeight: 0 }} title="Delete note (Delete / Backspace key)" aria-label="Delete note">
            <TrashIcon title="Delete note (Delete / Backspace key)" />
          </button>
          <button onClick={() => api.toggle(api.selected as string)}>Close</button>
          {err && <span style={{ color: "#c0392b" }}>{err}</span>}
        </div>
      )}
    </div>
  );
}
