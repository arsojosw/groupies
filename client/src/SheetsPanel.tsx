import { useState } from "react";
import { TrashIcon } from "./TrashIcon";
import { createPortal } from "react-dom";
import type { CSSProperties } from "react";
import { row } from "./styles";
import type { Reply } from "./sheetTypes";
import type { SheetsApi } from "./useSheets";
import { SheetWindow } from "./SheetWindow";

type MemberLike = { id: string; name: string; role: string };

const card: CSSProperties = { border: "1px solid #ddd", borderRadius: 8, padding: 10, marginBottom: 8 };
const gray: CSSProperties = { fontSize: 12, color: "#777" };
const red: CSSProperties = { fontSize: 12, color: "#c0392b", marginTop: 4 };

function hpColor(hp: number, max: number) {
  const r = max > 0 ? hp / max : 0;
  return r > 0.5 ? "#2ecc71" : r > 0.25 ? "#e67e22" : "#e74c3c";
}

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
export function SheetWindowHost({ api, isGm }: { api: SheetsApi; isGm: boolean }) {
  const opened = api.openId ? api.sheets[api.openId] : undefined;
  if (!opened || !api.ruleset) return null;
  return createPortal(
    <SheetWindow api={api} sheet={opened} rs={api.ruleset} isGm={isGm} onClose={() => api.openSheet(null)} />,
    document.body
  );
}

// The Sheets tab: the list of character sheets. "Open" shows the full sheet.
export function SheetsPanel({ api, isGm, members }: { api: SheetsApi; isGm: boolean; members: MemberLike[] }) {
  const [newOwner, setNewOwner] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const setOpenId = api.openSheet; // the window itself is SheetWindowHost, so it also works when this panel is closed
  const players = members.filter((m) => m.role === "player");
  const list = Object.values(api.sheets);
  const engineName = api.engines.find((e) => e.id === api.engine)?.name ?? api.engine;
  const { name: nameId, hp: hpId } = api.bindings;

  const ownerName = (id: string | null) => (id === null ? "GM" : members.find((m) => m.id === id)?.name ?? "?");
  const run = async (key: string, p: Promise<Reply>) => {
    const r = await p;
    setNotes((n) => ({ ...n, [key]: r.error ?? "" }));
  };

  if (!api.ready) return <div style={{ color: "#777" }}>Loading...</div>;

  return (
    <div>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <b>Character sheets</b>
        <span style={gray}>{engineName}</span>
      </div>

      {isGm && (
        <div style={{ ...row, marginTop: 10 }}>
          <select value={newOwner} onChange={(e) => setNewOwner(e.target.value)}>
            <option value="">GM (NPC / monster)</option>
            {players.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
          <button onClick={() => run("new", api.create(newOwner || null))}>New sheet</button>
        </div>
      )}
      {notes.new && <div style={red}>{notes.new}</div>}

      {list.length === 0 && (
        <div style={{ ...gray, marginTop: 12 }}>
          {isGm ? "No sheets yet. Create one and choose who plays it." : "The GM has not given you a sheet yet."}
        </div>
      )}

      <div style={{ marginTop: 10 }}>
        {list.map((s) => {
          const lockedAll = s.locked.includes("*");
          const frozen = !isGm && lockedAll;
          return (
            <div key={s.id} style={card}>
              <div style={row}>
                {nameId ? (
                  <input
                    key={`${s.id}name${s.name}`} defaultValue={s.name} placeholder="Unnamed" maxLength={60}
                    disabled={frozen} style={{ flex: 1, minWidth: 100, fontWeight: 600 }}
                    onBlur={(e) => {
                      if (e.target.value !== s.name) run(s.id, api.change(s.id, { set: nameId, value: e.target.value }));
                    }}
                  />
                ) : (
                  <b style={{ flex: 1 }}>{s.name || "Unnamed"}</b>
                )}
                <button onClick={() => setOpenId(s.id)}>Open</button>
                {isGm && (
                  <button title="Put a token for this character on the open map" onClick={() => run(s.id, api.createToken(s.id))}>
                    Create token
                  </button>
                )}
                {isGm &&
                  (confirmId === s.id ? (
                    <>
                      <button
                        style={{ color: "#c0392b" }}
                        onClick={() => {
                          setConfirmId(null);
                          run(s.id, api.remove(s.id));
                        }}
                      >
                        Yes, delete
                      </button>
                      <button onClick={() => setConfirmId(null)}>No</button>
                    </>
                  ) : (
                    <button style={{ color: "#c0392b" }} title="Delete sheet" onClick={() => setConfirmId(s.id)}><TrashIcon title="Delete sheet" /></button>
                  ))}
              </div>
              <div style={{ ...gray, marginTop: 4 }}>{s.summary || "Empty sheet"}</div>

              {hpId && s.hp !== null && (
                <>
                  <div style={{ ...row, marginTop: 8 }}>
                    HP
                    <input
                      key={`${s.id}hp${s.hp}`} type="number" defaultValue={s.hp} disabled={frozen} style={{ width: 64 }}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (e.target.value !== "" && !Number.isNaN(v) && v !== s.hp) {
                          run(s.id, api.change(s.id, { set: hpId, value: v }));
                        }
                      }}
                    />
                    {s.hpMax !== null && <span>/ {s.hpMax}</span>}
                  </div>
                  {s.hpMax !== null && s.hpMax > 0 && (
                    <div style={{ height: 6, background: "#e3e3e3", borderRadius: 3, marginTop: 6, overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${Math.max(0, Math.min(100, (s.hp / s.hpMax) * 100))}%`, height: "100%",
                          background: hpColor(s.hp, s.hpMax),
                        }}
                      />
                    </div>
                  )}
                </>
              )}

              {isGm ? (
                <div style={{ ...row, marginTop: 8 }}>
                  <label style={{ fontSize: 13 }}>
                    Played by{" "}
                    <select value={s.ownerId ?? ""} onChange={(e) => run(s.id, api.assign(s.id, e.target.value || null))}>
                      <option value="">GM (NPC / monster)</option>
                      {players.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ fontSize: 13 }} title="The player can look at the sheet but not change it">
                    <input
                      type="checkbox" checked={lockedAll}
                      onChange={(e) => run(s.id, api.lock(s.id, "*", e.target.checked))}
                    />{" "}
                    Lock player edits
                  </label>
                </div>
              ) : (
                <div style={{ ...gray, marginTop: 6 }}>
                  {lockedAll ? "The GM locked this sheet." : `Played by ${ownerName(s.ownerId)}`}
                </div>
              )}
              {notes[s.id] && <div style={red}>{notes[s.id]}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
