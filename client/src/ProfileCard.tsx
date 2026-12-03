import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { socket } from "./socket";

// Profile cards (batch 85, server: profileCard.ts). The look follows the design "Player Profile Card":
// a blue stats panel on the left (name, level, class, HP bar, the six ability scores), the picture on a red side.
// Batch 86: a sheet no player plays (an NPC or monster) is a "CREATURE PROFILE": no red and blue, a 70% black
// see-through background that blurs the map behind it. Ability boxes: the full name on top, a big score, and the
// modifier at the bottom right.
// Batch 87: the GM can tick "Show the backstory" (on by default): the card then shows the sheet's Backstory text
// in place of level, class, HP and the ability scores. A sheet with no backstory shows its stats.
//   ProfileCardButton (the 🪪 button on a character sheet): asks "everyone or only me?", then shows the card.
//   ProfileCardLayer (in Game, everyone): shows a card someone showed to the whole table.
// The card sits in the same kind of pop-up as group rolls: a frame at the top middle of the screen with a title bar
// and a ✕ that hides it on your own screen.
export type ProfileCard = {
  id: string; sheetId: string; name: string; system: string;
  level: number | null; className: string; subclass: string; ancestry: string; ac: number | null;
  hp: number | null; hpMax: number | null;
  abilities: { abbr: string; name: string; score: number; mod: string }[];
  summary: string; image: string; imageFrom: "sheet" | "token" | "none";
  backstory?: string; creature?: boolean; by: string; shared: boolean;
};
type Reply = { ok?: boolean; error?: string; card?: ProfileCard };

const call = (payload: unknown): Promise<Reply> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
    socket.emit("profileCard", payload, (r: Reply) => { window.clearTimeout(t); resolve(r ?? {}); });
  });

const INK = "#0D0A12", GOLD = "#F2C14E", PANEL = "#1F2A86", SIDE = "#B3122E", MUTED = "rgba(255,255,255,0.78)";
const DISPLAY = "Anton, Impact, 'Arial Narrow', sans-serif";
const BODY = "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif";
const W = 1280, H = 720; // the card is drawn at this size, then scaled to the screen

function useFonts() {
  useEffect(() => {
    if (document.getElementById("vtt-profile-fonts")) return;
    const l = document.createElement("link");
    l.id = "vtt-profile-fonts";
    l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@500;600;700&display=swap";
    document.head.appendChild(l);
  }, []);
}
function useWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return w;
}

