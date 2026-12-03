import { useState } from "react";
import { TrashIcon } from "./TrashIcon";
import type { CSSProperties } from "react";
import type { ListDef } from "./engineTypes";
import type { ContentEntry } from "./sheetTypes";
import type { SheetsApi } from "./useSheets";
import { FieldInput } from "./SheetWindow";
import { ReferenceBrowser } from "./ReferenceBrowser";

// Library Contents: traits, class features, items, spells... The GM types them once (the form is the same as
// the row form on the character sheet); everybody can search them and add them to a character sheet.
// Batch 83: "Notes" (handouts, quest details: a title and a text, read here, not added to sheets), and an eye button
// on every entry: the GM shows it to the players or hides it from them (players never receive hidden entries).

const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const red: CSSProperties = { fontSize: 12, color: "#c0392b", marginTop: 4 };
const tag: CSSProperties = {
  fontSize: 11, background: "#eef2f7", border: "1px solid #cfd8e3", borderRadius: 10, padding: "0 7px", whiteSpace: "nowrap",
};
type Values = Record<string, string | number | boolean>;
type Draft = { id: string | null; list: string; values: Values; hidden: boolean };

// Same as the server (contents.ts NOTE_DEF)
const NOTES = "notes";
const NOTE_DEF: ListDef = {
  id: NOTES, label: "Notes", max: 0, titleField: "name",
  columns: [
    { id: "name", label: "Title", type: "text", max: 80 },
    { id: "text", label: "Text", type: "longtext", max: 12000 },
  ],
};

// The eye: open = the players see it, crossed = hidden from them
function Eye({ open }: { open: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden style={{ display: "block" }}>
      <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3.2" fill={open ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" />
      {!open && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  );
}
const eyeBtn = (shown: boolean): CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", cursor: "pointer",
  color: shown ? "#1e7d3c" : "#8a8a8a", fontSize: 12, fontWeight: 600,
});

const blank = (ld: ListDef): Values => {
  const v: Values = {};
  for (const c of ld.columns) {
    v[c.id] = c.type === "check" ? (c.default ?? false) : c.type === "number" ? (c.default ?? 0) : c.type === "select" ? (c.default ?? c.options[0]?.value ?? "") : (c.default ?? "");
  }
  return v;
};

// Everything a person might search for in an entry: name, type tag and all its text
const haystack = (e: ContentEntry, typeLabel: string) =>
  [e.name, typeLabel, ...Object.values(e.values).filter((v) => typeof v === "string")].join(" ").toLowerCase();

