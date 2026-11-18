import { useState } from "react";
import type { CSSProperties } from "react";
import type { FieldDef, LayoutNode, ListDef, Row, Ruleset } from "./engineTypes";
import type { RollRef, SheetView } from "./sheetTypes";
import type { SheetsApi } from "./useSheets";
import { prepareToken, upload } from "./imageUtils";

// The character sheet, drawn from the ruleset the server sent. It knows nothing about any game system:
// groups, grids, stat rows with roll buttons, lists and tabs are all it needs.

const gray: CSSProperties = { fontSize: 12, color: "#777" };
const box: CSSProperties = { border: "1px solid #ddd", borderRadius: 8, padding: 8, marginBottom: 8 };
const small: CSSProperties = { padding: "1px 7px", fontSize: 13 };
const inputBase: CSSProperties = { width: "100%", boxSizing: "border-box", minWidth: 0 };

const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const isRows = (v: unknown): v is Row[] => Array.isArray(v);

type Ctx = {
  api: SheetsApi; sheet: SheetView; rs: Ruleset; canEdit: (target: string) => boolean;
  edit: (change: Parameters<SheetsApi["change"]>[1]) => void;
  roll: (ref: RollRef) => void;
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
    return (
      <input
        key={k} type="number" defaultValue={Number(value ?? 0)} disabled={disabled} min={def.min} max={def.max}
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
function Cell({ id, ctx, values }: { id: string; ctx: Ctx; values: Record<string, unknown> }) {
  const def = ctx.rs.fields.find((f) => f.id === id);
  if (def) {
    const check = def.type === "check";
    return (
      <label style={{ display: "flex", flexDirection: check ? "row" : "column", gap: check ? 6 : 2, fontSize: 13, alignItems: check ? "center" : "stretch" }} title={def.hint}>
        <span style={{ color: "#555" }}>{def.label}</span>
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
        <span style={{ color: "#555" }}>{d.label}</span>
        <b style={{ padding: "3px 0" }}>{ctx.sheet.derived[id] ?? 0}</b>
      </div>
    );
  }
  const t = ctx.rs.lists.flatMap((l) => l.totals ?? []).find((x) => x.id === id);
  if (t) {
    return (
      <div style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ color: "#555" }}>{t.label}</span>
        <b style={{ padding: "3px 0" }}>{ctx.sheet.derived[id] ?? 0}</b>
      </div>
    );
  }
  return <div style={gray}>?{id}</div>;
}

