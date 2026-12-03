import { useState } from "react";
import type { CSSProperties } from "react";
import type { FieldDef, LayoutNode, ListDef, Row, Ruleset } from "./engineTypes";
import type { RollRef, SheetView } from "./sheetTypes";
import type { SheetsApi } from "./useSheets";
import { prepareToken, upload } from "./imageUtils";
import { ImportPanel } from "./SheetImport";
import { TrashIcon } from "./TrashIcon";
import { requestClass } from "./classRequest";
import { Boxes, CastDialog, SpellSlots, castCall } from "./SpellSlots";
import { RestButtons } from "./Rest";
import { CharacterWizard } from "./CharacterWizard";
import { ProfileCardButton } from "./ProfileCard"; // batch 85

// number fields of the sheet have no up / down arrows (type the number)
const NO_SPIN_CSS = ".vtt-nospin::-webkit-inner-spin-button,.vtt-nospin::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}.vtt-nospin{-moz-appearance:textfield;appearance:textfield}";
function noSpinStyle() {
  if (typeof document === "undefined" || document.getElementById("vtt-nospin")) return;
  const s = document.createElement("style");
  s.id = "vtt-nospin";
  s.textContent = NO_SPIN_CSS;
  document.head.appendChild(s);
}

// the buttons at the top of the sheet (find token, duplicate, new tab, close): all the same height
const headBtn: CSSProperties = {
  height: 30, minWidth: 30, padding: "0 8px", boxSizing: "border-box", cursor: "pointer", flex: "none",
  display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13, lineHeight: 1,
};
const headIcon: CSSProperties = { ...headBtn, width: 30, padding: 0 };

// The character sheet, drawn from the ruleset the server sent. It knows nothing about any game system:
// groups, grids, stat rows with roll buttons, lists and tabs are all it needs.

const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const box: CSSProperties = { border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, padding: 8, marginBottom: 8 };
const small: CSSProperties = { padding: "1px 7px", fontSize: 13 };
const inputBase: CSSProperties = { width: "100%", boxSizing: "border-box", minWidth: 0 };

const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const isRows = (v: unknown): v is Row[] => Array.isArray(v);

type Ctx = {
  api: SheetsApi; sheet: SheetView; rs: Ruleset; canEdit: (target: string) => boolean;
  edit: (change: Parameters<SheetsApi["change"]>[1]) => void;
  roll: (ref: RollRef) => void;
  use: (list: string, row: string) => void;
  adv: "adv" | "dis" | undefined;
  isGm: boolean;
};

