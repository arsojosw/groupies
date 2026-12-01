import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { socket } from "./socket";
import { useOnlyOnePopup } from "./onePopup";
import { DIE_SVG } from "./diceArt";

// Group rolls (server: groupRoll.ts).
//   GroupRollButton (GM, with the map tool buttons): choose what is rolled and the DC / target, then Start.
//   GroupRollLayer (everyone): the strip of characters (sheet picture, or token picture), the title and DC in the
//   middle, a ROLL button on each character the user may roll for (a player: their own; the GM: all). The result
//   shows in place of the button once the 3D dice have landed; the chat logs every roll and the outcome.
//   Initiative: no DC; the initiative list starts if it is not running and each result is put in it.
type Person = { tokenId: string; sheetId?: string; ownerId: string; name: string; image?: string; total?: number; success?: boolean };
export type GroupRoll = {
  id: string; mode: "check" | "save" | "skill" | "dice" | "initiative"; key?: string; sides: number; dc: number;
  title: string; target: string; people: Person[]; done: boolean; outcome?: string; startedAt: number;
};
type Setup = { ok?: boolean; error?: string; engine: string; people: { tokenId: string; name: string }[]; min?: number; max?: number; abilities: { id: string; name: string }[]; skills: { id: string; name: string }[]; dice: number[]; initiative?: boolean };
type Reply = { ok?: boolean; error?: string };

const call = <T extends Reply>(ev: string, payload?: unknown): Promise<T> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" } as T), 8000);
    const done = (r: T) => { window.clearTimeout(t); resolve(r ?? ({} as T)); };
    if (payload === undefined) socket.emit(ev, done);
    else socket.emit(ev, payload, done);
  });

const DICE_ICON = "M12 2l8.66 5v10L12 22l-8.66-5V7zM12 5.2L6.2 8.6 12 12l5.8-3.4zM5.5 10.3v5.5l5.5 3.2v-5.5zm13 0L13 13.5V19l5.5-3.2z";

