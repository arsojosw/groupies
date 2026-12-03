import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SheetsApi } from "./useSheets";
import type { SheetView } from "./sheetTypes";
import { isSrd, planToChanges, type ImportPlan, type Val } from "./importDnd5e";
import { equipmentOf, loadItems, type ItemData } from "./items5e";
import {
  NOT_ALLOWED, describe, loadReference, planBackground, planClass, planRace, resolve, subclassesOf, subracesOf, type RefData,
} from "./reference5e";
import { levelText, loadSpells, maxSpellLevel, schoolOf, spellCounts, spellRow, spellsOfClass, type SpellData } from "./spells5e";

// D&D 5e: make a character step by step (Setup tab, "Create a character step by step"):
//   1 Name  2 Ability scores (standard array, point buy or 4d6)  3 Race / species  4 Background (+ its ability
//   increases, starting equipment or gold)  5 Class + subclass + level (+ starting equipment or gold)
//   6 Spells (the class's cantrips and spells, as many as it gets at that level; spells5e.ts)  7 Review, Apply.
// Everything goes to the sheet in one go, through the same plans as the Library (reference5e.ts).
type Any = Record<string, any>;
const ABIL = ["str", "dex", "con", "int", "wis", "cha"] as const;
type Ab = (typeof ABIL)[number];
const ABIL_NAME: Record<Ab, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const STANDARD = [15, 14, 13, 12, 10, 8];
const COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
const POINTS = 27;
const STEPS = ["Name", "Ability scores", "Race", "Background", "Class", "Spells", "Review"];
const REVIEW = STEPS.length - 1;
const mod = (n: number) => Math.floor((n - 10) / 2);
const sgn = (n: number) => (n >= 0 ? `+${n}` : String(n));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const keyOf = (e: Any) => `${e.name}|${e.source}`;
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #777)" };
const pill = (on: boolean): CSSProperties => ({
  padding: "4px 10px", fontSize: 13, borderRadius: 14, cursor: "pointer", color: "inherit",
  border: on ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: on ? "#f1c40f33" : "transparent",
});