// ---------- one stored value ----------
export function FieldInput(
  { def, value, disabled, onCommit }: { def: FieldDef; value: unknown; disabled: boolean; onCommit: (v: string | number | boolean) => void }
) {
  const k = `${def.id}:${String(value)}`;
  if (def.type === "check") {
    return <input type="checkbox" checked={value === true} disabled={disabled} onChange={(e) => onCommit(e.target.checked)} />;
  }
  if (def.type === "select") {
    return (
      <select
        value={String(value ?? "")} disabled={disabled} style={inputBase}
        onChange={(e) => {
          const o = def.options.find((x) => String(x.value) === e.target.value);
          if (o) onCommit(o.value);
        }}
      >
        {def.options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
        ))}
      </select>
    );
  }
  if (def.type === "longtext") {
    return (
      <textarea
        key={k} defaultValue={String(value ?? "")} disabled={disabled} rows={4} maxLength={def.max}
        style={{ ...inputBase, resize: "vertical", font: "inherit" }}
        onBlur={(e) => {
          if (e.target.value !== String(value ?? "")) onCommit(e.target.value);
        }}
      />
    );
  }
  if (def.type === "number") {
    noSpinStyle();
    return (
      <input
        key={k} type="number" className="vtt-nospin" defaultValue={Number(value ?? 0)} disabled={disabled} min={def.min} max={def.max}
        style={inputBase}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (e.target.value !== "" && !Number.isNaN(n) && n !== value) onCommit(n);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  return (
    <input
      key={k} defaultValue={String(value ?? "")} disabled={disabled} maxLength={def.max} style={inputBase}
      placeholder={def.hint}
      onBlur={(e) => {
        if (e.target.value !== String(value ?? "")) onCommit(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

function RollButton({ label, onClick, title }: { label: string; onClick: () => void; title?: string }) {
  return <button style={small} title={title} onClick={onClick}>{label}</button>;
}

const gridStyle = (cols: number, compact = false): CSSProperties => ({
  display: "grid", gap: compact ? 6 : 8,
  gridTemplateColumns: `repeat(auto-fit, minmax(max(${compact ? 72 : 110}px, calc(100% / ${cols} - 8px)), 1fr))`,
});

// ---------- a labelled field or calculated number ----------
// D&D 5e class levels (level, level2, level3): with a class chosen, the level is changed with "Level up"
// (the Library adds that level's features); without one, "Select class" opens the Library's class list.
const LEVEL_ID = /^level([23])?$/;
const smallBtn: CSSProperties = { height: 28, padding: "0 8px", fontSize: 12, whiteSpace: "nowrap", cursor: "pointer", flex: "none" };
function ClassLevelCell({ id, ctx, values }: { id: string; ctx: Ctx; values: Record<string, unknown> }) {
  const def = ctx.rs.fields.find((f) => f.id === id)!;
  const slot = (id === "level" ? 1 : Number(id.slice(5))) as 1 | 2 | 3;
  const sfx = slot === 1 ? "" : String(slot);
  const cls = String(values[`className${sfx}`] ?? "").trim();
  const sub = String(values[`subclass${sfx}`] ?? "").trim();
  const level = Math.round(Number(values[id] ?? 0)) || 0;
  const can = ctx.canEdit(id);
  const standalone = typeof window !== "undefined" && /[?&]sheet=/.test(window.location.search); // own browser tab: no Library
  // the same class in two slots is not allowed (the Library refuses it); point it out if the sheet already has it
  const dupOf = cls ? ([1, 2, 3] as const).find((s) => s < slot && String(values[s === 1 ? "className" : `className${s}`] ?? "").trim().toLowerCase() === cls.toLowerCase()) : undefined;
  const open = (lv?: number) =>
    requestClass({ sheetId: ctx.sheet.id, slot, ...(cls ? { className: cls } : {}), ...(sub ? { subclass: sub } : {}), ...(lv ? { level: lv } : {}) });
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13 }} title={def.hint}>
      <span style={{ color: "var(--vtt-subtext, #555)" }}>{def.label}</span>
      <span style={{ display: "flex", gap: 4, alignItems: "center", minWidth: 0 }}>
        {cls ? (
          <input
            readOnly value={level} aria-label={def.label} title="Use Level up (the new level's features are added from the Library)"
            style={{ ...inputBase, flex: 1, minWidth: 0, background: "transparent" }}
          />
        ) : (
          <span style={{ flex: 1, minWidth: 0 }}>
            <FieldInput def={def} value={values[id]} disabled={!can} onCommit={(v) => ctx.edit({ set: id, value: v })} />
          </span>
        )}
        {!standalone && can && (cls ? (
          <button
            type="button" style={smallBtn} disabled={level >= 20}
            title={level >= 20 ? "Already level 20" : `Level up to ${level + 1}: opens the Library with the new features`}
            onClick={(e: { preventDefault: () => void }) => { e.preventDefault(); open(Math.min(20, level + 1)); }}
          >
            Level up
          </button>
        ) : (
          <button
            type="button" style={smallBtn} title="Choose a class in the Library (Classes)"
            onClick={(e: { preventDefault: () => void }) => { e.preventDefault(); open(); }}
          >
            Select class
          </button>
        ))}
      </span>
      {dupOf && (
        <span role="alert" style={{ color: "#c0392b", fontSize: 12 }}>
          Same class as Class {dupOf}: a class can be in one slot only. Clear this class and level up Class {dupOf}.
        </span>
      )}
    </label>
  );
}

function Cell({ id, ctx, values }: { id: string; ctx: Ctx; values: Record<string, unknown> }) {
  const def = ctx.rs.fields.find((f) => f.id === id);
  if (def && LEVEL_ID.test(id) && def.type === "number" && ctx.rs.fields.some((f) => f.id === "className")) {
    return <ClassLevelCell id={id} ctx={ctx} values={values} />;
  }
  if (def) {
    const check = def.type === "check";
    return (
      <label style={{ display: "flex", flexDirection: check ? "row" : "column", gap: check ? 6 : 2, fontSize: 13, alignItems: check ? "center" : "stretch" }} title={def.hint}>
        <span style={{ color: "var(--vtt-subtext, #555)" }}>{def.label}</span>
        <FieldInput
          def={def} value={values[id]} disabled={!ctx.canEdit(id)}
          onCommit={(v) => ctx.edit({ set: id, value: v })}
        />
      </label>
    );
  }
  const d = ctx.rs.derived.find((x) => x.id === id);
  if (d) {
    return (
      <div style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ color: "var(--vtt-subtext, #555)" }}>{d.label}</span>
        <b style={{ padding: "3px 0" }}>{ctx.sheet.derived[id] ?? 0}</b>
      </div>
    );
  }
  const t = ctx.rs.lists.flatMap((l) => l.totals ?? []).find((x) => x.id === id);
  if (t) {
    return (
      <div style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ color: "var(--vtt-subtext, #555)" }}>{t.label}</span>
        <b style={{ padding: "3px 0" }}>{ctx.sheet.derived[id] ?? 0}</b>
      </div>
    );
  }
  return <div style={gray}>?{id}</div>;
}