export function LibraryContents({ api, isGm, collapsible }: { api: SheetsApi; isGm: boolean; collapsible?: boolean }) {
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const rs = api.ruleset;
  // the game system's types, then Notes (always there, whatever the system)
  const types = [...(rs?.library ?? []), { list: NOTES, label: "Notes" }];
  const typeLabel = (list: string) => types.find((t) => t.list === list)?.label ?? list;
  const listDef = (list: string): ListDef | undefined => (list === NOTES ? NOTE_DEF : rs?.lists.find((l) => l.id === list));
  const newDraft = (want: string): Draft => {
    const list = listDef(want) ? want : NOTES;
    return { id: null, list, values: blank(listDef(list) as ListDef), hidden: list === NOTES };
  };

  const sheets = Object.values(api.sheets);
  const target = api.sheets[pick] ? pick : sheets[0]?.id ?? "";
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = api.content.filter(
    (e) => (!typeFilter || e.list === typeFilter) && words.every((w) => haystack(e, typeLabel(e.list)).includes(w))
  );

  const report = (r: { error?: string }, ok = "") => {
    setErr(r.error ?? "");
    setNote(r.error ? "" : ok);
  };
  const save = async () => {
    if (!draft) return;
    const r = draft.id ? await api.contentUpdate(draft.id, draft.values) : await api.contentAdd(draft.list, draft.values, draft.hidden);
    report(r, draft.id ? "Saved" : "Added to the library");
    if (!r.error) setDraft(null);
  };

  const body = (
    <div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
        <input
          type="search" placeholder="Search the library" value={q} onChange={(e) => setQ(e.target.value)}
          style={{ flex: 1, minWidth: 120 }} aria-label="Search the library"
        />
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t.list} value={t.list}>{t.label}</option>
          ))}
        </select>
      </div>
      {sheets.length > 1 && (
        <div style={{ ...gray, marginTop: 6 }}>
          Add to{" "}
          <select value={target} onChange={(e) => setPick(e.target.value)}>
            {sheets.map((s) => (
              <option key={s.id} value={s.id}>{s.name || "Unnamed"}</option>
            ))}
          </select>
        </div>
      )}
      {isGm && !draft && (
        <div style={{ marginTop: 8 }}>
          <button onClick={() => { setErr(""); setNote(""); setDraft(newDraft(typeFilter || types[0].list)); }}>
            + Add content
          </button>
        </div>
      )}
      {note && <div style={{ ...gray, color: "#1a5fb4", marginTop: 4 }}>{note}</div>}
      {err && <div style={red}>{err}</div>}

      {draft && (() => {
        const ld = listDef(draft.list);
        if (!ld) return null;
        return (
          <div style={{ border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, padding: 10, marginTop: 8 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <b>{draft.id ? "Edit" : "New"}</b>
              {draft.id ? (
                <span style={tag}>{typeLabel(draft.list)}</span>
              ) : (
                <select
                  value={draft.list} aria-label="Content type"
                  onChange={(e) => setDraft(newDraft(e.target.value))}
                >
                  {types.map((t) => (
                    <option key={t.list} value={t.list}>{t.label}</option>
                  ))}
                </select>
              )}
            </div>
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginTop: 8 }}>
              {ld.columns.map((c) => draft.list === NOTES && c.id === "text" ? (
                <label key="notetext" style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2, gridColumn: "1 / -1" }}>
                  <span style={{ color: "var(--vtt-subtext, #555)" }}>Text (what the players read: a letter, a handout, the quest details...)</span>
                  <textarea
                    value={String(draft.values.text ?? "")} rows={10} maxLength={12000}
                    style={{ resize: "vertical", font: "inherit", padding: 6, borderRadius: 6, border: "1px solid var(--vtt-border, #ccc)", background: "var(--vtt-bg, #fff)", color: "inherit" }}
                    onChange={(e: { target: HTMLTextAreaElement }) => { const v = e.target.value; setDraft((d) => (d ? { ...d, values: { ...d.values, text: v } } : d)); }}
                  />
                </label>
              ) : (
                <label
                  key={`${draft.list}${c.id}`} title={c.hint}
                  style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2, gridColumn: c.type === "longtext" || c.id === (ld.titleField ?? "name") ? "1 / -1" : undefined }}
                >
                  <span style={{ color: "var(--vtt-subtext, #555)" }}>{c.label}</span>
                  <FieldInput
                    def={c} value={draft.values[c.id]} disabled={false}
                    onCommit={(v) => setDraft((d) => (d ? { ...d, values: { ...d.values, [c.id]: v } } : d))}
                  />
                </label>
              ))}
            </div>
            {!draft.id && (
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, marginTop: 8 }}>
                <input type="checkbox" checked={!draft.hidden} onChange={(e) => setDraft((d) => (d ? { ...d, hidden: !e.target.checked } : d))} />
                Visible to players
              </label>
            )}
            <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
              <button onClick={save}>{draft.id ? "Save" : "Add to library"}</button>
              <button onClick={() => { setDraft(null); setErr(""); }}>Cancel</button>
            </div>
          </div>
        );
      })()}

      {api.content.length === 0 && (
        <div style={{ ...gray, marginTop: 10 }}>
          {isGm ? "The library is empty. Add traits, class features, items, spells and notes for your table." : "The GM has not added anything to the library yet."}
        </div>
      )}
      {api.content.length > 0 && shown.length === 0 && <div style={{ ...gray, marginTop: 10 }}>Nothing matches your search.</div>}

      {shown.map((e) => {
        const ld = listDef(e.list);
        const isOpen = openId === e.id;
        const note = e.list === NOTES;
        return (
          <div key={e.id} style={{ borderTop: "1px solid var(--vtt-border, #eee)", marginTop: 8, paddingTop: 8, opacity: e.hidden ? 0.72 : 1 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button style={{ padding: "2px 8px" }} onClick={() => setOpenId(isOpen ? null : e.id)} aria-label={isOpen ? "Close" : "Open"}>
                {isOpen ? "▾" : "▸"}
              </button>
              <span style={{ flex: 1, minWidth: 80, fontWeight: 600, overflowWrap: "anywhere" }}>{e.name}</span>
              {e.hidden && <span style={{ ...tag, background: "#eee", borderColor: "#ccc", color: "#666" }}>Hidden</span>}
              <span style={note ? { ...tag, background: "#fdf3d8", borderColor: "#e6cf8f" } : tag}>{typeLabel(e.list)}</span>
            </div>
            {isOpen && note && (
              <div style={{ margin: "6px 0 0 4px", fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "#fffaf0", color: "#3b2f1e", border: "1px solid #e6d9b8", borderRadius: 6, padding: "8px 10px", maxHeight: 320, overflowY: "auto" }}>
                {String(e.values.text ?? "") || <span style={{ color: "#888" }}>(no text)</span>}
              </div>
            )}
            {isOpen && ld && !note && (
              <div style={{ margin: "6px 0 0 4px", fontSize: 13 }}>
                {ld.columns
                  .filter((c) => c.id !== (ld.titleField ?? "name") && e.values[c.id] !== "" && e.values[c.id] !== false && e.values[c.id] !== undefined)
                  .map((c) => (
                    <div key={c.id} style={{ marginTop: 2, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      <span style={{ color: "var(--vtt-subtext, #777)" }}>{c.label}: </span>
                      {c.type === "check" ? "Yes" : c.type === "select" ? c.options.find((o) => o.value === e.values[c.id])?.label ?? String(e.values[c.id]) : String(e.values[c.id])}
                    </div>
                  ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
              {isGm && (
                <button
                  style={eyeBtn(!e.hidden)} aria-pressed={!e.hidden}
                  title={e.hidden ? "Hidden from players: click to show it to them" : "Players can see it: click to hide it from them"}
                  onClick={async () => report(await api.contentHidden(e.id, !e.hidden), e.hidden ? `Players can now see ${e.name}` : `${e.name} is hidden from players`)}
                >
                  <Eye open={!e.hidden} /> {e.hidden ? "Hidden" : "Visible"}
                </button>
              )}
              {!note && <button
                disabled={!target} title={target ? "" : "You have no character sheet yet"}
                onClick={async () => report(await api.contentToSheet(e.id, target), `Added ${e.name} to ${api.sheets[target]?.name || "the sheet"}`)}
              >
                Add to sheet
              </button>}
              {isGm && (
                <>
                  <button onClick={() => { setErr(""); setNote(""); setDraft({ id: e.id, list: e.list, values: { ...e.values }, hidden: !!e.hidden }); }}>Edit</button>
                  {confirmId === e.id ? (
                    <>
                      <button style={{ color: "#c0392b" }} onClick={async () => { setConfirmId(null); report(await api.contentDelete(e.id), "Deleted"); }}>
                        Yes, delete
                      </button>
                      <button onClick={() => setConfirmId(null)}>No</button>
                    </>
                  ) : (
                    <button style={{ color: "#c0392b" }} title="Delete" onClick={() => setConfirmId(e.id)}><TrashIcon /></button>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  // D&D 5e: classes, races and backgrounds from the self-hosted 5e.tools data
  const reference = api.engine === "dnd5e" ? <ReferenceBrowser api={api} /> : null;
  if (collapsible) {
    return (
      <>
        <details style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>Library contents ({api.content.length})</summary>
          {body}
        </details>
        {reference}
      </>
    );
  }
  return (
    <div>
      <div style={{ fontWeight: 600 }}>Library contents ({api.content.length})</div>
      {body}
      {reference}
    </div>
  );
}
