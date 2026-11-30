import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { SheetsApi } from "./useSheets";
import type { SheetView } from "./sheetTypes";
import type { ImportPlan } from "./importDnd5e";
import { BestiarySearch } from "./BestiarySearch";

// "Import a character": files made by other tools (5e.tools Stat Generator, fastcharacter.com).
// Pick a file -> see what it contains -> Apply. Nothing changes before Apply.
const gray: CSSProperties = { fontSize: 12, color: "var(--vtt-subtext, #666)" };
const small: CSSProperties = { padding: "3px 9px", fontSize: 13, cursor: "pointer" };
const MAX_FILE = 5 * 1024 * 1024;

type Source = {
  id: string; title: string; url: string; linkText: string; accept: string; button: string;
  steps: string[];
};
const SOURCES: Source[] = [
  {
    id: "statgen", title: "Ability scores: 5e.tools Stat Generator", url: "https://5e.tools/statgen.html",
    linkText: "Open 5e.tools Stat Generator", accept: ".json,application/json", button: "Choose the .json file",
    steps: [
      "Open the Stat Generator and choose your scores (roll, standard array or point buy) and your race / background bonuses.",
      "Use its Save (export to file) button. It downloads a .json file.",
      "Choose that file here. The scores and the bonuses go into the ability score boxes, and the race and background names are filled in.",
    ],
  },
  {
    id: "fastcharacter", title: "Whole character: fastcharacter.com", url: "https://fastcharacter.com/",
    linkText: "Open fastcharacter.com", accept: ".mhtml,.mht,.html,.htm,message/rfc822,text/html", button: "Choose the .mhtml file",
    steps: [
      "Make a character and open its results page.",
      "Save the page: press Ctrl+S (Save page as). Under \"Save as type\" choose \"Webpage, Single File\" (.mhtml), not \"HTML Only\" or \"Complete\".",
      "Choose that file here. Scores, proficiencies, HP, AC, spells, items, coins, traits and features are read from it.",
    ],
  },
  {
    id: "bestiary", title: "Monster / NPC: 5e.tools Bestiary", url: "https://5e.tools/bestiary.html",
    linkText: "Open 5e.tools Bestiary", accept: ".json,application/json", button: "Choose the monster .json file",
    steps: [
      "Open the monster in the Bestiary.",
      "Press the ⋮ menu at the top right of its stat block and choose \"Download Source Data\". It downloads a .json file.",
      "Choose that file here. Scores, saves, skills, HP, AC, speed, senses, traits, actions (attacks you can roll), legendary actions and spells are read from it.",
      "Or search below: the bestiary in client/public/data (self-hosted 5e.tools). Pick a monster, check the preview, Apply.",
    ],
  },
];

export function ImportPanel(
  { formats, sheet, api, canEdit, isGm }: { formats: string[]; sheet: SheetView; api: SheetsApi; canEdit: boolean; isGm?: boolean }
) {
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [replace, setReplace] = useState(true);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<Source | null>(null);

  const choose = (s: Source) => {
    pending.current = s;
    setErr(""); setDone("");
    if (input.current) { input.current.accept = s.accept; input.current.value = ""; input.current.click(); }
  };
  const onFile = async (file: File | undefined) => {
    const src = pending.current;
    if (!file || !src) return;
    if (file.size > MAX_FILE) return setErr("That file is too big (over 5 MB).");
    try {
      const text = await file.text();
      const m = await import("./importDnd5e");
      setPlan(src.id === "statgen" ? m.parseStatgen(text) : src.id === "bestiary" ? m.parseBestiary(text) : m.parseFastCharacter(text));
      setReplace(true);
    } catch (e) {
      setPlan(null);
      setErr((e as Error).message || "That file could not be read.");
    }
  };
  const apply = async () => {
    if (!plan) return;
    setBusy(true);
    setErr("");
    try {
      const m = await import("./importDnd5e");
      const r = await api.changes(sheet.id, m.planToChanges(plan, sheet.values, replace) as never);
      if (r.error) setErr(r.error);
      else {
        setDone(`Imported: ${r.applied ?? 0} changes applied.${r.failed?.length ? ` Not applied: ${r.failed.join("; ")}` : ""}`);
        setPlan(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const listCounts = plan ? Object.entries(plan.lists).map(([k, v]) => `${v.length} ${k}`).join(", ") : "";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <input ref={input} type="file" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      <div style={gray}>Bring in a character made with another tool. You see what it contains first; nothing changes until you press Apply.</div>
      {SOURCES.filter((s) => formats.includes(s.id) && (s.id !== "bestiary" || isGm)).map((s) => ( /* monsters: GM only */
        <div key={s.id} style={{ border: "1px solid var(--vtt-border, #e3e3e3)", borderRadius: 8, padding: 8 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>{s.title}</div>
          <ol style={{ margin: "0 0 6px", paddingLeft: 18, fontSize: 13, color: "var(--vtt-subtext, #444)", display: "flex", flexDirection: "column", gap: 2 }}>
            {s.steps.map((t, i) => <li key={i}>{t}</li>)}
          </ol>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13 }}>{s.linkText} ↗</a>
            <button style={small} disabled={!canEdit || busy} onClick={() => choose(s)}>{s.button}</button>
          </div>
          {s.id === "bestiary" && (
            <BestiarySearch
              disabled={!canEdit || busy}
              onPick={async (mon, note) => {
                setErr(""); setDone("");
                try {
                  const m = await import("./importDnd5e");
                  setPlan(m.parseBestiary(mon, note));
                  setReplace(true);
                } catch (e) {
                  setPlan(null);
                  setErr((e as Error).message || "That monster could not be read.");
                }
              }}
            />
          )}
        </div>
      ))}
      {err && <div role="alert" style={{ color: "#c0392b", fontSize: 13 }}>{err}</div>}
      {done && <div style={{ color: "#1a7f37", fontSize: 13 }}>{done}</div>}
      {plan && (
        <div style={{ border: "2px solid #f1c40f", borderRadius: 8, padding: 8, background: "#f1c40f14" }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>From {plan.title}</div>
          <table style={{ fontSize: 13, borderCollapse: "collapse", width: "100%" }}>
            <tbody>
              {plan.lines.map(([k, v]) => (
                <tr key={k}>
                  <td style={{ color: "var(--vtt-subtext, #555)", padding: "2px 10px 2px 0", verticalAlign: "top", whiteSpace: "nowrap" }}>{k}</td>
                  <td style={{ padding: "2px 0", overflowWrap: "anywhere" }}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.warnings.some((w) => w.startsWith("Not SRD:")) && (
            <div role="alert" style={{ marginTop: 8, padding: "6px 8px", borderRadius: 6, background: "#fdecea", color: "#a93226", fontSize: 13, fontWeight: 600 }}>
              ⚠ Not SRD content: for your own table only. Do not share or publish it.
            </div>
          )}
          {plan.warnings.length > 0 && (
            <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12, color: "#d68910" }}>
              {plan.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          )}
          {listCounts && (
            <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />{" "}
              Replace what the sheet already has in these lists ({listCounts}). Untick to add to them.
            </label>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button style={small} disabled={busy} onClick={apply}>Apply to this sheet</button>
            <button style={small} disabled={busy} onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
