import { useEffect, useRef, useState } from "react";
import { DEFAULT_THEME, THEME_PRESETS, type Theme, type ThemeApi } from "./useTheme";

// Settings (GM): the colours of windows, panels and pop-ups for everybody at the table.
// Every change is sent right away (a colour picker being dragged: once it rests for a moment).
export function ThemeSettings({ api }: { api: ThemeApi }) {
  const [draft, setDraft] = useState<Theme>(api.theme);
  const [note, setNote] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => setDraft(api.theme), [api.theme]);
  useEffect(() => () => window.clearTimeout(timer.current ?? undefined), []);

  const send = (t: Theme | null, wait: number) => {
    window.clearTimeout(timer.current ?? undefined);
    setNote("");
    timer.current = window.setTimeout(async () => {
      const r = await api.save(t);
      setNote(r.error ?? "Everybody at the table sees these colours.");
    }, wait);
  };
  const choose = (t: Theme, wait: number) => {
    setDraft(t);
    api.preview(t); // right away on this screen
    send(t, wait);
  };
  const field = (k: keyof Theme, label: string) => (
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 14, marginTop: 6 }}>
      {label}
      <input
        type="color" value={draft[k]} onChange={(e) => choose({ ...draft, [k]: e.target.value }, 500)}
        style={{ width: 44, height: 26, padding: 0 }}
      />
    </label>
  );
  return (
    <div>
      <div style={{ fontWeight: 600, marginTop: 20 }}>Window colours</div>
      <div style={{ fontSize: 12, opacity: 0.75 }}>Panels, windows and pop-ups, for everybody at this table (players too).</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
        {THEME_PRESETS.map((p) => (
          <button
            key={p.name} onClick={() => choose(p.theme, 0)} title={`${p.name} colours`}
            style={{ background: p.theme.bg, color: p.theme.text, border: `2px solid ${p.theme.border}`, borderRadius: 6, padding: "2px 10px", cursor: "pointer" }}
          >
            {p.name}
          </button>
        ))}
      </div>
      {field("bg", "Background")}
      {field("border", "Border")}
      {field("text", "Text")}
      {field("subtext", "Sub text (labels, hints)")}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button onClick={() => { setDraft(DEFAULT_THEME); api.preview(DEFAULT_THEME); send(null, 0); }}>Default</button>
      </div>
      {note && <div style={{ fontSize: 12, marginTop: 4, opacity: 0.8 }}>{note}</div>}
    </div>
  );
}
