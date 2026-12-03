import { useState, type CSSProperties } from "react";
import type { Token } from "./types";
import type { SheetsApi } from "./useSheets";

// The Tokens tab: one list for tokens and character sheets.
//   On this map: every token you can see. HP is typed here; ⌖ shows it on the map; ▶ opens its sheet
//                (GM: "+" makes a sheet for a token that has none). Click the name to select it (toolbar on the map).
//   Not on this map: sheets that have no token here. ⤓ (GM) puts one on the map; ▶ opens the sheet.
//   Search (batch 83): type part of a name to filter both lists.
const rowStyle = (sel: boolean): CSSProperties => ({
  display: "flex", alignItems: "center", gap: 6, padding: "5px 6px", borderRadius: 8,
  border: sel ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #e3e3e3)", background: sel ? "#f1c40f26" : "transparent", marginBottom: 4,
});
const iconBtn: CSSProperties = {
  width: 28, height: 26, padding: 0, cursor: "pointer", flex: "none",
  display: "inline-flex", alignItems: "center", justifyContent: "center",
};
const head: CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--vtt-subtext, #666)", margin: "10px 0 4px", textTransform: "uppercase", letterSpacing: 0.4 };
const num: CSSProperties = { width: 42, padding: "1px 3px" };

function hpColor(hp: number, max: number) {
  const r = max > 0 ? hp / max : 0;
  return r > 0.5 ? "#2ecc71" : r > 0.25 ? "#f1c40f" : "#e74c3c";
}
function Avatar({ image, color }: { image?: string; color?: string }) {
  return (
    <span
      style={{
        width: 24, height: 24, borderRadius: "50%", flex: "none", border: "1px solid #bbb",
        background: image ? `url("${image}") center / cover no-repeat` : color ?? "#9e9e9e",
      }}
    />
  );
}
// D&D 5e: the token's Armor Class (from its sheet), a small shield before the name
function AcBadge({ ac }: { ac: unknown }) {
  if (typeof ac !== "number" || !Number.isFinite(ac)) return null;
  return (
    <span title={`Armor Class ${ac}`} aria-label={`AC ${ac}`} style={{ position: "relative", width: 24, height: 26, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      <svg width="24" height="26" viewBox="0 0 24 26" aria-hidden style={{ position: "absolute", inset: 0 }}>
        <path d="M12 1 L22 4.5 V12 C22 18.5 17.5 23 12 25 C6.5 23 2 18.5 2 12 V4.5 Z" fill="#5d6d7e" stroke="#2c3e50" strokeWidth="1.2" />
      </svg>
      <span style={{ position: "relative", color: "#fff", fontSize: 11, fontWeight: 700, lineHeight: 1 }}>{ac}</span>
    </span>
  );
}
const Play = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M6 3l15 9-15 9z" fill="#222" /></svg>
);
const Find = () => (
  <img src="/assets/findtoken.webp" alt="" width={18} height={18} draggable={false} style={{ mixBlendMode: "multiply", pointerEvents: "none" }} />
);

export function TokensList(props: {
  tokens: Token[]; isGm: boolean; meId: string; selectedId: string | null; sheets: SheetsApi; hasSheets: boolean;
  select: (t: Token) => void; // select it and show it on the map
  setHp: (t: Token, hp: number) => void;
  setMaxHp: (t: Token, max: number) => void;
  note: (text: string) => void; // show an error
  library?: { sheetId?: string; image?: string }[]; // saved tokens: their picture is used for sheets not on this map
}) {
  const { tokens, isGm, sheets } = props;
  const canEdit = (t: Token) => isGm || t.ownerId === props.meId;
  const onMap = new Set(tokens.map((t) => t.sheetId).filter(Boolean));
  const offMap = props.hasSheets ? Object.values(sheets.sheets).filter((s) => !onMap.has(s.id)) : [];
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (name: string) => words.every((w) => name.toLowerCase().includes(w));
  const shownTokens = tokens.filter((t) => hit(t.label ?? ""));
  const shownOff = offMap.filter((s) => hit(s.name || "Unnamed"));
  const count = (shown: number, all: number) => (words.length ? `${shown} of ${all}` : String(all));
  const run = async (p: Promise<{ error?: string }>) => {
    const r = await p;
    if (r.error) props.note(r.error);
  };

  return (
    <div>
      {(tokens.length + offMap.length > 0 || q) && (
        <input
          type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search tokens by name"
          style={{ width: "100%", boxSizing: "border-box", marginTop: 6, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--vtt-border, #ccc)", background: "var(--vtt-bg, #fff)", color: "inherit" }}
        />
      )}
      <div style={head}>On this map ({count(shownTokens.length, tokens.length)})</div>
      {tokens.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)", fontSize: 13 }}>No tokens yet.</div>}
      {tokens.length > 0 && shownTokens.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)", fontSize: 13 }}>No token matches.</div>}
      {shownTokens.map((t) => {
        const sheet = t.sheetId ? sheets.sheets[t.sheetId] : undefined;
        const edit = canEdit(t);
        return (
          <div key={t.id} id={`tok-${t.id}`} style={{ ...rowStyle(t.id === props.selectedId), opacity: t.hidden ? 0.7 : 1, flexWrap: "wrap" }}>
            <button
              onClick={() => props.select(t)} title="Select (shows its toolbar on the map)"
              style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 90, border: "none", background: "none", color: "inherit", padding: 0, cursor: "pointer", textAlign: "left" }}
            >
              <Avatar image={t.image} />
              {sheet?.engine === "dnd5e" && <AcBadge ac={sheet.derived.ac} />}
              <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t.label}{t.hidden ? " (hidden)" : ""}{t.locked ? " 🔒" : ""}
              </b>
            </button>
            {t.hp !== undefined && t.maxHp !== undefined && (
              <span style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 13 }}>
                <input
                  key={`${t.id}hp${t.hp}`} type="number" defaultValue={t.hp} disabled={!edit} style={num} aria-label="HP"
                  onBlur={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && !Number.isNaN(v) && v !== t.hp) props.setHp(t, v); }}
                />
                /
                <input
                  key={`${t.id}max${t.maxHp}`} type="number" defaultValue={t.maxHp} disabled={!isGm || !!t.sheetId} style={num} aria-label="Max HP"
                  title={t.sheetId ? "Max HP comes from the character sheet" : undefined}
                  onBlur={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && !Number.isNaN(v) && v !== t.maxHp) props.setMaxHp(t, v); }}
                />
              </span>
            )}
            <button style={iconBtn} title="Show it on the map" aria-label="Find token" onClick={() => props.select(t)}><Find /></button>
            {sheet ? (
              <button style={iconBtn} title="Open the character sheet" aria-label="Open sheet" onClick={() => sheets.openSheet(sheet.id)}><Play /></button>
            ) : isGm && props.hasSheets ? (
              <button style={{ ...iconBtn, fontSize: 16 }} title="Make a character sheet for this token" aria-label="Make a sheet" onClick={() => run(sheets.sheetForToken(t.id))}>+</button>
            ) : (
              <span style={{ width: 28 }} />
            )}
            {t.hp !== undefined && t.maxHp !== undefined && t.maxHp > 0 && (
              <div style={{ flexBasis: "100%", height: 3, background: "#e3e3e3", borderRadius: 2, overflow: "hidden" }}>
                <div style={{ width: `${Math.max(0, Math.min(100, (t.hp / t.maxHp) * 100))}%`, height: "100%", background: hpColor(t.hp, t.maxHp) }} />
              </div>
            )}
          </div>
        );
      })}

      {offMap.length > 0 && (
        <>
          <div style={head}>Not on this map ({count(shownOff.length, offMap.length)})</div>
          {shownOff.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)", fontSize: 13 }}>No character matches.</div>}
          {shownOff.map((s) => {
            const saved = props.library?.find((x) => x.sheetId === s.id && x.image)?.image;
            const portrait = saved || (typeof s.values.portrait === "string" ? s.values.portrait : undefined);
            return (
              <div key={s.id} style={rowStyle(false)}>
                <span style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 90 }}>
                  <Avatar image={portrait || undefined} />
                  <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name || "Unnamed"}</b>
                </span>
                {s.hp !== null && <span style={{ fontSize: 13, color: "var(--vtt-subtext, #555)" }}>HP {s.hp}{s.hpMax !== null ? ` / ${s.hpMax}` : ""}</span>}
                {isGm && (
                  <button style={iconBtn} title="Put a token for this character on the map" aria-label="Put on map" onClick={() => run(sheets.createToken(s.id))}>
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d="M11 3h2v10.2l3.6-3.6L18 11l-6 6-6-6 1.4-1.4 3.6 3.6zM4 19h16v2H4z" fill="#222" /></svg>
                  </button>
                )}
                <button style={iconBtn} title="Open the character sheet" aria-label="Open sheet" onClick={() => sheets.openSheet(s.id)}><Play /></button>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
