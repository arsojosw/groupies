import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { SheetsApi } from "./useSheets";
import { isSrd, planToChanges, type ImportPlan } from "./importDnd5e";
import {
  featCategory, loadFeats, optionProgressions, optionType, planFeat, planMonsterTrait, planOption, type FeatData,
} from "./feats5e";
import { onClassRequest, takeClassRequest, type ClassRequest } from "./classRequest";
import { equipmentOf, loadItems, planItem, rarityOf, summary, typeOf, type ItemData } from "./items5e";
import { levelText, loadSpells, planSpell, schoolOf, spellSummary, type SpellData } from "./spells5e";
import {
  NOT_ALLOWED, describe, loadReference, planBackground, planClass, planRace, resolve, subclassesOf, subracesOf, type RefData, type RefKind,
} from "./reference5e";

// Library tab (D&D 5e): browse classes + subclasses, races + subraces, backgrounds and items from the self-hosted
// 5e.tools data, see what they give, and apply one to a character sheet (same preview + Apply as the importers).
// Classes (class 1) and backgrounds can also add their starting equipment (choice A / B) to the sheet's Inventory.
type Any = Record<string, any>;
type Kind = RefKind | "item" | "feat" | "spell";
type FeatSrc = "feat" | "opt" | "monster";
const FEAT_SRCS: { id: FeatSrc; label: string }[] = [
  { id: "feat", label: "Feats" },
  { id: "opt", label: "Class options" },
  { id: "monster", label: "Monster traits" },
];
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const KINDS: { id: Kind; label: string }[] = [
  { id: "class", label: "Classes" },
  { id: "race", label: "Races / species" },
  { id: "background", label: "Backgrounds" },
  { id: "item", label: "Items" },
  { id: "spell", label: "Spells" },
  { id: "feat", label: "Feats & options" },
];