export function GroupRollButton({ floating }: { floating: CSSProperties }) {
  const [open, setOpen] = useState(false);
  useOnlyOnePopup("groupRoll", open, () => setOpen(false)); // one tool pop-up at a time
  const [setup, setSetup] = useState<Setup | null>(null);
  const [mode, setMode] = useState<"check" | "save" | "skill" | "dice" | "initiative">("skill");
  const [ability, setAbility] = useState("str");
  const [skill, setSkill] = useState("athletics");
  const [sides, setSides] = useState(20);
  const [dc, setDc] = useState(15);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]); // token ids of the characters who roll
  useEffect(() => {
    if (!open) return;
    setErr("");
    call<Setup>("groupRollSetup").then((r) => {
      if (r.error) return setErr(r.error);
      setSetup(r);
      setChosen(r.people.slice(0, r.max ?? 7).map((p) => p.tokenId)); // everyone (up to 7) to start with
      if (r.abilities.length && !r.abilities.some((a) => a.id === ability)) setAbility(r.abilities[0].id);
      if (r.skills.length && !r.skills.some((s) => s.id === skill)) setSkill(r.skills[0].id);
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const dnd = setup?.engine === "dnd5e";
  const init = mode === "initiative";
  const start = async () => {
    setBusy(true);
    setErr("");
    const r = await call<Reply>(
      "groupRollStart",
      { ...(init ? { mode: "initiative" } : dnd ? { mode, key: mode === "skill" ? skill : ability, dc } : { mode: "dice", sides, dc }), tokenIds: chosen },
    );
    setBusy(false);
    if (r.error) return setErr(r.error);
    setOpen(false);
  };
  const pill = (on: boolean): CSSProperties => ({
    padding: "3px 9px", fontSize: 13, cursor: "pointer", borderRadius: 14, color: "inherit",
    border: on ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: on ? "#f1c40f33" : "transparent",
  });
  const sel: CSSProperties = { font: "inherit", padding: "2px 4px", maxWidth: 170 };
  return (
    <div style={{ position: "relative" }}>
      <button
        title="Group roll: everyone rolls against one DC" aria-label="Group roll" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        style={{
          ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
          border: open ? "3px solid #f1c40f" : "1px solid #bbb", background: open ? "#fff6cc" : "#fff",
        }}
      >
        <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden><path d={DICE_ICON} fill="#c0392b" fillRule="evenodd" /></svg>
      </button>
      {open && (
        <div style={{ ...floating, position: "absolute", left: 52, top: 0, padding: "10px 12px", width: 270, fontSize: 13, zIndex: 5, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontWeight: 600 }}>Group roll</div>
          {!setup && !err && <div>Loading...</div>}
          {setup && dnd && (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button style={pill(mode === "check")} onClick={() => setMode("check")}>Ability check</button>
                <button style={pill(mode === "save")} onClick={() => setMode("save")}>Saving throw</button>
                <button style={pill(mode === "skill")} onClick={() => setMode("skill")}>Skill check</button>
                {setup.initiative && <button style={pill(init)} onClick={() => setMode("initiative")}>Initiative</button>}
              </div>
              {!init && <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {mode === "skill" ? "Skill" : "Ability"}
                {mode === "skill" ? (
                  <select value={skill} onChange={(e) => setSkill(e.target.value)} style={sel}>
                    {setup.skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : (
                  <select value={ability} onChange={(e) => setAbility(e.target.value)} style={sel}>
                    {setup.abilities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </label>}
            </>
          )}
          {setup && !dnd && (
            <>
              {setup.initiative && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button style={pill(!init)} onClick={() => setMode("dice")}>Dice roll</button>
                  <button style={pill(init)} onClick={() => setMode("initiative")}>Initiative</button>
                </div>
              )}
              {!init && (
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                  Die
                  {setup.dice.map((d) => <button key={d} style={pill(sides === d)} onClick={() => setSides(d)}>d{d}</button>)}
                </div>
              )}
            </>
          )}
          {setup && init && (
            <div style={{ color: "var(--vtt-subtext, #666)" }}>
              {dnd ? "Each character rolls d20 + their initiative." : "The initiative die from Settings."} The results go into the
              Initiative list (it starts if it is not running).
            </div>
          )}
          {setup && (
            <>
              {!init && <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {dnd ? "DC" : "Target number"}
                <input
                  type="number" min={1} max={999} value={dc} style={{ width: 64, font: "inherit", padding: "2px 4px" }}
                  onChange={(e) => setDc(Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1))))}
                />
                {!dnd && <span style={{ color: "var(--vtt-subtext, #777)" }}>or higher</span>}
              </label>}
              {/* who rolls: ✕ takes a character out, "Select all" puts every player token of the map back (7 at most) */}
              {(() => {
                const min = setup.min ?? 2, max = setup.max ?? 7;
                const ins = setup.people.filter((p) => chosen.includes(p.tokenId));
                const outs = setup.people.filter((p) => !chosen.includes(p.tokenId));
                const chip: CSSProperties = {
                  display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 4px 2px 8px", borderRadius: 12, fontSize: 12,
                  border: "1px solid var(--vtt-border, #bbb)", background: "var(--vtt-bg, #fff)",
                };
                const x: CSSProperties = { width: 18, height: 18, padding: 0, borderRadius: "50%", border: "none", background: "transparent", color: "#c0392b", cursor: "pointer", fontSize: 11, lineHeight: 1 };
                return (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ flex: 1, color: "var(--vtt-subtext, #666)" }}>Rolling ({ins.length})</span>
                      <button
                        style={{ fontSize: 12, padding: "2px 8px" }} disabled={!setup.people.length}
                        title={`Every player token on this map (${max} at most)`}
                        onClick={() => setChosen(setup.people.slice(0, max).map((p) => p.tokenId))}
                      >
                        Select all
                      </button>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {ins.map((p) => (
                        <span key={p.tokenId} style={chip}>
                          {p.name}
                          <button style={x} title={`Take ${p.name} out of this roll`} aria-label={`Remove ${p.name}`} onClick={() => setChosen((c) => c.filter((id) => id !== p.tokenId))}>✕</button>
                        </span>
                      ))}
                      {!ins.length && <span style={{ color: "var(--vtt-subtext, #777)" }}>{setup.people.length ? "Nobody chosen" : "No player tokens on this map."}</span>}
                    </div>
                    {outs.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {outs.map((p) => (
                          <button
                            key={p.tokenId} style={{ ...chip, padding: "2px 8px", opacity: 0.65, cursor: ins.length >= max ? "not-allowed" : "pointer", color: "inherit" }}
                            disabled={ins.length >= max} title={ins.length >= max ? `${max} at most` : `Put ${p.name} back in`}
                            onClick={() => setChosen((c) => [...c, p.tokenId])}
                          >
                            + {p.name}
                          </button>
                        ))}
                      </div>
                    )}
                    {ins.length < min && <div style={{ color: "#c0392b", fontSize: 12 }}>A group roll needs at least {min} characters.</div>}
                  </div>
                );
              })()}
              <button disabled={busy || chosen.length < (setup.min ?? 2)} onClick={start} style={{ fontWeight: 700, alignSelf: "flex-start" }}>
                Start group roll
              </button>
            </>
          )}
          {err && <div style={{ color: "#c0392b" }}>{err}</div>}
        </div>
      )}
    </div>
  );
}

// The die of the roll, as on the Dice panel buttons (D&D 5e: d20; other games: the chosen die)
function Die({ sides, size, spin }: { sides: number; size: string; spin?: boolean }) {
  return (
    <svg
      viewBox="0 0 200 200" aria-hidden
      style={{ width: size, height: size, display: "block", filter: "drop-shadow(0 1px 1px #0006)", ...(spin ? { animation: "vttGrSpin .7s linear infinite" } : {}) }}
      dangerouslySetInnerHTML={{ __html: DIE_SVG[sides] ?? DIE_SVG[20] ?? "" }}
    />
  );
}

const REVEAL_MS = 2300; // a new result waits for the 3D dice to land

export function GroupRollLayer({ isGm, meId }: { isGm: boolean; meId: string }) {
  const [gr, setGr] = useState<GroupRoll | null>(null);
  const [hidden, setHidden] = useState<string | null>(null); // a player closed this one on their screen
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState("");
  const seen = useRef<Record<string, number>>({}); // when each result arrived
  const [, tick] = useState(0);
  useEffect(() => {
    const onGr = (g: GroupRoll | null) => {
      setGr(g);
      setErr("");
      if (!g) seen.current = {};
    };
    const hello = () => socket.emit("groupRollHello", (g: GroupRoll | null) => {
      if (g && g.people) for (const p of g.people) if (p.total !== undefined) seen.current[`${g.id}:${p.tokenId}`] = 0; // already landed
      onGr(g && g.people ? g : null);
    });
    socket.on("groupRoll", onGr);
    socket.on("connect", hello);
    hello();
    return () => {
      socket.off("groupRoll", onGr);
      socket.off("connect", hello);
    };
  }, []);
  // new results: show them after the dice have landed
  useEffect(() => {
    if (!gr) return;
    let wait = 0;
    for (const p of gr.people) {
      const k = `${gr.id}:${p.tokenId}`;
      if (p.total !== undefined && seen.current[k] === undefined) seen.current[k] = Date.now();
      const left = (seen.current[k] ?? 0) + REVEAL_MS - Date.now();
      if (p.total !== undefined && left > 0) wait = Math.max(wait, left);
    }
    if (!wait) return;
    const t = window.setTimeout(() => tick((n) => n + 1), wait + 20);
    return () => window.clearTimeout(t);
  });
  if (!gr || hidden === gr.id) return null;
  const n = gr.people.length;
  const shownOf = (p: Person) => p.total !== undefined && (seen.current[`${gr.id}:${p.tokenId}`] ?? 0) + REVEAL_MS <= Date.now();
  const allShown = gr.people.every(shownOf);
  const roll = async (p: Person) => {
    setBusy((b) => ({ ...b, [p.tokenId]: true }));
    const r = await call<Reply>("groupRollRoll", { id: gr.id, tokenId: p.tokenId });
    setBusy((b) => ({ ...b, [p.tokenId]: false }));
    if (r.error) setErr(r.error);
  };
  const close = async () => {
    if (!isGm) return setHidden(gr.id);
    const r = await call<Reply>("groupRollClose");
    if (r.error) setErr(r.error);
  };
  const cardW = `min(112px, calc((100vw - 28px) / ${n}))`;
  const box: CSSProperties = {
    background: "#fff", color: "#111", fontFamily: "system-ui, sans-serif", textAlign: "center", lineHeight: 1.1, boxShadow: "0 2px 6px #0006",
  };
  const ok = gr.people.filter((p) => p.success).length;
  return (
    <div
      role="dialog" aria-label={gr.title}
      style={{ position: "fixed", top: 58, left: "50%", transform: "translateX(-50%)", zIndex: 150, maxWidth: "calc(100vw - 16px)", pointerEvents: "none" }}
    >
      <style>{`@keyframes vttGrIn{0%{transform:translateY(-16px);opacity:0}100%{transform:none;opacity:1}}
@keyframes vttGrPop{0%{transform:scale(.4)}70%{transform:scale(1.15)}100%{transform:scale(1)}}
@keyframes vttGrSpin{0%{transform:rotate(0)}100%{transform:rotate(360deg)}}
.vtt-gr-die{transition:transform .12s}.vtt-gr-die:hover:not(:disabled){transform:scale(1.08)}`}</style>
      <div style={{ pointerEvents: "auto", background: "#111", borderRadius: 10, overflow: "hidden", boxShadow: "0 10px 34px #000a", animation: "vttGrIn .25s ease-out", position: "relative" }}>
        <div style={{ ...box, boxShadow: "none", display: "flex", alignItems: "center", gap: 8, padding: "6px 8px 6px 12px", borderBottom: "2px solid #111", width: 0, minWidth: "100%", boxSizing: "border-box" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: "clamp(14px, 2.4vw, 20px)" }}>
            <div style={{ textTransform: "uppercase", fontWeight: 600, overflowWrap: "anywhere" }}>{gr.title}</div>
            <div>{gr.target}</div>
          </div>
          <button
          onClick={close} aria-label={isGm ? "End the group roll" : "Hide"} title={isGm ? "End the group roll (for everyone)" : "Hide it on my screen"}
          style={{ flex: "none", width: 26, height: 26, padding: 0, borderRadius: "50%", border: "1px solid #999", background: "#fff", cursor: "pointer", fontSize: 13, lineHeight: 1 }}
        >
          ✕
          </button>
        </div>
        <div style={{ display: "flex", position: "relative" }}>
          {gr.people.map((p) => {
            const mine = isGm || p.ownerId === meId;
            const shown = shownOf(p);
            const rolling = p.total !== undefined && !shown;
            const isInit = gr.mode === "initiative";
            const border = shown ? (isInit ? "#2980b9" : p.success ? "#27ae60" : "#c0392b") : "transparent";
            return (
              <div
                key={p.tokenId} title={p.name}
                style={{
                  width: cardW, aspectRatio: "1 / 2.1", position: "relative", flex: "none", borderRight: "2px solid #111",
                  background: p.image ? `#333 url("${p.image}") center top / cover no-repeat` : "linear-gradient(#556, #223)",
                }}
              >
                {!p.image && (
                  <span style={{ position: "absolute", top: "28%", left: 0, right: 0, textAlign: "center", fontSize: 40, fontWeight: 700, color: "#fff8" }}>
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span style={{ position: "absolute", top: 0, left: 0, right: 0, padding: "3px 4px", fontSize: 11, color: "#fff", background: "linear-gradient(#000a, #0000)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {p.name}
                </span>
                <div style={{ position: "absolute", left: "8%", right: "8%", bottom: 10, display: "flex", justifyContent: "center" }}>
                  {shown ? (
                    <div
                      aria-label={`${p.name}: ${p.total}${isInit ? "" : p.success ? " success" : " fail"}`}
                      style={{ ...box, width: "100%", padding: "7px 0", fontSize: "clamp(14px, 3.6vw, 22px)", fontWeight: 700, border: `3px solid ${border}`, color: isInit ? "#1f4e79" : p.success ? "#1e8449" : "#a93226", animation: "vttGrPop .35s ease-out" }}
                    >
                      {p.total}
                    </div>
                  ) : rolling ? (
                    <div style={{ display: "flex", justifyContent: "center", width: "100%" }}><Die sides={gr.sides} size="clamp(30px, 7vw, 46px)" spin /></div>
                  ) : mine ? (
                    <button
                      onClick={() => roll(p)} disabled={!!busy[p.tokenId]} aria-label={`Roll for ${p.name}`} title={`Roll d${gr.sides} for ${p.name}`}
                      className="vtt-gr-die"
                      style={{
                        ...box, width: "min(100%, 64px)", padding: "4px 0 3px", border: "1px solid #c9b48a", borderRadius: 8, cursor: "pointer",
                        display: "flex", flexDirection: "column", alignItems: "center", gap: 1, background: "#fffaf0",
                      }}
                    >
                      <Die sides={gr.sides} size="clamp(26px, 6vw, 40px)" />
                      <span style={{ fontSize: "clamp(9px, 2.2vw, 12px)", fontWeight: 700 }}>D{gr.sides}</span>
                    </button>
                  ) : (
                    <div style={{ ...box, width: "100%", padding: "8px 0", fontSize: "clamp(11px, 2.6vw, 14px)", background: "#fffc", color: "#555" }} title="Waiting for this player">⏳</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {(err || (gr.done && allShown)) && (
          <div style={{ background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", padding: "6px 10px", fontSize: 13, textAlign: "center" }}>
            {err ? <span style={{ color: "#c0392b" }}>{err}</span> : gr.mode === "initiative" ? (
              <b>Turn order: {[...gr.people].sort((a, b) => (b.total ?? 0) - (a.total ?? 0)).map((p) => `${p.name} ${p.total}`).join(", ")}</b>
            ) : (
              <b>
                {ok} of {n} {gr.mode === "save" ? "saved" : "succeeded"}
                {gr.mode === "check" || gr.mode === "skill" ? (ok * 2 >= n ? " - the group succeeds" : " - the group fails") : ""}
              </b>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