// ---------------------------------------------------------------- ability bonuses to choose (2024 backgrounds, some races)
// 5e.tools: [{ choose: { weighted: { from, weights: [2, 1] } } }, { choose: { weighted: { from, weights: [1, 1, 1] } } }]
//       or: [{ choose: { from, count, amount? } }]
type BonusOpt = { label: string; from: Ab[]; amounts: number[] };
function bonusOptions(ability: unknown): BonusOpt[] {
  const out: BonusOpt[] = [];
  for (const a of (Array.isArray(ability) ? ability : []) as Any[]) {
    const c = a?.choose;
    if (!c) continue;
    const from = ((c.weighted?.from ?? c.from ?? []) as string[]).filter((x): x is Ab => (ABIL as readonly string[]).includes(x));
    const amounts: number[] = c.weighted ? (c.weighted.weights ?? []).map(Number) : Array.from({ length: num(c.count) || 1 }, () => num(c.amount) || 1);
    if (from.length && amounts.length) out.push({ label: amounts.map(sgn).join(" / "), from, amounts });
  }
  return out;
}
type BonusPick = { opt: number; picks: (Ab | "")[] };
function bonusTotals(opts: BonusOpt[], p: BonusPick): Partial<Record<Ab, number>> {
  const o = opts[p.opt];
  const out: Partial<Record<Ab, number>> = {};
  if (!o) return out;
  o.amounts.forEach((n, i) => { const a = p.picks[i]; if (a) out[a] = (out[a] ?? 0) + n; });
  return out;
}
function BonusPicker({ opts, value, onChange }: { opts: BonusOpt[]; value: BonusPick; onChange: (p: BonusPick) => void }) {
  if (!opts.length) return null;
  const o = opts[value.opt] ?? opts[0];
  return (
    <div style={{ marginTop: 8, padding: 8, border: "1px dashed var(--vtt-border, #ccc)", borderRadius: 8 }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Ability score increases</div>
      {opts.length > 1 && (
        <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
          {opts.map((x, i) => <button key={i} style={pill(i === value.opt)} onClick={() => onChange({ opt: i, picks: [] })}>{x.label}</button>)}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {o.amounts.map((n, i) => (
          <label key={i} style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 4 }}>
            <b>{sgn(n)}</b>
            <select
              value={value.picks[i] ?? ""}
              onChange={(e) => { const picks = [...value.picks]; picks[i] = e.target.value as Ab | ""; onChange({ ...value, picks }); }}
            >
              <option value="">choose...</option>
              {o.from.map((a) => (
                <option key={a} value={a} disabled={value.picks.some((x, j) => j !== i && x === a)}>{ABIL_NAME[a]}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}
const bonusDone = (opts: BonusOpt[], p: BonusPick) => !opts.length || (opts[p.opt]?.amounts.every((_, i) => !!p.picks[i]) ?? true);

// ---------------------------------------------------------------- a searchable list of entries
function Picker({ list, value, onPick, srdOnly }: { list: Any[]; value: Any | null; onPick: (e: Any) => void; srdOnly: boolean }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const seen = new Set<string>();
    return list
      .filter((e) => (!srdOnly || isSrd(e)) && (!s || String(e.name).toLowerCase().includes(s)))
      .filter((e) => { const k = keyOf(e); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.source).localeCompare(String(b.source)));
  }, [list, q, srdOnly]);
  return (
    <div>
      <input placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%", boxSizing: "border-box", padding: "5px 8px", font: "inherit" }} />
      <div style={{ maxHeight: 190, overflowY: "auto", marginTop: 6, border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8 }}>
        {shown.map((e) => {
          const on = !!value && keyOf(value) === keyOf(e);
          return (
            <button
              key={keyOf(e)} onClick={() => onPick(e)}
              style={{
                display: "flex", width: "100%", justifyContent: "space-between", gap: 8, padding: "5px 10px", border: "none",
                borderBottom: "1px solid var(--vtt-border, #eee)", background: on ? "#f1c40f33" : "transparent", color: "inherit",
                textAlign: "left", cursor: "pointer", fontWeight: on ? 700 : 400, font: "inherit",
              }}
            >
              <span>{e.name}</span><span style={gray}>{e.source}{isSrd(e) ? "" : " · not SRD"}</span>
            </button>
          );
        })}
        {!shown.length && <div style={{ ...gray, padding: 10 }}>Nothing found.</div>}
      </div>
    </div>
  );
}

// starting equipment: one select per group with a choice (A: items / B: gold)
function EquipPicker({ e, choice, onChange }: { e: Any; choice: Record<number, string>; onChange: (c: Record<number, string>) => void }) {
  const groups = equipmentOf(e);
  if (!groups.length) return <div style={{ ...gray, marginTop: 8 }}>No starting equipment in the data.</div>;
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>Starting equipment</div>
      {groups.map((g, gi) => g.options.length === 1 ? (
        <div key={gi} style={{ fontSize: 13, marginBottom: 4 }}>{g.options[0].label}</div>
      ) : (
        <div key={gi} style={{ display: "flex", flexDirection: "column", gap: 3, marginBottom: 6 }}>
          {g.options.map((o) => (
            <label key={o.key} style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "flex-start" }}>
              <input type="radio" name={`eq${gi}${keyOf(e)}`} checked={(choice[gi] ?? g.options[0].key) === o.key} onChange={() => onChange({ ...choice, [gi]: o.key })} />
              <span><b>{o.key.toUpperCase()}:</b> {o.label}</span>
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the wizard
export function CharacterWizard({ api, sheet, onClose }: { api: SheetsApi; sheet: SheetView; onClose: () => void }) {
  const v0 = sheet.values as Record<string, unknown>;
  const [step, setStep] = useState(0);
  const [data, setData] = useState<RefData | null>(null);
  const [items, setItems] = useState<ItemData | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [srdOnly, setSrdOnly] = useState(true);
  // 1
  const [name, setName] = useState(String(v0.name ?? sheet.name ?? ""));
  // 2
  const [method, setMethod] = useState<"standard" | "point" | "roll">("standard");
  const [assign, setAssign] = useState<Record<Ab, number | null>>({ str: null, dex: null, con: null, int: null, wis: null, cha: null });
  const [point, setPoint] = useState<Record<Ab, number>>({ str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 });
  const [rolled, setRolled] = useState<{ dice: number[]; total: number }[]>([]);
  // 3
  const [race, setRace] = useState<Any | null>(null);
  const [subrace, setSubrace] = useState("");
  const [raceBonus, setRaceBonus] = useState<BonusPick>({ opt: 0, picks: [] });
  // 4
  const [bg, setBg] = useState<Any | null>(null);
  const [bgBonus, setBgBonus] = useState<BonusPick>({ opt: 0, picks: [] });
  const [bgEq, setBgEq] = useState<Record<number, string>>({});
  // 5
  const [cls, setCls] = useState<Any | null>(null);
  const [sub, setSub] = useState("");
  const [level, setLevel] = useState(1);
  const [clsEq, setClsEq] = useState<Record<number, string>>({});
  // 6
  const [sd, setSd] = useState<SpellData | null>(null);
  const [cantripPicks, setCantripPicks] = useState<string[]>([]); // spell keys (name|source)
  const [spellPicks, setSpellPicks] = useState<string[]>([]);
  const [spQ, setSpQ] = useState("");
  // 7
  const [fresh, setFresh] = useState(() => !!String(v0.className ?? "").trim()); // start over: clear what an older setup left
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    loadReference().then(setData).catch(() => setLoadErr("The 5e.tools data could not be loaded (client/public/data)."));
    loadItems().then(setItems).catch(() => setItems(null));
    loadSpells().then(setSd).catch(() => setSd({ spells: [], classesOf: () => [] }));
  }, []);

  // ---- ability scores of the chosen method
  const pool = method === "standard" ? STANDARD : method === "roll" ? rolled.map((r) => r.total) : [];
  const scores: Record<Ab, number> | null = useMemo(() => {
    if (method === "point") return point;
    const out = {} as Record<Ab, number>;
    const left = [...pool];
    for (const a of ABIL) {
      const s = assign[a];
      const i = s === null ? -1 : left.indexOf(s);
      if (i < 0) return null;
      out[a] = s as number;
      left.splice(i, 1);
    }
    return out;
  }, [method, point, assign, pool.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const spent = ABIL.reduce((n, a) => n + COST[point[a]], 0);
  const roll4d6 = () => {
    const r = Array.from({ length: 6 }, () => {
      const dice = Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 6));
      const sorted = [...dice].sort((a, b) => a - b);
      return { dice, total: sorted[1] + sorted[2] + sorted[3] };
    });
    setRolled(r);
    setAssign({ str: null, dex: null, con: null, int: null, wis: null, cha: null });
  };
  useEffect(() => setAssign({ str: null, dex: null, con: null, int: null, wis: null, cha: null }), [method]);

  // ---- choices from the data
  const raceE = race && data ? resolve(race, data.races).e : null;
  const subraces = race && data ? subracesOf(data, race) : [];
  const subraceE = subraces.find((s) => keyOf(s) === subrace) ?? null;
  const raceOpts = useMemo(() => bonusOptions([...(raceE?.ability ?? []), ...(subraceE?.ability ?? [])]), [raceE, subraceE]);
  const bgE = bg && data ? resolve(bg, data.backgrounds).e : null;
  const bgOpts = useMemo(() => bonusOptions(bgE?.ability), [bgE]);
  const clsE = cls && data ? resolve(cls, data.classes).e : null;
  const subs = cls && data ? subclassesOf(data, cls).filter((s) => !srdOnly || isSrd(s)) : [];
  const subE = subs.find((s) => keyOf(s) === sub) ?? null;
  useEffect(() => setRaceBonus({ opt: 0, picks: [] }), [race, subrace]);
  useEffect(() => { setBgBonus({ opt: 0, picks: [] }); setBgEq({}); }, [bg]);
  useEffect(() => { setSub(""); setClsEq({}); }, [cls]);
  useEffect(() => { setCantripPicks([]); setSpellPicks([]); }, [cls, level, srdOnly]);

  // ---- spells of the chosen class, up to the spell level it can cast at this level
  const maxLv = clsE ? maxSpellLevel(clsE, level) : 0;
  const counts = clsE ? spellCounts(clsE, level, { ...(scores ?? {}) }) : { cantrips: 0, spells: null as number | null, how: "" };
  const classSpells = useMemo(() => {
    if (!sd || !clsE) return [] as Any[];
    const seen = new Set<string>();
    return spellsOfClass(sd, { name: clsE.name, source: clsE.source })
      .filter((x) => (!srdOnly || isSrd(x)) && (Number(x.level) === 0 ? counts.cantrips > 0 : Number(x.level) <= maxLv))
      .filter((x) => { const k = String(x.name).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }) // one per name
      .sort((a, b) => Number(a.level) - Number(b.level) || String(a.name).localeCompare(String(b.name)));
  }, [sd, clsE, srdOnly, maxLv, counts.cantrips]); // eslint-disable-line react-hooks/exhaustive-deps
  const caster = classSpells.length > 0 && (counts.cantrips > 0 || maxLv > 0);
  const pickedSpells = classSpells.filter((x) => (Number(x.level) === 0 ? cantripPicks : spellPicks).includes(keyOf(x)));

  // ---- everything, as changes for the sheet (each plan sees what the ones before it set)
  const build = useMemo(() => {
    if (!data || !scores || !raceE || !bgE || !clsE) return null;
    const v: Record<string, unknown> = JSON.parse(JSON.stringify(v0));
    const changes: Record<string, unknown>[] = [];
    const sections: { title: string; lines: [string, string][] }[] = [];
    const warnings: string[] = [];
    const take = (title: string, p: ImportPlan) => {
      changes.push(...planToChanges(p, v, false));
      for (const [k, val] of p.set) v[k] = val;
      for (const [list, rows] of Object.entries(p.lists)) v[list] = [...((v[list] as unknown[]) ?? []), ...rows];
      sections.push({ title, lines: p.lines });
      warnings.push(...p.warnings.filter((w) => !/lets you choose ability bonuses|ability score increases of your choice|apply a race only once/i.test(w)));
    };
    // start: name, scores, bonus boxes back to 0 (and, starting over, what an older setup put in)
    const set0: [string, Val][] = [["name", name.trim().slice(0, 60)]];
    for (const a of ABIL) set0.push([a, scores[a]], [`${a}_bonus`, 0]);
    if (fresh) {
      for (const list of ["traits", "features", "items", "spells"]) {
        for (const r of (v[list] as { id?: string }[] | undefined) ?? []) if (r.id) changes.push({ list, row: r.id, remove: true });
        v[list] = [];
      }
      set0.push(["className", ""], ["subclass", ""], ["level", 1], ["className2", ""], ["subclass2", ""], ["level2", 0],
        ["className3", ""], ["subclass3", ""], ["level3", 0], ["ancestry", ""], ["background", ""], ["profs", ""],
        ["gp", 0], ["sp", 0], ["cp", 0], ["hitDiceUsed", 0]);
      for (const k of Object.keys(v)) {
        if (k.startsWith("skillp_")) set0.push([k, 0]);
        if (k.startsWith("savep_")) set0.push([k, false]);
      }
    }
    take("Name & ability scores", {
      kind: "statgen", title: "", warnings: [], lists: {}, set: set0,
      lines: [["Name", name.trim() || "(none)"], ["Scores", ABIL.map((a) => `${a.toUpperCase()} ${scores[a]}`).join(", ")]],
    });
    take("Race", planRace(data, race as Any, subraceE, v));
    // chosen increases (race, background) on top of the race's fixed ones
    const extra: Partial<Record<Ab, number>> = {};
    for (const t of [bonusTotals(raceOpts, raceBonus), bonusTotals(bgOpts, bgBonus)]) for (const [a, n] of Object.entries(t)) extra[a as Ab] = (extra[a as Ab] ?? 0) + (n ?? 0);
    const ex = Object.entries(extra) as [Ab, number][];
    if (ex.length) {
      take("Ability increases", {
        kind: "statgen", title: "", warnings: [], lists: {},
        set: ex.map(([a, n]) => [`${a}_bonus`, num(v[`${a}_bonus`]) + n] as [string, Val]),
        lines: [["Chosen", ex.map(([a, n]) => `${ABIL_NAME[a]} ${sgn(n)}`).join(", ")]],
      });
    }
    take("Background", planBackground(data, bg as Any, v, { data: items, choice: bgEq, on: true }));
    take("Class", planClass(data, cls as Any, subE, 1, v, { data: items, choice: clsEq, on: true }, level, { fd: null, chosen: {}, srdOnly }));
    if (pickedSpells.length) {
      const have = new Set(((v.spells as { name?: string }[] | undefined) ?? []).map((r) => String(r.name ?? "").toLowerCase()));
      const rows = pickedSpells.filter((x) => !have.has(String(x.name).toLowerCase())).map((x) => spellRow(x, true));
      const names = (lv0: boolean) => pickedSpells.filter((x) => (Number(x.level) === 0) === lv0).map((x) => x.name).join(", ") || "none";
      take("Spells", { kind: "statgen", title: "", warnings: [], set: [], lists: { spells: rows }, lines: [["Cantrips", names(true)], ["Spells", names(false)]] });
    }
    const finalScores = ABIL.map((a) => `${a.toUpperCase()} ${num(v[a]) + num(v[`${a}_bonus`])} (${sgn(mod(num(v[a]) + num(v[`${a}_bonus`])))})`).join(", ");
    return { changes, sections, warnings: [...new Set(warnings)], finalScores };
  }, [data, items, scores, name, race, raceE, subraceE, raceOpts, raceBonus, bg, bgE, bgOpts, bgBonus, bgEq, cls, clsE, subE, level, clsEq, fresh, srdOnly, cantripPicks, spellPicks, classSpells]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = !!build?.warnings.some((w) => w.startsWith(NOT_ALLOWED));

  const apply = async () => {
    if (!build || blocked) return;
    setBusy(true);
    setErr("");
    const r = await api.changes(sheet.id, build.changes as never);
    setBusy(false);
    if (r.error) return setErr(r.error);
    setDone(`${name.trim() || "The character"} is ready: ${r.applied ?? 0} changes.${r.failed?.length ? ` Not applied: ${r.failed.join("; ")}` : ""}`);
  };

  const ok = [
    !!name.trim(),
    !!scores && (method !== "point" || spent <= POINTS),
    !!race && bonusDone(raceOpts, raceBonus),
    !!bg && bonusDone(bgOpts, bgBonus),
    !!cls,
    true, // spells: optional
    !!build,
  ];
  const srdBox = (
    <label style={{ ...gray, display: "flex", alignItems: "center", gap: 4 }}>
      <input type="checkbox" checked={srdOnly} onChange={(e) => setSrdOnly(e.target.checked)} /> SRD only
    </label>
  );
  const Head = ({ children }: { children: ReactNode }) => <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}><b style={{ flex: 1 }}>{children}</b>{step >= 2 && step <= 5 && srdBox}</div>;

  let body: ReactNode = null;
  if (loadErr) body = <div style={{ color: "#c0392b" }}>{loadErr}</div>;
  else if (!data && step >= 2) body = <div>Loading the 5e.tools data...</div>;
  else if (step === 0) {
    body = (
      <>
        <Head>What is your character called?</Head>
        <input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name"
          style={{ width: "100%", boxSizing: "border-box", padding: "7px 10px", font: "inherit", fontSize: 16 }} />
      </>
    );
  } else if (step === 1) {
    const used = (a: Ab) => { const left = [...pool]; for (const b of ABIL) if (b !== a && assign[b] !== null) { const i = left.indexOf(assign[b] as number); if (i >= 0) left.splice(i, 1); } return left; };
    body = (
      <>
        <Head>Ability scores</Head>
        <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
          <button style={pill(method === "standard")} onClick={() => setMethod("standard")}>Standard array</button>
          <button style={pill(method === "point")} onClick={() => setMethod("point")}>Point buy</button>
          <button style={pill(method === "roll")} onClick={() => setMethod("roll")}>Roll 4d6</button>
        </div>
        {method === "standard" && <div style={{ ...gray, marginBottom: 6 }}>Give each ability one of 15, 14, 13, 12, 10, 8.</div>}
        {method === "point" && (
          <div style={{ ...gray, marginBottom: 6 }}>
            Every score starts at 8; raise them up to 15. Points left: <b style={{ color: spent > POINTS ? "#c0392b" : "inherit" }}>{POINTS - spent}</b> of {POINTS}
          </div>
        )}
        {method === "roll" && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
            <button onClick={roll4d6}>🎲 {rolled.length ? "Roll again" : "Roll 4d6 six times"}</button>
            {rolled.map((r, i) => {
              const low = Math.min(...r.dice);
              let crossed = false;
              return (
                <span key={i} style={{ fontSize: 12 }} title="The lowest die is dropped">
                  <b>{r.total}</b> ({r.dice.map((d, j) => { const x = !crossed && d === low; if (x) crossed = true; return <span key={j} style={x ? { textDecoration: "line-through", opacity: 0.5 } : undefined}>{d}{j < 3 ? " " : ""}</span>; })})
                </span>
              );
            })}
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "4px 12px", alignItems: "center" }}>
          {ABIL.map((a) => {
            const s = method === "point" ? point[a] : assign[a];
            return [
              <span key={a + "n"}>{ABIL_NAME[a]}</span>,
              method === "point" ? (
                <span key={a + "v"} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button disabled={point[a] <= 8} onClick={() => setPoint((p) => ({ ...p, [a]: p[a] - 1 }))}>−</button>
                  <b style={{ width: 24, textAlign: "center" }}>{point[a]}</b>
                  <button disabled={point[a] >= 15 || spent + COST[point[a] + 1] - COST[point[a]] > POINTS} onClick={() => setPoint((p) => ({ ...p, [a]: p[a] + 1 }))}>+</button>
                </span>
              ) : (
                <select key={a + "v"} value={assign[a] ?? ""} disabled={!pool.length}
                  onChange={(e) => setAssign((x) => ({ ...x, [a]: e.target.value === "" ? null : Number(e.target.value) }))}>
                  <option value="">-</option>
                  {[...new Set(used(a))].sort((x, y) => y - x).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              ),
              <span key={a + "m"} style={gray}>{typeof s === "number" ? sgn(mod(s)) : ""}</span>,
            ];
          })}
        </div>
        <div style={{ ...gray, marginTop: 6 }}>Race and background increases are added in the next steps.</div>
      </>
    );
  } else if (step === 2 && data) {
    body = (
      <>
        <Head>Race / species</Head>
        <Picker list={data.races} value={race} onPick={(e) => { setRace(e); setSubrace(""); }} srdOnly={srdOnly} />
        {raceE && <div style={{ fontSize: 13, marginTop: 8 }}>{describe(raceE)}</div>}
        {subraces.length > 0 && (
          <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
            Subrace
            <select value={subrace} onChange={(e) => setSubrace(e.target.value)}>
              <option value="">none</option>
              {subraces.map((s) => <option key={keyOf(s)} value={keyOf(s)}>{s.name} ({s.source})</option>)}
            </select>
          </label>
        )}
        <BonusPicker opts={raceOpts} value={raceBonus} onChange={setRaceBonus} />
      </>
    );
  } else if (step === 3 && data) {
    body = (
      <>
        <Head>Background</Head>
        <Picker list={data.backgrounds} value={bg} onPick={setBg} srdOnly={srdOnly} />
        {bgE && <div style={{ fontSize: 13, marginTop: 8 }}>{describe(bgE)}</div>}
        <BonusPicker opts={bgOpts} value={bgBonus} onChange={setBgBonus} />
        {bgE && <EquipPicker e={bgE} choice={bgEq} onChange={setBgEq} />}
      </>
    );
  } else if (step === 4 && data) {
    body = (
      <>
        <Head>Class</Head>
        <Picker list={data.classes} value={cls} onPick={setCls} srdOnly={srdOnly} />
        {clsE && (
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8, fontSize: 13 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              Level
              <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
                {Array.from({ length: 20 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select>
            </label>
            {subs.length > 0 && (
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                Subclass
                <select value={sub} onChange={(e) => setSub(e.target.value)}>
                  <option value="">none yet</option>
                  {subs.map((s) => <option key={keyOf(s)} value={keyOf(s)}>{s.name} ({s.source})</option>)}
                </select>
              </label>
            )}
          </div>
        )}
        {clsE && <EquipPicker e={clsE} choice={clsEq} onChange={setClsEq} />}
      </>
    );
  } else if (step === 5) {
    const t = spQ.trim().toLowerCase();
    const section = (lv0: boolean) => {
      const picks = lv0 ? cantripPicks : spellPicks;
      const setPicks = lv0 ? setCantripPicks : setSpellPicks;
      const max = lv0 ? counts.cantrips : counts.spells;
      const list = classSpells.filter((x) => (Number(x.level) === 0) === lv0 && (!t || String(x.name).toLowerCase().includes(t) || schoolOf(x).toLowerCase().includes(t)));
      if (lv0 && !counts.cantrips) return null;
      if (!lv0 && maxLv < 1) return <div style={{ ...gray, marginTop: 8 }}>No leveled spells yet at level {level}.</div>;
      return (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>
            {lv0 ? "Cantrips" : `Spells (up to ${levelText(maxLv).toLowerCase()})`}:{" "}
            <span style={{ color: max !== null && picks.length > max ? "#c0392b" : "inherit" }}>{picks.length}{max !== null ? ` / ${max}` : ""}</span>
            {!lv0 && counts.how && <span style={{ ...gray, fontWeight: 400 }}> {counts.how}</span>}
          </div>
          <div style={{ maxHeight: 170, overflowY: "auto", border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, marginTop: 4 }}>
            {list.map((x) => {
              const k = keyOf(x);
              const on = picks.includes(k);
              const full = !on && max !== null && picks.length >= max;
              return (
                <label key={k} title={describe(x)} style={{ display: "flex", gap: 6, alignItems: "center", padding: "3px 8px", fontSize: 13, opacity: full ? 0.45 : 1, borderBottom: "1px solid var(--vtt-border, #eee)" }}>
                  <input type="checkbox" checked={on} disabled={full} onChange={() => setPicks((p) => (on ? p.filter((y) => y !== k) : [...p, k]))} />
                  <span style={{ flex: 1 }}>{x.name}</span>
                  <span style={gray}>{lv0 ? schoolOf(x) : `${x.level} · ${schoolOf(x)}`}{isSrd(x) ? "" : " · not SRD"}</span>
                </label>
              );
            })}
            {!list.length && <div style={{ ...gray, padding: 8 }}>Nothing found{srdOnly ? " in the SRD (untick \"SRD only\")" : ""}.</div>}
          </div>
        </div>
      );
    };
    body = (
      <>
        <Head>Spells</Head>
        {!sd ? <div>Loading spells...</div> : !sd.spells.length ? (
          <div style={gray}>No spell data found (client/public/data/spells). You can add spells later from the Spells tab.</div>
        ) : !caster ? (
          <div style={{ fontSize: 13 }}>{clsE?.name} has no spells at level {level}. Press Next. (Subclasses that cast spells can add them later from the Library.)</div>
        ) : (
          <>
            <input placeholder="Search spells..." value={spQ} onChange={(e) => setSpQ(e.target.value)} style={{ width: "100%", boxSizing: "border-box", padding: "5px 8px", font: "inherit" }} />
            {section(true)}
            {section(false)}
            <div style={{ ...gray, marginTop: 6 }}>Optional: you can also add spells later from the Spells tab or the Library. Hover a spell to read it.</div>
          </>
        )}
      </>
    );
  } else if (step === REVIEW) {
    body = !build ? <div>Something is missing: go back and finish the steps.</div> : done ? (
      <div style={{ fontSize: 15 }}>✅ {done}</div>
    ) : (
      <>
        <Head>Check and apply</Head>
        <div style={{ fontSize: 13, marginBottom: 6 }}><b>Final scores:</b> {build.finalScores}</div>
        {build.sections.map((s) => (
          <div key={s.title} style={{ marginBottom: 6 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{s.title}</div>
            {s.lines.map(([k, val], i) => <div key={i} style={{ fontSize: 12.5 }}><span style={gray}>{k}:</span> {val}</div>)}
          </div>
        ))}
        {build.warnings.length > 0 && (
          <ul style={{ margin: "6px 0", paddingLeft: 18, fontSize: 12, color: "#8a5a00" }}>
            {build.warnings.map((w, i) => <li key={i} style={w.startsWith(NOT_ALLOWED) ? { color: "#c0392b", fontWeight: 700 } : undefined}>{w}</li>)}
          </ul>
        )}
        <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
          Start over: clear the class, race, background, traits, features, inventory, spells, coins and proficiencies the sheet has now
        </label>
        <div style={{ ...gray, marginTop: 4 }}>The spells chosen in step 6 are added as prepared.</div>
      </>
    );
  }

  return createPortal(
    <div
      role="dialog" aria-modal="true" aria-label="Create a character"
      style={{ position: "fixed", inset: 0, zIndex: 300000, background: "#0007", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}
    >
      <div style={{
        background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", border: "1px solid var(--vtt-border, #bbb)", borderRadius: 12,
        width: 560, maxWidth: "100%", maxHeight: "calc(100vh - 24px)", display: "flex", flexDirection: "column", boxShadow: "0 10px 40px #0008",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", borderBottom: "1px solid var(--vtt-border, #ddd)" }}>
          <b style={{ flex: 1, fontSize: 16 }}>Create a character</b>
          <button onClick={onClose} aria-label="Close" title="Close" style={{ width: 28, height: 28, padding: 0, borderRadius: "50%" }}>✕</button>
        </div>
        <div style={{ display: "flex", gap: 4, padding: "8px 14px", flexWrap: "wrap" }}>
          {STEPS.map((s, i) => {
            const reach = ok.slice(0, i).every(Boolean);
            return (
              <button
                key={s} disabled={!reach || !!done} onClick={() => setStep(i)}
                style={{
                  display: "flex", alignItems: "center", gap: 5, padding: "3px 9px 3px 4px", borderRadius: 14, fontSize: 12.5, cursor: reach ? "pointer" : "default",
                  border: i === step ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #ccc)", background: i === step ? "#f1c40f33" : "transparent", color: "inherit", opacity: reach ? 1 : 0.5,
                }}
              >
                <span style={{ width: 18, height: 18, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, background: ok[i] && i < REVIEW ? "#27ae60" : "#999", color: "#fff" }}>
                  {ok[i] && i < REVIEW ? "✓" : i + 1}
                </span>
                {s}
              </button>
            );
          })}
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "6px 14px 10px" }}>{body}</div>
        {err && <div style={{ color: "#c0392b", padding: "0 14px", fontSize: 13 }}>{err}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", padding: "10px 14px", borderTop: "1px solid var(--vtt-border, #ddd)" }}>
          {done ? (
            <button onClick={onClose} style={{ fontWeight: 700 }}>Close</button>
          ) : (
            <>
              <button disabled={step === 0} onClick={() => setStep((s) => s - 1)}>Back</button>
              {step < REVIEW ? (
                <button disabled={!ok[step]} onClick={() => setStep((s) => s + 1)} style={{ fontWeight: 700 }}>Next</button>
              ) : (
                <button disabled={!build || blocked || busy} onClick={apply} style={{ fontWeight: 700 }}>{busy ? "Applying..." : "Apply to the sheet"}</button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