export function ReferenceBrowser({ api }: { api: SheetsApi }) {
  const [data, setData] = useState<RefData | null>(null);
  const [loading, setLoading] = useState("");
  const [kind, setKind] = useState<Kind>("class");
  const [items, setItems] = useState<ItemData | null>(null);
  const [itemsMsg, setItemsMsg] = useState("");
  const [equipOn, setEquipOn] = useState(true);
  const [equipChoice, setEquipChoice] = useState<Record<number, string>>({});
  const [qty, setQty] = useState(1);
  const [fd, setFd] = useState<FeatData | null>(null); // feats, class options, monster traits
  const [sd, setSd] = useState<SpellData | null>(null); // spells (data/spells)
  const [spLevel, setSpLevel] = useState(""); // filter: "" = any, "0" = cantrips, "1".."9"
  const [spClass, setSpClass] = useState(""); // filter: a class name
  const [spPrepared, setSpPrepared] = useState(true);
  const [featSrc, setFeatSrc] = useState<FeatSrc>("feat");
  const [optChosen, setOptChosen] = useState<Record<string, string[]>>({}); // class panel: options picked, by progression
  const [q, setQ] = useState("");
  const [srdOnly, setSrdOnly] = useState(true);
  const [pick, setPick] = useState<Any | null>(null);
  const [subKey, setSubKey] = useState("");
  const [slot, setSlot] = useState<1 | 2 | 3>(1);
  const [lvl, setLvl] = useState<number | null>(null); // class level to set; null = what the sheet has
  // "Select class" / "Level up" from a sheet
  const [req, setReq] = useState<ClassRequest | null>(() => takeClassRequest());
  const pendingLvl = useRef<number | null>(null);
  const pendingSub = useRef<string | null>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => onClassRequest(() => setReq(takeClassRequest())), []);
  const [sheetId, setSheetId] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const start = () => {
    if (started.current) return;
    started.current = true;
    setLoading("Loading classes, races and backgrounds...");
    loadItems().then((d) => {
      setItems(d);
      setItemsMsg(d.items.length ? "" : "No items found. Put 5e.tools' items-base.json and items.json in client/public/data.");
    });
    loadFeats().then(setFd);
    loadSpells().then(setSd);
    loadReference().then((d) => {
      setData(d);
      const n = d.classes.length + d.races.length + d.backgrounds.length;
      setLoading(n ? "" : "Nothing found. Put 5e.tools' data/class folder, races.json and backgrounds.json in client/public/data.");
    });
  };

  const list = useMemo(() => {
    if (!data) return [] as Any[];
    const all = kind === "class" ? data.classes : kind === "race" ? data.races : kind === "background" ? data.backgrounds
      : kind === "feat" ? (featSrc === "feat" ? fd?.feats : featSrc === "opt" ? fd?.optionalFeatures : fd?.monsterFeatures) ?? []
      : kind === "spell" ? (sd?.spells ?? []).filter((e) => (spLevel === "" || Number(e.level) === Number(spLevel)) && (!spClass || sd!.classesOf(e).some((c) => c.name === spClass)))
      : items?.items ?? [];
    const t = q.trim().toLowerCase();
    const monster = kind === "feat" && featSrc === "monster"; // generic monster mechanics: no SRD mark
    const sub = (e: Any) => (kind === "item" ? typeOf(e) : kind === "spell" ? schoolOf(e) : kind === "feat" ? (featSrc === "feat" ? featCategory(e) : featSrc === "opt" ? optionType(e) : String(e.example ?? "")) : "");
    return all
      .filter((e) => (monster || !srdOnly || isSrd(e)) && (!t || String(e.name).toLowerCase().includes(t) || sub(e).toLowerCase().includes(t)))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.source).localeCompare(String(b.source)))
      .slice(0, 60);
  }, [data, items, kind, q, srdOnly, fd, featSrc, sd, spLevel, spClass]);
  // the class names the spell data knows (Bard, Cleric...)
  const spellClasses = useMemo(() => {
    if (!sd) return [] as string[];
    const names = new Set<string>();
    for (const s of sd.spells) for (const c of sd.classesOf(s)) names.add(c.name);
    return [...names].sort();
  }, [sd]);

  const subs = useMemo(() => {
    if (!data || !pick) return [] as Any[];
    const s = kind === "class" ? subclassesOf(data, pick) : kind === "race" ? subracesOf(data, pick) : [] as Any[];
    return s.filter((x) => !srdOnly || isSrd(x) || isSrd(resolve(x, kind === "class" ? data.subclasses : data.subraces).e));
  }, [data, pick, kind, srdOnly]);
  useEffect(() => {
    if (!pendingSub.current || !subs.length) return;
    const i = subs.findIndex((s) => String(s.name).toLowerCase() === pendingSub.current);
    pendingSub.current = null;
    if (i >= 0) setSubKey(`${i}|${subs[i].name}|${subs[i].source}`);
  }, [subs]);
  const subOf = (k: string) => subs.find((s, i) => `${i}|${s.name}|${s.source}` === k) ?? null;

  const sheets = Object.values(api.sheets);
  const sheet = api.sheets[sheetId] ?? sheets[0];
  const sheetLevel = Math.max(1, Math.min(20, Math.round(Number((sheet?.values as Record<string, unknown> | undefined)?.[slot === 1 ? "level" : `level${slot}`]) || 1)));
  useEffect(() => {
    setLvl(pendingLvl.current);
    pendingLvl.current = null;
  }, [sheet?.id, slot, pick]);
  // a request from a sheet: open this section at Classes, with the sheet and slot chosen
  useEffect(() => {
    if (!req) return;
    if (detailsRef.current) detailsRef.current.open = true;
    start();
    setKind("class");
    setQ("");
    setMsg({});
    setSheetId(req.sheetId);
    setSlot(req.slot);
    window.setTimeout(() => detailsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
    if (!req.className) {
      setPick(null);
      setReq(null);
    }
  }, [req]); // eslint-disable-line react-hooks/exhaustive-deps
  // ...and, for "Level up", the class (the book that has the sheet's subclass, else the 2024 one), subclass and next level
  useEffect(() => {
    if (!req?.className || !data) return;
    const name = req.className.toLowerCase();
    const sub = (req.subclass ?? "").toLowerCase();
    const all = data.classes.filter((c) => String(c.name).toLowerCase() === name);
    const hasSub = (c: Any) => !!sub && subclassesOf(data, c).some((s) => String(s.name).toLowerCase() === sub);
    const c = all.find(hasSub) ?? all.find((x) => x.source === "XPHB") ?? all[0];
    setReq(null);
    if (!c) {
      setPick(null);
      setMsg({ err: `"${req.className}" is not in the class data: pick the class from the list.` });
      return;
    }
    if (!isSrd(c) || (sub && !hasSub(c))) setSrdOnly(false);
    pendingLvl.current = req.level ?? null;
    pendingSub.current = sub || null;
    setPick(c);
    if (req.level) setLvl(req.level);
  }, [req, data]); // eslint-disable-line react-hooks/exhaustive-deps
  // levelling up a class the sheet already has: its starting equipment is not added again (tick the box to add it)
  useEffect(() => {
    if (kind !== "class" || !pick) return;
    const has = String((sheet?.values as Record<string, unknown> | undefined)?.[slot === 1 ? "className" : `className${slot}`] ?? "").trim();
    setEquipOn(has.toLowerCase() !== String(pick.name).toLowerCase());
  }, [sheet?.id, slot, pick, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan: ImportPlan | null = useMemo(() => {
    if (!data || !pick || !sheet) return null;
    try {
      const v = sheet.values as Record<string, unknown>;
      const sub = subOf(subKey);
      const eq = { data: items, choice: equipChoice, on: equipOn };
      if (kind === "item") return planItem(pick, qty);
      if (kind === "spell") return sd ? planSpell(pick, v, sd.classesOf, spPrepared) : null;
      if (kind === "feat") return featSrc === "feat" ? planFeat(pick, v) : featSrc === "opt" ? planOption(pick, v) : planMonsterTrait(pick, v);
      return kind === "class" ? planClass(data, pick, sub, slot, v, eq, lvl ?? sheetLevel, { fd, chosen: optChosen, srdOnly }) : kind === "race" ? planRace(data, pick, sub, v) : planBackground(data, pick, v, eq);
    } catch (e) {
      console.warn("reference plan", e);
      return null;
    }
  }, [data, items, pick, subKey, slot, sheet, kind, equipChoice, equipOn, qty, lvl, fd, optChosen, featSrc, srdOnly, sd, spPrepared]);
  // class panel: what the class (and subclass) lets you choose at this level
  const progs = useMemo(() => {
    if (kind !== "class" || !data || !pick || !sheet) return [];
    const sub = subOf(subKey);
    return optionProgressions(fd, resolve(pick, data.classes).e, sub ? resolve(sub, data.subclasses).e : null, lvl ?? sheetLevel,
      sheet.values as Record<string, unknown>, srdOnly);
  }, [kind, data, pick, subKey, sheet, lvl, fd, srdOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setOptChosen({}), [pick, subKey, sheet?.id, slot, lvl]); // eslint-disable-line react-hooks/exhaustive-deps
  const equipGroups = useMemo(() => {
    if (!data || !pick || (kind !== "class" && kind !== "background") || (kind === "class" && slot !== 1)) return [];
    return equipmentOf(resolve(pick, kind === "class" ? data.classes : data.backgrounds).e);
  }, [data, pick, kind, slot]);

  const apply = async () => {
    if (!plan || !sheet || plan.warnings.some((w) => w.startsWith(NOT_ALLOWED))) return;
    setBusy(true);
    setMsg({});
    const r = await api.changes(sheet.id, planToChanges(plan, sheet.values, false) as never);
    setBusy(false);
    setMsg(r.error ? { err: r.error } : { ok: `Applied to ${sheet.name || "the sheet"}: ${r.applied ?? 0} changes.${r.failed?.length ? ` Not applied: ${r.failed.join("; ")}` : ""}` });
  };

  const tab = (on: boolean): CSSProperties => ({
    padding: "3px 9px", fontSize: 13, borderRadius: 14, cursor: "pointer", color: "inherit",
    border: on ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: on ? "#f1c40f33" : "transparent",
  });

  return (
    <details ref={detailsRef} style={{ marginBottom: 14 }} onToggle={(e: { currentTarget: HTMLDetailsElement }) => { if (e.currentTarget.open) start(); }}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Classes, races, backgrounds, items & spells</summary>
      <div style={{ ...gray, margin: "4px 0 6px" }}>From the 5e.tools data in client/public/data. Pick one, choose a sheet, check the preview, Apply.</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {KINDS.filter((k) => k.id !== "feat" || data).map((k) => (
          <button key={k.id} style={tab(kind === k.id)} onClick={() => { setKind(k.id); setPick(null); setSubKey(""); setMsg({}); }}>{k.label}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center" }}>
        <input type="search" placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 0 }} aria-label="Search" />
        <label style={{ fontSize: 13, whiteSpace: "nowrap" }} title="Only SRD 5.1 / 5.2 content (Creative Commons): safe to share">
          <input type="checkbox" checked={srdOnly} onChange={(e) => setSrdOnly(e.target.checked)} /> SRD only
        </label>
      </div>
      {loading && <div style={{ ...gray, marginTop: 6 }}>{loading}</div>}
      {kind === "item" && !items && data && <div style={{ ...gray, marginTop: 6 }}>Loading items...</div>}
      {kind === "item" && itemsMsg && <div style={{ ...gray, marginTop: 6 }}>{itemsMsg}</div>}
      {kind === "feat" && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          {FEAT_SRCS.map((f) => (
            <button key={f.id} style={{ ...tab(featSrc === f.id), fontSize: 12, padding: "2px 8px" }} onClick={() => { setFeatSrc(f.id); setPick(null); setMsg({}); }}>{f.label}</button>
          ))}
        </div>
      )}
      {kind === "spell" && !sd && data && <div style={{ ...gray, marginTop: 6 }}>Loading spells...</div>}
      {kind === "spell" && sd && !sd.spells.length && (
        <div style={{ ...gray, marginTop: 6 }}>No spells found. Put 5e.tools' data/spells folder (index.json, sources.json, spells-*.json) in client/public/data/spells.</div>
      )}
      {kind === "spell" && sd && sd.spells.length > 0 && !pick && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, fontSize: 13 }}>
          <label>Level{" "}
            <select value={spLevel} onChange={(e) => setSpLevel(e.target.value)}>
              <option value="">Any</option>
              {Array.from({ length: 10 }, (_, n) => <option key={n} value={String(n)}>{n === 0 ? "Cantrip" : n}</option>)}
            </select>
          </label>
          <label>Class{" "}
            <select value={spClass} onChange={(e) => setSpClass(e.target.value)}>
              <option value="">Any</option>
              {spellClasses.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
      )}
      {kind === "feat" && fd && !fd.feats.length && !fd.optionalFeatures.length && (
        <div style={{ ...gray, marginTop: 6 }}>No feats found. Put 5e.tools' feats.json, optionalfeatures.json and monsterfeatures.json in client/public/data.</div>
      )}

      {data && !pick && (
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid var(--vtt-border, #ddd)", borderRadius: 6, marginTop: 6 }}>
          {list.length === 0 && <div style={{ ...gray, padding: 8 }}>Nothing found{srdOnly ? " in the SRD (untick \"SRD only\")" : ""}.</div>}
          {list.map((e, i) => (
            <button
              key={`${e.name}|${e.source}|${i}`} onClick={() => { setPick(e); setSubKey(""); setSlot(1); setMsg({}); setEquipChoice({}); setQty(1); }}
              style={{ display: "flex", gap: 8, width: "100%", textAlign: "left", padding: "4px 6px", border: "none", borderTop: i ? "1px solid var(--vtt-border, #eee)" : "none", background: "none", color: "inherit", cursor: "pointer", fontSize: 13 }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{e.name}</b>
                {kind === "item" && <span style={{ ...gray, display: "block", fontSize: 11 }}>{typeOf(e)}{rarityOf(e) ? ` · ${rarityOf(e)}` : ""}</span>}
                {kind === "spell" && <span style={{ ...gray, display: "block", fontSize: 11 }}>{levelText(Number(e.level) || 0)} · {schoolOf(e)}</span>}
                {kind === "feat" && (
                  <span style={{ ...gray, display: "block", fontSize: 11 }}>
                    {featSrc === "feat" ? featCategory(e) : featSrc === "opt" ? optionType(e) : e.example ? `e.g. ${e.example}` : "Monster trait"}
                  </span>
                )}
              </span>
              <span style={gray}>{e.source}{e.edition === "one" ? " · 2024" : e.edition === "classic" ? " · 2014" : ""}</span>
              {!(kind === "feat" && featSrc === "monster") && (
                <span style={{ fontSize: 10, color: isSrd(e) ? "#1a7f37" : "#b9770e", border: "1px solid currentColor", borderRadius: 4, padding: "0 3px" }}>{isSrd(e) ? "SRD" : "non-SRD"}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {data && pick && (
        <div style={{ border: "2px solid #f1c40f", borderRadius: 8, padding: 8, marginTop: 6, background: "#f1c40f14", fontSize: 13 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6 }}>
            <b>{pick.name} <span style={gray}>({pick.source})</span></b>
            <button onClick={() => { setPick(null); setMsg({}); }}>Back</button>
          </div>
          {kind === "item" && <div style={{ ...gray, marginTop: 4 }}>{summary(pick)}</div>}
          {kind === "item" && describe(pick) && <div style={{ ...gray, marginTop: 4 }}>{describe(pick)}</div>}
          {kind === "spell" && <div style={{ ...gray, marginTop: 4 }}>{spellSummary(pick)}</div>}
          {kind === "spell" && describe(pick) && <div style={{ ...gray, marginTop: 4 }}>{describe(pick)}</div>}
          {(kind === "race" || kind === "background") && describe(resolve(pick, kind === "race" ? data.races : data.backgrounds).e) && (
            <div style={{ ...gray, marginTop: 4 }}>{describe(resolve(pick, kind === "race" ? data.races : data.backgrounds).e)}</div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
            {subs.length > 0 && (
              <label>
                {kind === "class" ? pick.subclassTitle ?? "Subclass" : "Subrace"}{" "}
                <select value={subKey} onChange={(e) => setSubKey(e.target.value)}>
                  <option value="">None</option>
                  {subs.map((s, i) => <option key={i} value={`${i}|${s.name}|${s.source}`}>{s.name} ({s.source})</option>)}
                </select>
              </label>
            )}
            {kind === "class" && (
              <label title="Class 1, or an extra class of a multiclass character">
                As{" "}
                <select value={slot} onChange={(e) => setSlot(Number(e.target.value) as 1 | 2 | 3)}>
                  <option value={1}>Class 1</option>
                  <option value={2}>Class 2 (multiclass)</option>
                  <option value={3}>Class 3 (multiclass)</option>
                </select>
              </label>
            )}
            {kind === "class" && (
              <label title="The class level to set on the sheet: features up to this level are added (the ones it has stay)">
                Level{" "}
                <select value={lvl ?? sheetLevel} onChange={(e) => setLvl(Number(e.target.value))}>
                  {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
            {kind === "spell" && Number(pick.level) > 0 && (
              <label title="Ticked: the spell is prepared on the sheet">
                <input type="checkbox" checked={spPrepared} onChange={(e) => setSpPrepared(e.target.checked)} /> Prepared
              </label>
            )}
            {kind === "item" && (
              <label>
                Qty{" "}
                <input type="number" min={1} max={9999} value={qty} style={{ width: 60 }}
                  onChange={(e) => setQty(Math.max(1, Math.min(9999, Math.round(Number(e.target.value) || 1))))} />
              </label>
            )}
            <label>
              Sheet{" "}
              <select value={sheet?.id ?? ""} onChange={(e) => setSheetId(e.target.value)} disabled={!sheets.length}>
                {sheets.length === 0 && <option value="">No sheet</option>}
                {sheets.map((s) => <option key={s.id} value={s.id}>{s.name || "Unnamed"}</option>)}
              </select>
            </label>
          </div>
          {kind === "feat" && (featSrc === "monster" ? pick.effect : describe(pick)) && (
            <div style={{ ...gray, marginTop: 4 }}>{featSrc === "monster" ? String(pick.effect) : describe(pick)}</div>
          )}
          {progs.map((p) => {
            const chosen = optChosen[p.name] ?? [];
            return (
              <div key={p.name} style={{ marginTop: 8, padding: 6, border: "1px solid var(--vtt-border, #ddd)", borderRadius: 6 }}>
                <div style={{ fontWeight: 600 }}>
                  {p.name}: {p.need > 0 ? `choose ${p.need}` : "all chosen"}{" "}
                  <span style={{ ...gray, fontWeight: 400 }}>({p.total} at level {lvl ?? sheetLevel}, {p.have} on the sheet)</span>
                </div>
                {p.need > 0 && (
                  <div style={{ maxHeight: 180, overflowY: "auto", marginTop: 4 }}>
                    {p.options.length === 0 && <div style={gray}>None available{srdOnly ? " in the SRD (untick \"SRD only\")" : ""}.</div>}
                    {p.options.map((o) => {
                      const key = `${o.name}|${o.source}`;
                      const on = chosen.includes(key);
                      const full = !on && chosen.length >= p.need;
                      return (
                        <label key={key} style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, opacity: full ? 0.5 : 1, padding: "2px 0" }} title={describe(o)}>
                          <input
                            type="checkbox" checked={on} disabled={full}
                            onChange={() => setOptChosen((c) => ({ ...c, [p.name]: on ? chosen.filter((x) => x !== key) : [...chosen, key] }))}
                          />
                          <span>
                            <b>{o.name}</b> <span style={gray}>{o.source}</span>
                            {p.notes[key] && <span style={{ ...gray, display: "block" }}>Needs: {p.notes[key]}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {equipGroups.length > 0 && (
            <div style={{ marginTop: 8, padding: 6, border: "1px solid var(--vtt-border, #ddd)", borderRadius: 6 }}>
              <label style={{ fontWeight: 600 }}>
                <input type="checkbox" checked={equipOn} onChange={(e) => setEquipOn(e.target.checked)} /> Add starting equipment
              </label>
              {equipOn && equipGroups.map((g, gi) => (
                <div key={gi} style={{ marginTop: 4 }}>
                  {g.options.length === 1 ? (
                    <div style={{ fontSize: 12 }}>{g.options[0].label}</div>
                  ) : (
                    <select style={{ width: "100%" }} value={equipChoice[gi] ?? g.options[0].key}
                      onChange={(e) => setEquipChoice((c) => ({ ...c, [gi]: e.target.value }))}>
                      {g.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
          {plan && (
            <>
              {plan.warnings.filter((w) => w.startsWith(NOT_ALLOWED)).map((w, i) => (
                <div key={i} role="alert" style={{ marginTop: 8, padding: "6px 8px", borderRadius: 6, background: "#fdecea", color: "#a93226", fontWeight: 600 }}>
                  ⛔ {w.slice(NOT_ALLOWED.length).trim()}
                </div>
              ))}
              {plan.warnings.some((w) => w.startsWith("Not SRD:")) && (
                <div role="alert" style={{ marginTop: 8, padding: "6px 8px", borderRadius: 6, background: "#fdecea", color: "#a93226", fontWeight: 600 }}>
                  ⚠ Not SRD content: for your own table only. Do not share or publish it.
                </div>
              )}
              <table style={{ borderCollapse: "collapse", width: "100%", marginTop: 6 }}>
                <tbody>
                  {plan.lines.map(([k, v]) => (
                    <tr key={k}>
                      <td style={{ ...gray, padding: "2px 10px 2px 0", verticalAlign: "top", whiteSpace: "nowrap", fontSize: 13 }}>{k}</td>
                      <td style={{ padding: "2px 0", overflowWrap: "anywhere" }}>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, color: "#d68910" }}>
                {plan.warnings.filter((w) => !w.startsWith("Not SRD:") && !w.startsWith(NOT_ALLOWED)).map((w, i) => <li key={i}>{w}</li>)}
              </ul>
              <button style={{ marginTop: 8 }} disabled={busy || plan.warnings.some((w) => w.startsWith(NOT_ALLOWED))} onClick={apply}>Apply to {sheet?.name || "sheet"}</button>
            </>
          )}
          {!sheet && <div style={{ ...gray, marginTop: 6 }}>There is no character sheet to apply it to.</div>}
          {msg.ok && <div style={{ color: "#1a7f37", marginTop: 6 }}>{msg.ok}</div>}
          {msg.err && <div style={{ color: "#c0392b", marginTop: 6 }}>{msg.err}</div>}
        </div>
      )}
    </details>
  );
}