// ---------- the card itself (1280 x 720) ----------
function Card({ c }: { c: ProfileCard }) {
  const abs: CSSProperties = { position: "absolute" };
  const npc = !!c.creature; // creature: no colours, the see-through black of the frame shows (blurred map)
  const max = c.hpMax && c.hpMax > 0 ? c.hpMax : null;
  const ratio = c.hp !== null && max ? Math.max(0, Math.min(1, c.hp / max)) : null;
  const hpColor = ratio === null ? "#6FE3FF" : ratio > 0.5 ? "#6FE3FF" : ratio > 0.25 ? GOLD : "#FF5A6E";
  const source = c.imageFrom === "sheet" ? "SHEET" : c.imageFrom === "token" ? "TOKEN" : "NONE";
  const sub = [c.subclass, c.ancestry].filter(Boolean).join(" · ");
  return (
    <div style={{ position: "relative", width: W, height: H, overflow: "hidden", background: npc ? "transparent" : INK, fontFamily: BODY, color: "#fff" }}>
      {/* right: the red picture side (creature: only the stripes) */}
      <div style={{ ...abs, top: 0, right: 0, bottom: 0, width: 800, background: npc ? "rgba(255,255,255,0.04)" : SIDE, clipPath: "polygon(14% 0, 100% 0, 100% 100%, 0 100%)" }} />
      <div style={{ ...abs, top: 0, right: 0, bottom: 0, width: 800, clipPath: "polygon(14% 0, 100% 0, 100% 100%, 0 100%)", background: "repeating-linear-gradient(115deg, rgba(0,0,0,0.16) 0 2px, transparent 2px 22px)" }} />
      <div style={{ ...abs, top: -120, right: -140, width: 720, height: 720, borderRadius: "50%", background: npc ? "rgba(255,255,255,0.04)" : "rgba(13,10,18,0.28)" }} />
      <div style={{ ...abs, top: 470, right: 0, width: 640, height: 120, background: npc ? "rgba(0,0,0,0.45)" : INK, transform: "skewY(-12deg)", transformOrigin: "right" }} />

      {c.imageFrom === "sheet" && (
        <img src={c.image} alt={c.name} draggable={false} style={{ ...abs, right: 30, bottom: -36, height: 780, width: 600, objectFit: "contain", filter: "drop-shadow(-14px 10px 0 rgba(13,10,18,0.55))" }} />
      )}
      {c.imageFrom === "token" && (
        <div style={{ ...abs, top: 140, right: 150, width: 420, height: 420, borderRadius: "50%", background: INK, padding: 10, boxSizing: "border-box" }}>
          <div style={{ width: "100%", height: "100%", borderRadius: "50%", border: `6px solid ${GOLD}`, boxSizing: "border-box", overflow: "hidden", background: "#FFF3DD" }}>
            <img src={c.image} alt={c.name} draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 20%" }} />
          </div>
        </div>
      )}
      {c.imageFrom === "none" && (
        <div style={{ ...abs, top: 160, right: 170, width: 380, height: 380, borderRadius: "50%", border: "4px dashed rgba(255,255,255,0.75)", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", fontSize: 26, fontWeight: 700, letterSpacing: "0.08em" }}>
          NO PORTRAIT<br />OR TOKEN
        </div>
      )}

      {/* where the picture comes from */}
      <div style={{ ...abs, top: 28, right: 36, display: "flex", transform: "skewX(-12deg)" }}>
        <div style={{ background: "#fff", color: INK, padding: "6px 14px", fontSize: 18, fontWeight: 700, letterSpacing: "0.12em" }}>PORTRAIT</div>
        <div style={{ background: INK, color: "#fff", padding: "6px 16px", fontSize: 18, fontWeight: 700, letterSpacing: "0.12em", border: "2px solid #fff" }}>{source}</div>
      </div>

      {/* left: the blue stats panel */}
      <div style={{ ...abs, top: 28, left: 28, width: 620, height: 664, clipPath: "polygon(0 0, 100% 0, 91% 100%, 0 100%)" }}>
        <div style={{ ...abs, inset: 0, background: npc ? "rgba(255,255,255,0.07)" : PANEL, opacity: npc ? 1 : 0.94 }} />
        <div style={{ ...abs, inset: 0, background: "repeating-linear-gradient(115deg, rgba(255,255,255,0.04) 0 2px, transparent 2px 16px)" }} />
        <div style={{ position: "relative", padding: "32px 76px 32px 34px", display: "flex", flexDirection: "column", gap: 16, boxSizing: "border-box" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ background: INK, color: GOLD, padding: "3px 12px", fontSize: 16, fontWeight: 700, letterSpacing: "0.2em", transform: "skewX(-12deg)" }}>{npc ? "CREATURE PROFILE" : "PLAYER PROFILE"}</span>
            <span style={{ fontSize: 16, fontWeight: 600, letterSpacing: "0.14em", color: MUTED, textTransform: "uppercase" }}>{c.system}</span>
          </div>

          <div style={{ background: INK, padding: "8px 22px 10px", transform: "skewX(-8deg)", alignSelf: "flex-start", maxWidth: "100%", boxSizing: "border-box" }}>
            <div style={{ transform: "skewX(8deg)", fontFamily: DISPLAY, fontSize: c.name.length > 22 ? 38 : 50, lineHeight: 1.05, letterSpacing: "0.01em", overflowWrap: "anywhere" }}>{c.name}</div>
          </div>

          {c.backstory ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
              <span style={{ fontSize: 16, fontWeight: 700, letterSpacing: "0.2em", color: GOLD }}>BACKSTORY</span>
              <div style={{ fontSize: c.backstory.length > 900 ? 20 : 24, fontWeight: 500, lineHeight: 1.35, whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 430, overflowY: "auto", paddingRight: 8 }}>{c.backstory}</div>
            </div>
          ) : c.level !== null || c.className ? (
            <div style={{ display: "flex", alignItems: "flex-end", gap: 22 }}>
              {c.level !== null && (
                <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <span style={{ fontFamily: DISPLAY, fontSize: 34, fontStyle: "italic" }}>LV.</span>
                  <span style={{ fontFamily: DISPLAY, fontSize: 92, lineHeight: 0.9 }}>{c.level}</span>
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 6, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: "0.2em", color: MUTED }}>CLASS</span>
                <span style={{ fontFamily: DISPLAY, fontSize: 34, lineHeight: 1, textTransform: "uppercase", overflowWrap: "anywhere" }}>{c.className || "—"}</span>
                {sub && <span style={{ fontSize: 22, fontWeight: 700, color: GOLD, letterSpacing: "0.04em" }}>{sub}</span>}
              </div>
            </div>
          ) : (
            c.summary && <div style={{ fontSize: 26, fontWeight: 600, color: GOLD }}>{c.summary}</div>
          )}

          {!c.backstory && c.hp !== null && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
                <span style={{ fontFamily: DISPLAY, fontSize: 26, color: "#6FE3FF", fontStyle: "italic" }}>HP</span>
                <span style={{ fontFamily: DISPLAY, fontSize: 36, lineHeight: 1 }}>{c.hp}</span>
                {max !== null && <span style={{ fontFamily: DISPLAY, fontSize: 24, color: MUTED }}>/ {max}</span>}
                {c.ac !== null && (
                  <span style={{ marginLeft: "auto", display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span style={{ fontFamily: DISPLAY, fontSize: 26, color: GOLD, fontStyle: "italic" }}>AC</span>
                    <span style={{ fontFamily: DISPLAY, fontSize: 36, lineHeight: 1 }}>{c.ac}</span>
                  </span>
                )}
              </div>
              {ratio !== null && (
                <div style={{ height: 14, background: INK, transform: "skewX(-20deg)", padding: 3, boxSizing: "border-box" }}>
                  <div style={{ height: "100%", width: `${Math.round(ratio * 100)}%`, background: hpColor }} />
                </div>
              )}
            </div>
          )}

          {!c.backstory && c.abilities.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12, marginTop: 8, marginRight: -24 }}>
              {c.abilities.map((a) => (
                <div key={a.abbr} title={a.abbr} style={{ position: "relative", background: "rgba(13,10,18,0.55)", clipPath: "polygon(7% 0, 100% 0, 93% 100%, 0 100%)", padding: "10px 22px 12px 18px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: "0.05em", color: GOLD }}>{a.name}</span>
                  <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontFamily: DISPLAY, fontSize: 56, lineHeight: 1 }}>{a.score}</span>
                    <span style={{ background: "#fff", color: INK, fontFamily: DISPLAY, fontSize: 26, lineHeight: 1.15, padding: "0 8px", marginBottom: 2, marginLeft: "auto", transform: "skewX(-12deg)" }}>{a.mod}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- the pop-up (the same frame as group rolls) ----------
export function ProfileCardPopup({ card, onClose }: { card: ProfileCard; onClose: () => void }) {
  useFonts();
  const vw = useWidth();
  const w = Math.max(280, Math.min(960, vw - 16));
  const s = w / W;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-label={`Profile card of ${card.name}`} style={{ position: "fixed", top: 58, left: "50%", transform: "translateX(-50%)", zIndex: 151, maxWidth: "calc(100vw - 16px)" }}>
      <style>{"@keyframes vttPcIn{0%{transform:translateY(-16px);opacity:0}100%{transform:none;opacity:1}}"}</style>
      <div style={{ background: card.creature ? "rgba(0,0,0,0.7)" : "#111", backdropFilter: card.creature ? "blur(10px)" : undefined, WebkitBackdropFilter: card.creature ? "blur(10px)" : undefined, borderRadius: 10, overflow: "hidden", boxShadow: "0 10px 34px #000a", animation: "vttPcIn .25s ease-out" }}>
        <div style={{ background: "#fff", color: "#111", fontFamily: "system-ui, sans-serif", display: "flex", alignItems: "center", gap: 8, padding: "6px 8px 6px 12px", borderBottom: "2px solid #111" }}>
          <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
            <div style={{ textTransform: "uppercase", fontWeight: 600, fontSize: "clamp(14px, 2.4vw, 20px)", overflowWrap: "anywhere" }}>🪪 {card.name}</div>
            <div style={{ fontSize: 13, color: "#555" }}>{card.shared ? `Shown to everyone by ${card.by}` : "Only on your screen"}</div>
          </div>
          <button
            onClick={onClose} aria-label="Close the profile card" title="Close (on my screen)"
            style={{ flex: "none", width: 26, height: 26, padding: 0, borderRadius: "50%", border: "1px solid #999", background: "#fff", color: "#111", cursor: "pointer", fontSize: 13, lineHeight: 1 }}
          >
            ✕
          </button>
        </div>
        <div style={{ width: w, height: Math.round(H * s), overflow: "hidden" }}>
          <div style={{ width: W, height: H, transform: `scale(${s})`, transformOrigin: "0 0" }}>
            <Card c={card} />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Everyone (mounted once in Game): a card someone showed to the whole table
export function ProfileCardLayer() {
  const [card, setCard] = useState<ProfileCard | null>(null);
  useEffect(() => {
    const on = (c: ProfileCard) => setCard(c);
    socket.on("profileCard", on);
    return () => { socket.off("profileCard", on); };
  }, []);
  return card ? <ProfileCardPopup key={card.id} card={card} onClose={() => setCard(null)} /> : null;
}

// The 🪪 button on a character sheet. standalone: the sheet is in its own browser tab (no Game there), so a card
// shown to everyone is also shown here.
export function ProfileCardButton({ sheetId, name, style, standalone, isGm }: { sheetId: string; name: string; style: CSSProperties; standalone?: boolean; isGm?: boolean }) {
  const [ask, setAsk] = useState(false);
  const [story, setStory] = useState(true); // GM: show the backstory in place of the stats
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<ProfileCard | null>(null); // shown only on this screen
  const show = async (broadcast: boolean) => {
    setBusy(true);
    setErr("");
    const r = await call({ sheetId, broadcast, backstory: !!isGm && story });
    setBusy(false);
    if (r.error || !r.card) return setErr(r.error ?? "Could not make the card");
    setAsk(false);
    if (!broadcast || standalone) setMine(r.card); // a card for everyone comes back through ProfileCardLayer
  };
  const opt: CSSProperties = { padding: "8px 12px", borderRadius: 6, cursor: busy ? "wait" : "pointer", fontSize: 14, fontWeight: 600, border: "1px solid var(--vtt-border, #bbb)" };
  return (
    <>
      <button title="Show the profile card of this character" aria-label="Profile card" style={{ ...style, fontSize: 16 }} onClick={() => { setErr(""); setAsk(true); }}>
        🪪
      </button>
      {ask && createPortal(
        <div
          onClick={() => !busy && setAsk(false)}
          style={{ position: "fixed", inset: 0, zIndex: 152, background: "#0006", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}
        >
          <div
            role="dialog" aria-label="Show the profile card" onClick={(e: { stopPropagation: () => void }) => e.stopPropagation()}
            style={{ background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", borderRadius: 10, padding: "16px 18px", width: 340, maxWidth: "100%", boxShadow: "0 10px 34px #0008", fontFamily: "system-ui, sans-serif", display: "flex", flexDirection: "column", gap: 10 }}
          >
            <div style={{ fontSize: 16, fontWeight: 700 }}>🪪 Profile card of {name || "this character"}</div>
            <div style={{ fontSize: 14, color: "var(--vtt-subtext, #555)" }}>Show it to all players at the table, or only on your screen?</div>
            {isGm && (
              <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14, cursor: "pointer" }}>
                <input type="checkbox" checked={story} onChange={(e: { target: HTMLInputElement }) => setStory(e.target.checked)} style={{ marginTop: 2 }} />
                <span>
                  Show the backstory
                  <span style={{ display: "block", fontSize: 12, color: "var(--vtt-subtext, #666)" }}>Hides level, class, HP and ability scores. If the Backstory is empty, the stats show.</span>
                </span>
              </label>
            )}
            <button autoFocus disabled={busy} onClick={() => show(true)} style={{ ...opt, background: "#1F2A86", color: "#fff", borderColor: "#1F2A86" }}>
              📢 Show to everyone
            </button>
            <button disabled={busy} onClick={() => show(false)} style={{ ...opt, background: "transparent", color: "inherit" }}>
              Only me
            </button>
            {err && <div role="alert" style={{ color: "#c0392b", fontSize: 13 }}>{err}</div>}
            <button disabled={busy} onClick={() => setAsk(false)} style={{ ...opt, border: "none", background: "transparent", color: "var(--vtt-subtext, #666)", fontWeight: 400, padding: 4 }}>
              Cancel
            </button>
          </div>
        </div>,
        document.body,
      )}
      {mine && <ProfileCardPopup key={mine.id} card={mine} onClose={() => setMine(null)} />}
    </>
  );
}
