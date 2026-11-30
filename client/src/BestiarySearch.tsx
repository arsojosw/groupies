import { useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { isSrd } from "./importDnd5e";

// Search the 5e.tools bestiary that is self-hosted in client/public/data (served at /data/...).
// It reads /data/bestiary/index.json (5e.tools' list of source files: { "MM": "bestiary-mm.json", ... });
// without it, it tries a few common file names in /data/bestiary/ and /data/.
// Everything is loaded once (on the first search) and kept for this browser tab.
export type Monster = Record<string, unknown> & { name: string; source?: string; cr?: unknown; type?: unknown; _copy?: { name?: string; source?: string }; srd?: unknown; srd52?: unknown };

const FALLBACK = ["bestiary-xmm.json", "bestiary-mm.json", "bestiary-dmg.json", "bestiary-xdmg.json", "bestiary-mpmm.json", "bestiary-vgm.json", "bestiary-mtf.json"];
let cache: Promise<{ list: Monster[]; files: number; failed: number }> | null = null;

async function getJson(url: string): Promise<unknown | null> {
  try {
    const r = await fetch(url);
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return await r.json();
  } catch {
    return null;
  }
}

function loadAll(progress: (done: number, total: number) => void) {
  cache ??= (async () => {
    let urls: string[] = [];
    const index = (await getJson("/data/bestiary/index.json")) as Record<string, string> | null;
    if (index && typeof index === "object") urls = Object.values(index).filter((f) => typeof f === "string").map((f) => `/data/bestiary/${f}`);
    else urls = FALLBACK.flatMap((f) => [`/data/bestiary/${f}`, `/data/${f}`]);
    const list: Monster[] = [];
    let done = 0, files = 0, failed = 0;
    const queue = [...urls];
    const worker = async () => {
      for (let u = queue.shift(); u; u = queue.shift()) {
        const d = (await getJson(u)) as { monster?: Monster[] } | null;
        if (d && Array.isArray(d.monster)) {
          files++;
          for (const m of d.monster) if (m && typeof m.name === "string") list.push(m);
        } else if (index) failed++;
        progress(++done, urls.length);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    list.sort((a, b) => a.name.localeCompare(b.name));
    return { list, files, failed };
  })();
  return cache;
}

const crOf = (m: Monster) => {
  const c = m.cr && typeof m.cr === "object" ? (m.cr as { cr?: unknown }).cr : m.cr;
  return c === undefined ? "" : String(c);
};
const typeOf = (m: Monster) => {
  const t = m.type && typeof m.type === "object" ? (m.type as { type?: unknown }).type : m.type;
  return typeof t === "string" ? t : typeof t === "object" && t ? "creature" : "";
};

// A monster that is a copy of another one in 5e.tools: the other one's data with this one's own fields on top.
// (5e.tools' small text changes, "_mod", are not applied.)
export function resolveCopy(m: Monster, all: Monster[]): { monster: Monster; note?: string } {
  if (!m._copy) return { monster: m };
  const base = all.find((x) => x.name === m._copy?.name && (!m._copy?.source || x.source === m._copy.source));
  if (!base) return { monster: m };
  const { _copy, _mod, ...own } = m as Monster & { _mod?: unknown };
  void _copy;
  const merged = { ...resolveCopy(base, all).monster, ...own } as Monster;
  // SRD or not is the copy's own mark, never the original's
  merged.srd = (own as { srd?: unknown }).srd;
  merged.srd52 = (own as { srd52?: unknown }).srd52;
  return { monster: merged, note: _mod ? `Built from "${base.name}" (${base.source}); 5e.tools' small text changes for this version are not applied.` : undefined };
}

export function BestiarySearch({ disabled, onPick }: { disabled?: boolean; onPick: (m: Monster, note?: string) => void }) {
  const [q, setQ] = useState("");
  const [source, setSource] = useState("");
  const [srdOnly, setSrdOnly] = useState(true); // only openly licensed monsters (SRD 5.1 / 5.2)
  const [state, setState] = useState<{ list: Monster[]; files: number; failed: number } | null>(null);
  const [progress, setProgress] = useState("");
  const started = useRef(false);

  const start = () => {
    if (started.current) return;
    started.current = true;
    setProgress("Loading the bestiary...");
    loadAll((d, t) => setProgress(`Loading the bestiary... ${d} / ${t} files`)).then((r) => {
      setState(r);
      setProgress(r.list.length ? "" : "No bestiary found. Put 5e.tools' data/bestiary folder (with index.json) in client/public/data.");
    });
  };

  const sources = useMemo(() => [...new Set((state?.list ?? []).map((m) => m.source ?? ""))].filter(Boolean).sort(), [state]);
  const hits = useMemo(() => {
    if (!state) return [];
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const ok = state.list.filter((m) => (!srdOnly || isSrd(m)) && (!source || m.source === source) && m.name.toLowerCase().includes(t));
    ok.sort((a, b) => Number(!a.name.toLowerCase().startsWith(t)) - Number(!b.name.toLowerCase().startsWith(t)));
    return ok.slice(0, 40);
  }, [state, q, source, srdOnly]);

  const row: CSSProperties = {
    display: "flex", gap: 8, alignItems: "baseline", width: "100%", textAlign: "left", padding: "4px 6px",
    border: "none", borderTop: "1px solid var(--vtt-border, #eee)", background: "none", color: "inherit", cursor: "pointer", font: "inherit", fontSize: 13,
  };
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input
          type="search" placeholder="Search the bestiary (e.g. dragon)" value={q} disabled={disabled}
          onFocus={start} onChange={(e) => { start(); setQ(e.target.value); }}
          style={{ flex: 1, minWidth: 160 }} aria-label="Search the bestiary"
        />
        <select value={source} onChange={(e) => setSource(e.target.value)} disabled={disabled || !sources.length} aria-label="Book">
          <option value="">All books</option>
          {sources.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <label style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 4 }} title="Only monsters of the SRD 5.1 / 5.2 (Creative Commons): safe to share">
          <input type="checkbox" checked={srdOnly} onChange={(e) => setSrdOnly(e.target.checked)} disabled={disabled} /> SRD only
        </label>
      </div>
      {progress && <div style={{ fontSize: 12, color: "var(--vtt-subtext, #666)", marginTop: 4 }}>{progress}</div>}
      {state && state.list.length > 0 && q.trim().length < 2 && (
        <div style={{ fontSize: 12, color: "var(--vtt-subtext, #666)", marginTop: 4 }}>{state.list.length} monsters from {state.files} files. Type 2 letters or more.</div>
      )}
      {state && q.trim().length >= 2 && hits.length === 0 && (
        <div style={{ fontSize: 12, color: "var(--vtt-subtext, #666)", marginTop: 4 }}>Nothing found{srdOnly ? " in the SRD (untick \"SRD only\" to see every book)" : ""}.</div>
      )}
      {hits.length > 0 && (
        <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--vtt-border, #ddd)", borderRadius: 6, marginTop: 4 }}>
          {hits.map((m, i) => (
            <button
              key={`${m.name}|${m.source}|${i}`} style={row} disabled={disabled}
              onClick={() => {
                const r = resolveCopy(m, state!.list);
                onPick(r.monster, r.note);
              }}
            >
              <b style={{ flex: 1, minWidth: 0 }}>{m.name}</b>
              <span style={{ color: "var(--vtt-subtext, #666)", whiteSpace: "nowrap" }}>
                {crOf(m) ? `CR ${crOf(m)} · ` : ""}{typeOf(m)} · {m.source}
              </span>
              {isSrd(m) ? (
                <span style={{ fontSize: 10, color: "#1a7f37", border: "1px solid #1a7f37", borderRadius: 4, padding: "0 3px" }} title="SRD: openly licensed">SRD</span>
              ) : (
                <span style={{ fontSize: 10, color: "#b9770e", border: "1px solid #b9770e", borderRadius: 4, padding: "0 3px" }} title="Not SRD: for your own table only">non-SRD</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