// ---------- a list (traits, items, spells...) ----------
function ListView({ ld, ctx }: { ld: ListDef; ctx: Ctx }) {
  const [openRow, setOpenRow] = useState<string | null>(null);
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
      {rows.map((r) => {
        const isOpen = openRow === r.id;
        return (
          <div key={r.id} style={{ borderTop: "1px solid #eee", marginTop: 8, paddingTop: 8 }}>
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
              {editable && (
                <button
                  style={{ ...small, color: "#c0392b" }} aria-label="Remove"
                  onClick={() => ctx.edit({ list: ld.id, row: r.id, remove: true })}
                >
                  ✕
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
                    <span style={{ color: "#555" }}>{c.label}</span>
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
            <span key={t.id}>{t.label}: <b style={{ color: "#333" }}>{ctx.sheet.derived[t.id] ?? 0}</b></span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- layout nodes ----------
function Node({ node, ctx }: { node: LayoutNode; ctx: Ctx }) {
  const values = ctx.sheet.values;
  switch (node.kind) {
    case "group":
      return (
        <div style={box}>
          {(node.title || node.badge) && (
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>{node.title}</span>
              {node.badge && (
                <span style={{ fontSize: 13, color: "#555" }}>
                  {ctx.rs.derived.find((d) => d.id === node.badge)?.label ?? ctx.rs.fields.find((f) => f.id === node.badge)?.label}{" "}
                  <b style={{ color: "#000" }}>{ctx.sheet.derived[node.badge] ?? ctx.sheet.values[node.badge] ?? 0}</b>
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
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "nowrap", borderBottom: "1px solid #f0f0f0", paddingBottom: 3 }}>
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
      return <Portrait ctx={ctx} />;
  }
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
  return (
    <div style={{ ...box, textAlign: "center" }}>
      <div
        style={{
          width: "100%", aspectRatio: "1 / 1", borderRadius: 8, background: "#f1f1f1", overflow: "hidden",
          display: "flex", alignItems: "center", justifyContent: "center", ...gray,
        }}
      >
        {url ? <img src={url} alt="Character portrait" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : "No picture"}
      </div>
      {ctx.isGm && (
        <div style={{ marginTop: 6, display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
          <label style={{ ...small, border: "1px solid #aaa", borderRadius: 4, cursor: busy ? "wait" : "pointer" }}>
            {busy ? "Uploading..." : url ? "Change picture" : "Upload picture"}
            <input
              type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                pick(f);
              }}
            />
          </label>
          {url && (
            <button style={small} onClick={async () => setNote((await ctx.api.clearPortrait(ctx.sheet.id)).error ?? "")}>Remove</button>
          )}
        </div>
      )}
      {note && <div style={{ color: "#c0392b", fontSize: 12, marginTop: 4 }}>{note}</div>}
    </div>
  );
}

// ---------- the whole sheet ----------
export function SheetWindow(
  { api, sheet, rs, isGm, onClose }: { api: SheetsApi; sheet: SheetView; rs: Ruleset; isGm: boolean; onClose: () => void }
) {
  const [tabId, setTabId] = useState(rs.tabs[0]?.id ?? "");
  const [adv, setAdv] = useState<"adv" | "dis" | undefined>(undefined);
  const [gmOnly, setGmOnly] = useState(false);
  const [err, setErr] = useState("");
  const tab = rs.tabs.find((t) => t.id === tabId) ?? rs.tabs[0];
  const frozen = !isGm && sheet.locked.includes("*");
  const canEdit = (target: string) => isGm || (!sheet.locked.includes("*") && !sheet.locked.includes(target));

  const ctx: Ctx = {
    api, sheet, rs, canEdit, adv, isGm,
    edit: async (change) => setErr((await api.change(sheet.id, change)).error ?? ""),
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
        position: "fixed", left: 0, top: 0, bottom: 0, width: "min(720px, 100vw)", zIndex: 120, background: "#fff",
        boxShadow: "4px 0 24px rgba(0,0,0,0.25)", display: "flex", flexDirection: "column",
      }}
    >
      <div style={{ padding: "10px 12px", borderBottom: "1px solid #ddd", display: "flex", gap: 8, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 17, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {sheet.name || "Unnamed character"}
          </div>
          <div style={gray}>
            {sheet.summary || "Empty sheet"}
            {sheet.hp !== null && ` · HP ${sheet.hp}${sheet.hpMax !== null ? ` / ${sheet.hpMax}` : ""}`}
          </div>
        </div>
        {isGm && (
          <button
            title="Put a token for this character on the open map"
            onClick={async () => setErr((await api.createToken(sheet.id)).error ?? "")}
          >
            Create token
          </button>
        )}
        <button onClick={onClose} aria-label="Close sheet">Close</button>
      </div>

      <div style={{ padding: "6px 12px", borderBottom: "1px solid #eee", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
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

      <div style={{ display: "flex", gap: 4, padding: "6px 12px 0", borderBottom: "1px solid #ddd", overflowX: "auto" }}>
        {rs.tabs.map((t) => (
          <button
            key={t.id} onClick={() => setTabId(t.id)}
            style={{ border: "none", borderBottom: t.id === tab?.id ? "3px solid #2980b9" : "3px solid transparent", background: "none", padding: "6px 10px", fontWeight: t.id === tab?.id ? 700 : 400, cursor: "pointer", whiteSpace: "nowrap" }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {frozen && <div style={{ ...box, background: "#fef9e7" }}>The GM locked this sheet. You can look and roll, but not change it.</div>}
        {err && <div style={{ color: "#c0392b", fontSize: 13, marginBottom: 8 }}>{err}</div>}
        {tab?.items.map((n, i) => (
          <Node key={`${tab.id}${i}`} node={n} ctx={ctx} />
        ))}
        {rs.attribution && <div style={{ ...gray, marginTop: 8 }}>{rs.attribution}</div>}
      </div>
    </div>
  );
}
