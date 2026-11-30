import { useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties } from "react";
import { row } from "./styles";
import type { Reply } from "./sheetTypes";
import type { SheetsApi } from "./useSheets";
import { SheetWindow } from "./SheetWindow";

type MemberLike = { id: string; name: string; role: string };

const card: CSSProperties = { border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, padding: 10, marginBottom: 8 };
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const red: CSSProperties = { fontSize: 12, color: "#c0392b", marginTop: 4 };

// Settings: which game engine this table uses
export function EngineSettings({ api, isGm }: { api: SheetsApi; isGm: boolean }) {
  const [note, setNote] = useState("");
  const current = api.engines.find((e) => e.id === api.engine);
  if (!isGm) {
    return (
      <div style={{ fontSize: 14 }}>
        Game engine: <b>{current?.name ?? api.engine}</b>
      </div>
    );
  }
  return (
    <div>
      <div style={{ fontWeight: 600 }}>Game engine</div>
      <div style={{ ...gray, marginTop: 2 }}>
        The rules used for character sheets at this table. Sheets are kept when you switch; they only show while
        their engine is selected.
      </div>
      <div style={{ ...row, marginTop: 6, gap: 14 }}>
        {api.engines.map((e) => (
          <label key={e.id} style={{ fontSize: 14 }}>
            <input
              type="radio" name="game-engine" checked={api.engine === e.id}
              onChange={async () => setNote((await api.setEngine(e.id)).error ?? "")}
            />{" "}
            {e.name}
          </label>
        ))}
      </div>
      {api.attribution && <div style={{ ...gray, marginTop: 6 }}>{api.attribution}</div>}
      {note && <div style={red}>{note}</div>}
    </div>
  );
}

// In the token editor (GM): which character sheet this token follows. Its HP and owner then come from the sheet.
export function SheetLinkSelect({ api, tokenId, sheetId }: { api: SheetsApi; tokenId: string; sheetId?: string }) {
  const [note, setNote] = useState("");
  if (api.engine === "default") return null;
  const list = Object.values(api.sheets);
  return (
    <span title="The token's HP and owner follow this character sheet">
      <select
        value={sheetId && api.sheets[sheetId] ? sheetId : ""}
        onChange={async (e) => setNote((await api.linkToken(tokenId, e.target.value || null)).error ?? "")}
      >
        <option value="">No character sheet</option>
        {list.map((s) => (
          <option key={s.id} value={s.id}>Sheet: {s.name || "Unnamed"}</option>
        ))}
      </select>
      {note && <span style={{ color: "#c0392b", fontSize: 12 }}> {note}</span>}
    </span>
  );
}

// The sheet window. Game.tsx draws this once, outside the side panel, so it stays open when the panel is
// minimized and a token double click can open it with the panel closed.
export function SheetWindowHost(
  { api, isGm, members, tokenOf, onFind }: { api: SheetsApi; isGm: boolean; members?: MemberLike[]; tokenOf?: TokenOf; onFind?: (tokenId: string) => void }
) {
  const opened = api.openId ? api.sheets[api.openId] : undefined;
  if (!opened || !api.ruleset) return null;
  return createPortal(
    <SheetWindow
      api={api} sheet={opened} rs={api.ruleset} isGm={isGm} onClose={() => api.openSheet(null)}
      tokenId={tokenOf?.(opened.id)} onFind={onFind} members={members}
    />,
    document.body
  );
}

// The Sheets tab: the list of character sheets. "Open" shows the full sheet.
// The id of the token on the open map that follows this sheet (undefined: none)
export type TokenOf = (sheetId: string) => string | undefined;

export function SheetsPanel(
  { api, isGm }: { api: SheetsApi; isGm: boolean; members?: MemberLike[]; tokenOf?: TokenOf; onFind?: (tokenId: string) => void }
) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const setOpenId = api.openSheet; // the window itself is SheetWindowHost, so it also works when this panel is closed
  const list = Object.values(api.sheets);
  const engineName = api.engines.find((e) => e.id === api.engine)?.name ?? api.engine;
  const { hp: hpId } = api.bindings;

  const run = async (key: string, p: Promise<Reply>) => {
    const r = await p;
    setNotes((n) => ({ ...n, [key]: r.error ?? "" }));
  };

  if (!api.ready) return <div style={{ color: "var(--vtt-subtext, #777)" }}>Loading...</div>;

  return (
    <div>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <b>Character sheets</b>
        <span style={gray}>{engineName}</span>
      </div>


      {list.length === 0 && (
        <div style={{ ...gray, marginTop: 12 }}>
          {isGm ? "No sheets yet. Add a token in the Tokens tab with \"Create character sheet\" ticked." : "The GM has not given you a sheet yet."}
        </div>
      )}

      <div style={{ marginTop: 10 }}>
        {list.map((s) => {
          const frozen = !isGm && s.locked.includes("*");
          return (
            <div key={s.id} style={card}>
              {/* name, HP and the open button on one line; the name is changed in the open sheet */}
              <div style={row}>
                <b style={{ flex: 1, minWidth: 80, overflowWrap: "anywhere" }}>{s.name || "Unnamed"}</b>
                {hpId && s.hp !== null && (
                  <span style={{ ...row, gap: 4, flexWrap: "nowrap" }}>
                    HP
                    <input
                      key={`${s.id}hp${s.hp}`} type="number" defaultValue={s.hp} disabled={frozen} style={{ width: 56 }}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (e.target.value !== "" && !Number.isNaN(v) && v !== s.hp) {
                          run(s.id, api.change(s.id, { set: hpId, value: v }));
                        }
                      }}
                    />
                    {s.hpMax !== null && <span>/ {s.hpMax}</span>}
                  </span>
                )}
                <button
                  title="Open the character sheet" aria-label="Open sheet" onClick={() => setOpenId(s.id)}
                  style={{ padding: 0, width: 30, height: 28, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M6 3l15 9-15 9z" fill="#222" /></svg>
                </button>
              </div>
              <div style={{ ...gray, marginTop: 4 }}>{s.summary || "Empty sheet"}</div>
              {notes[s.id] && <div style={red}>{notes[s.id]}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