// ---------- a list (traits, items, spells...) ----------
function ListView({ ld, ctx }: { ld: ListDef; ctx: Ctx }) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [casting, setCasting] = useState<Row | null>(null); // the spell whose "Cast" pop-up is open
  const canCast = ld.id === "spells" && ctx.rs.fields.some((f) => f.id === "slots1_max");
  const hasUses = ["uses", "used"].every((c) => ld.columns.some((x) => x.id === c));
  const rows = isRows(ctx.sheet.values[ld.id]) ? (ctx.sheet.values[ld.id] as Row[]) : [];
  const editable = ctx.canEdit(ld.id);
  const title = ld.titleField ?? ld.columns[0]?.id ?? "name";
  const totals = ld.totals ?? [];
  return (
    <div style={box}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <b>{ld.label} <span style={gray}>({rows.length}/{ld.max})</span></b>
        {editable && (
          <button style={small} disabled={rows.length >= ld.max} onClick={() => ctx.edit({ list: ld.id, add: {} })}>
            + Add
          </button>
        )}
      </div>
      {rows.length === 0 && <div style={{ ...gray, marginTop: 6 }}>Nothing here yet.</div>}
      {casting && <CastDialog sheet={ctx.sheet} spell={casting} isGm={ctx.isGm} onClose={() => setCasting(null)} />}
      {rows.map((r) => {
        const isOpen = openRow === r.id;
        return (
          <div key={r.id} style={{ borderTop: "1px solid var(--vtt-border, #eee)", marginTop: 8, paddingTop: 8 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button style={small} onClick={() => setOpenRow(isOpen ? null : r.id)} aria-label={isOpen ? "Close" : "Open"}>
                {isOpen ? "▾" : "▸"}
              </button>
              <span style={{ flex: 1, minWidth: 80, fontWeight: 600, overflowWrap: "anywhere" }}>
                {String(r[title] ?? "") || <span style={gray}>Unnamed</span>}
              </span>
              {(ld.rolls ?? []).map((rd) =>
                String(r[rd.field] ?? "").trim() ? (
                  <RollButton
                    key={rd.id} label={rd.label} title={String(r[rd.field])}
                    onClick={() => ctx.roll({ list: ld.id, row: r.id, roll: rd.id })}
                  />
                ) : null
              )}
              {canCast && editable && (
                <button
                  style={{ ...small, fontWeight: 600 }}
                  title={Number(r.level) >= 1 ? "Cast it: choose the spell slot to spend (the chat is told)" : "Cast this cantrip (no spell slot; the chat is told)"}
                  onClick={async () => {
                    if (Number(r.level) >= 1) return setCasting(r);
                    const res = await castCall({ id: ctx.sheet.id, row: r.id, slot: 0 }); // a cantrip: straight away
                    if (res.error) window.alert(res.error);
                  }}
                >
                  Cast
                </button>
              )}
              {/* a feature with uses: one box per use (ticked = used); back on a short / long rest */}
              {hasUses && Number(r.uses) > 0 && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title={r.recharge === "short" ? "Back on a short or long rest" : r.recharge === "long" ? "Back on a long rest" : "Uses"}>
                  <Boxes
                    max={Math.min(20, Number(r.uses))} used={Math.min(Number(r.uses), Number(r.used) || 0)} label={String(r[title] ?? "")}
                    disabled={!editable} onSet={(u) => ctx.edit({ list: ld.id, row: r.id, set: "used", value: u })}
                  />
                  {r.recharge === "short" || r.recharge === "long" ? <span style={gray}>{r.recharge === "short" ? "SR" : "LR"}</span> : null}
                </span>
              )}
              {editable && ld.consumable && r[ld.consumable.flag] === true && Number(r[ld.consumable.qty]) > 0 && (
                <button
                  style={small} title="Use one (takes 1 from Qty and tells the chat)"
                  onClick={() => ctx.use(ld.id, r.id)}
                >
                  {ld.consumable.label ?? "Use"}
                </button>
              )}
              {editable && (
                <button
                  style={{ ...small, color: "#c0392b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                  aria-label="Remove" title="Remove from the sheet"
                  onClick={() => ctx.edit({ list: ld.id, row: r.id, remove: true })}
                >
                  <TrashIcon title="Remove" size={15} />
                </button>
              )}
            </div>
            {isOpen && (
              <div style={{ ...gridStyle(2), marginTop: 8 }}>
                {ld.columns.map((c) => (
                  <label
                    key={c.id} title={c.hint}
                    style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2, gridColumn: c.type === "longtext" ? "1 / -1" : undefined }}
                  >
                    <span style={{ color: "var(--vtt-subtext, #555)" }}>{c.label}</span>
                    <FieldInput
                      def={c} value={r[c.id]} disabled={!editable}
                      onCommit={(v) => ctx.edit({ list: ld.id, row: r.id, set: c.id, value: v })}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {totals.length > 0 && (
        <div style={{ ...gray, marginTop: 10, display: "flex", gap: 14, flexWrap: "wrap" }}>
          {totals.map((t) => (
            <span key={t.id}>{t.label}: <b style={{ color: "var(--vtt-text, #333)" }}>{ctx.sheet.derived[t.id] ?? 0}</b></span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- layout nodes ----------
function Node({ node, ctx }: { node: LayoutNode; ctx: Ctx }) {
  const values = ctx.sheet.values;
  // showIf: this part is only drawn while that field (a check box, a number) is on / not 0
  const cond = node.kind === "group" || node.kind === "grid" ? node.showIf : undefined;
  if (cond && !(ctx.sheet.derived[cond] ?? values[cond])) return null;
  switch (node.kind) {
    case "group":
      // D&D 5e spell slots: tick boxes per slot, and Pact Magic apart (SpellSlots.tsx)
      if (node.title?.startsWith("Spell slots") && ctx.rs.fields.some((f) => f.id === "slots1_max")) {
        return (
          <div style={box}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Spell slots</div>
            <SpellSlots rs={ctx.rs} sheet={ctx.sheet} canEdit={ctx.canEdit} edit={(c) => ctx.edit(c)} />
          </div>
        );
      }
      return (
        <div style={box}>
          {(node.title || node.badge) && (
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>{node.title}</span>
              {node.badge && (
                <span style={{ fontSize: 13, color: "var(--vtt-subtext, #555)" }}>
                  {ctx.rs.derived.find((d) => d.id === node.badge)?.label ?? ctx.rs.fields.find((f) => f.id === node.badge)?.label}{" "}
                  <b style={{ color: "var(--vtt-text, #000)" }}>{ctx.sheet.derived[node.badge] ?? ctx.sheet.values[node.badge] ?? 0}</b>
                </span>
              )}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {node.items.map((n, i) => (
              <Node key={i} node={n} ctx={ctx} />
            ))}
          </div>
        </div>
      );
    case "columns":
      return (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {node.items.map((n, i) => {
            const w = node.widths?.[i] ?? 1;
            // each part grows in proportion to its width and drops under the others when there is no room
            return (
              <div key={i} style={{ flex: `${w} 1 ${w * 100}px`, minWidth: 0 }}>
                <Node node={n} ctx={ctx} />
              </div>
            );
          })}
        </div>
      );
    case "stack":
      return (
        <div>
          {node.items.map((n, i) => (
            <Node key={i} node={n} ctx={ctx} />
          ))}
        </div>
      );
    case "grid":
      return (
        <div style={gridStyle(node.columns ?? 2, node.compact)}>
          {node.fields.map((f) => (
            <Cell key={f} id={f} ctx={ctx} values={values} />
          ))}
        </div>
      );
    case "statrow": {
      const v = node.value !== undefined ? ctx.sheet.derived[node.value] ?? 0 : undefined;
      return (
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "nowrap", borderBottom: "1px solid var(--vtt-border, #f0f0f0)", paddingBottom: 3 }}>
          <span style={{ flex: "1 1 60px", minWidth: 0, fontSize: 13, overflowWrap: "anywhere" }}>{node.label}</span>
          {(node.inputs ?? []).map((id) => {
            const def = ctx.rs.fields.find((f) => f.id === id);
            if (!def) return null;
            return (
              <span key={id} style={{ width: def.type === "check" ? "auto" : 52 }} title={def.label}>
                <FieldInput def={def} value={values[id]} disabled={!ctx.canEdit(id)} onCommit={(x) => ctx.edit({ set: id, value: x })} />
              </span>
            );
          })}
          {v !== undefined && (
            <b style={{ minWidth: 30, textAlign: "right", fontSize: 15 }}>{node.signed ? sign(v) : v}</b>
          )}
          {node.roll ? <RollButton label="Roll" onClick={() => ctx.roll({ roll: node.roll as string })} /> : <span style={{ width: 40 }} />}
        </div>
      );
    }
    case "list": {
      const ld = ctx.rs.lists.find((l) => l.id === node.id);
      return ld ? <ListView ld={ld} ctx={ctx} /> : null;
    }
    case "portrait":
      // D&D 5e: Short rest / Long rest under the picture (Rest.tsx)
      return (
        <div>
          <Portrait ctx={ctx} />
          {ctx.rs.fields.some((f) => f.id === "hitDiceUsed") && ctx.canEdit("hp") && <RestButtons sheet={ctx.sheet} />}
        </div>
      );
    case "import":
      return (
        <>
          {/* D&D 5e: the step-by-step character maker (CharacterWizard.tsx) */}
          {ctx.rs.fields.some((f) => f.id === "className") && ctx.canEdit("*") && <WizardBox ctx={ctx} />}
          <ImportPanel formats={node.formats} sheet={ctx.sheet} api={ctx.api} canEdit={ctx.canEdit("*")} isGm={ctx.isGm} />
        </>
      );
  }
}

function WizardBox({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ ...box, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontWeight: 600 }}>Create a character step by step</div>
        <div style={gray}>Name, ability scores, race, background, class and starting equipment (or gold), then all of it goes on this sheet.</div>
      </div>
      <button style={{ fontWeight: 700, padding: "6px 12px" }} onClick={() => setOpen(true)}>✨ Start</button>
      {open && <CharacterWizard api={ctx.api} sheet={ctx.sheet} onClose={() => setOpen(false)} />}
    </div>
  );
}

// ---------- the picture of the character (the GM uploads it; everybody who sees the sheet sees it) ----------
function Portrait({ ctx }: { ctx: Ctx }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const id = ctx.rs.bindings.portrait;
  const url = id && typeof ctx.sheet.values[id] === "string" ? (ctx.sheet.values[id] as string) : "";
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setNote("");
    try {
      const err = await upload("sheet", await prepareToken(file), { sheetId: ctx.sheet.id });
      if (err) setNote(err);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Upload failed");
    }
    setBusy(false);
  };
  // GM: ♻ (bottom left) uploads a new picture, the red trash (top right) removes it
  const over: CSSProperties = {
    position: "absolute", width: 22, height: 22, padding: 0, borderRadius: "50%", border: "1px solid #bbb", background: "#fffd",
    display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 4px #0005", cursor: busy ? "wait" : "pointer",
  };
  return (
    <div style={{ ...box, textAlign: "center" }}>
      <div
        style={{
          position: "relative", width: "100%", aspectRatio: "1 / 1", borderRadius: 8, background: "#f1f1f1", overflow: "hidden",
          display: "flex", alignItems: "center", justifyContent: "center", ...gray,
        }}
      >
        <style>{`.vtt-pic-btn{opacity:.55;transition:opacity .15s}.vtt-pic-btn:hover,.vtt-pic-btn:focus-visible{opacity:1}`}</style>
        {url ? <img src={url} alt="Character portrait" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : busy ? "Uploading..." : "No picture"}
        {ctx.isGm && (
          <label className="vtt-pic-btn" style={{ ...over, left: 2, bottom: 2 }} title={busy ? "Uploading..." : url ? "Change picture" : "Upload picture"} aria-label={url ? "Change picture" : "Upload picture"}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2c7a4b" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
              <path d="M4 3v5h5" />
              <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
              <path d="M20 21v-5h-5" />
            </svg>
            <input
              type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                pick(f);
              }}
            />
          </label>
        )}
        {ctx.isGm && url && (
          <button
            className="vtt-pic-btn" style={{ ...over, right: 2, top: 2, color: "#c0392b" }} title="Remove picture" aria-label="Remove picture" disabled={busy}
            onClick={async () => setNote((await ctx.api.clearPortrait(ctx.sheet.id)).error ?? "")}
          >
            <TrashIcon title="Remove picture" size={12} />
          </button>
        )}
      </div>
      {note && <div style={{ color: "#c0392b", fontSize: 12, marginTop: 4 }}>{note}</div>}
    </div>
  );
}

// ---------- the whole sheet ----------
export function SheetWindow(
  { api, sheet, rs, isGm, onClose, tokenId, onFind, standalone, members }:
    { api: SheetsApi; sheet: SheetView; rs: Ruleset; isGm: boolean; onClose: () => void; tokenId?: string; onFind?: (tokenId: string) => void; standalone?: boolean; members?: { id: string; name: string; role: string }[] }
) {
  const [tabId, setTabId] = useState(rs.tabs[0]?.id ?? "");
  const [adv, setAdv] = useState<"adv" | "dis" | undefined>(undefined);
  const [gmOnly, setGmOnly] = useState(false);
  const [err, setErr] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const tab = rs.tabs.find((t) => t.id === tabId) ?? rs.tabs[0];
  const frozen = !isGm && sheet.locked.includes("*");
  // GM only: who plays it, lock, delete. In the Setup tab when the game has one (else above the tabs).
  const hasSetup = rs.tabs.some((t) => t.id === "setup");
  const gmBar = !isGm ? null : (
        <div style={hasSetup ? { ...box, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" } : { padding: "6px 12px", borderBottom: "1px solid var(--vtt-border, #eee)", display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          {hasSetup && <b style={{ flexBasis: "100%", fontSize: 15 }}>Sheet (GM only)</b>}
          {members && (
            <label style={{ fontSize: 13 }}>
              Played by{" "}
              <select
                value={sheet.ownerId ?? ""}
                onChange={async (e) => setErr((await api.assign(sheet.id, e.target.value || null)).error ?? "")}
              >
                <option value="">GM (NPC / monster)</option>
                {members.filter((m) => m.role === "player").map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </label>
          )}
          <label style={{ fontSize: 13 }} title="The player can look at the sheet but not change it">
            <input
              type="checkbox" checked={sheet.locked.includes("*")}
              onChange={async (e) => setErr((await api.lock(sheet.id, "*", e.target.checked)).error ?? "")}
            />{" "}
            Lock player edits
          </label>
          <span style={{ marginLeft: "auto" }}>
            {confirmDelete ? (
              <>
                <span style={{ fontSize: 13 }}>Delete this sheet? </span>
                <button style={{ ...small, color: "#c0392b" }} onClick={async () => setErr((await api.remove(sheet.id)).error ?? "")}>Yes, delete</button>{" "}
                <button style={small} onClick={() => setConfirmDelete(false)}>No</button>
              </>
            ) : (
              <button style={{ color: "#c0392b" }} title="Delete sheet" aria-label="Delete sheet" onClick={() => setConfirmDelete(true)}>
                <TrashIcon title="Delete sheet" />
              </button>
            )}
          </span>
        </div>
  );
  const canEdit = (target: string) => isGm || (!sheet.locked.includes("*") && !sheet.locked.includes(target));

  const ctx: Ctx = {
    api, sheet, rs, canEdit, adv, isGm,
    edit: async (change) => setErr((await api.change(sheet.id, change)).error ?? ""),
    use: async (list, row) => setErr((await api.use(sheet.id, list, row)).error ?? ""),
    roll: async (ref) => {
      const mode = adv;
      setAdv(undefined); // advantage / disadvantage is for one roll only
      setErr((await api.roll(sheet.id, ref, mode, gmOnly)).error ?? "");
    },
  };

  return (
    <div
      role="dialog" aria-label="Character sheet"
      style={{
        position: "fixed", left: 0, top: 0, bottom: 0, zIndex: 120, background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", display: "flex", flexDirection: "column",
        // standalone: the sheet has a browser tab of its own, so it fills the page
        ...(standalone ? { width: "100vw" } : { width: "min(720px, 100vw)", boxShadow: "4px 0 24px rgba(0,0,0,0.25)" }),
      }}
    >
      <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--vtt-border, #ddd)", display: "flex", gap: 8, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 17, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {sheet.name || "Unnamed character"}
          </div>
          <div style={gray}>
            {sheet.summary || "Empty sheet"}
            {sheet.hp !== null && ` · HP ${sheet.hp}${sheet.hpMax !== null ? ` / ${sheet.hpMax}` : ""}`}
          </div>
        </div>
        {tokenId && onFind ? (
          <button
            title="Show the token of this character on the map" aria-label="Find token" onClick={() => onFind(tokenId)}
            style={headIcon}
          >
            <img src="/assets/findtoken.webp" alt="" width={20} height={20} draggable={false} style={{ mixBlendMode: "multiply", pointerEvents: "none" }} />
          </button>
        ) : (
          isGm && (
            <button
              title="Put a token for this character on the open map" style={headBtn}
              onClick={async () => setErr((await api.createToken(sheet.id)).error ?? "")}
            >
              Create token
            </button>
          )
        )}
        <ProfileCardButton sheetId={sheet.id} name={sheet.name} style={headIcon} standalone={standalone} isGm={isGm} />
        {isGm && (
          <button
            title="Duplicate this sheet (a copy named ... (copy), not on the map yet)" aria-label="Duplicate sheet"
            style={{ ...headIcon, fontSize: 15 }}
            onClick={async () => {
              const r = await api.duplicate(sheet.id);
              if (r.error) setErr(r.error);
              else if (r.id && !standalone) api.openSheet(r.id); // show the copy
            }}
          >
            ⧉
          </button>
        )}
        {!standalone && (
          <button
            title="Open this sheet in its own browser tab (edit and roll from there)" aria-label="Open in new tab" style={headBtn}
            onClick={() => {
              window.open(`/?sheet=${encodeURIComponent(sheet.id)}`, "_blank");
              onClose();
            }}
          >
            New tab
          </button>
        )}
        {!standalone && (
          <button onClick={onClose} aria-label="Close sheet" title="Close" style={{ ...headIcon, fontSize: 16 }}>✕</button>
        )}
      </div>

      {gmBar && !hasSetup && gmBar}

      <div style={{ padding: "6px 12px", borderBottom: "1px solid var(--vtt-border, #eee)", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <>
            <button
              style={{ ...small, fontWeight: adv === "adv" ? 700 : 400, background: adv === "adv" ? "#d5f5e3" : undefined }}
              onClick={() => setAdv(adv === "adv" ? undefined : "adv")} aria-pressed={adv === "adv"}
              title="The next d20 roll uses advantage"
            >
              Advantage
            </button>
            <button
              style={{ ...small, fontWeight: adv === "dis" ? 700 : 400, background: adv === "dis" ? "#fadbd8" : undefined }}
              onClick={() => setAdv(adv === "dis" ? undefined : "dis")} aria-pressed={adv === "dis"}
              title="The next d20 roll uses disadvantage"
            >
              Disadvantage
            </button>
        </>
        <label style={{ fontSize: 13, marginLeft: "auto" }} title="Only you and the GM see the roll">
          <input type="checkbox" checked={gmOnly} onChange={(e) => setGmOnly(e.target.checked)} /> Roll to GM only
        </label>
      </div>

      <div style={{ display: "flex", gap: 4, padding: "6px 12px 0", borderBottom: "1px solid var(--vtt-border, #ddd)", overflowX: "auto" }}>
        {rs.tabs.map((t) => (
          <button
            key={t.id} onClick={() => setTabId(t.id)}
            style={{ border: "none", borderBottom: t.id === tab?.id ? "3px solid #2980b9" : "3px solid transparent", background: "none", color: "inherit", padding: "6px 10px", fontWeight: t.id === tab?.id ? 700 : 400, cursor: "pointer", whiteSpace: "nowrap" }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {frozen && <div style={{ ...box, background: "#fef9e7", color: "#5a4500" }}>The GM locked this sheet. You can look and roll, but not change it.</div>}
        {err && <div style={{ color: "#c0392b", fontSize: 13, marginBottom: 8 }}>{err}</div>}
        {hasSetup && tab?.id === "setup" && gmBar}
        {tab?.items.map((n, i) => (
          <Node key={`${tab.id}${i}`} node={n} ctx={ctx} />
        ))}
        {rs.attribution && <div style={{ ...gray, marginTop: 8 }}>{rs.attribution}</div>}
      </div>
    </div>
  );
}
