import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { enterRoomSession, signOut, socket } from "./socket";
import ChangePassword from "./ChangePassword";
import type { RoomRow, RoomsPayload, Tier } from "./types";

// "My rooms": the page a GM lands on after signing in. Every room is its own table (maps, tokens, sheets, library,
// chat, players) with its own link; the GM's storage is shared by all rooms. Server: index.ts registerRoomHandlers.
type Res = { ok?: boolean; error?: string; id?: string; session?: string } & Partial<RoomsPayload>;
const call = (ev: string, payload?: unknown): Promise<Res> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
    const done = (r: Res) => { window.clearTimeout(t); resolve(r ?? {}); };
    if (payload === undefined) socket.emit(ev, done);
    else socket.emit(ev, payload, done);
  });

const TIER_NAMES: Record<Tier, string> = { free: "Free", basic: "Basic", pro: "Pro", master: "Master" };
const BROWN = "#4A2A12";
const MAP_COLORS = ["#4E86C4", "#B9714A", "#6E5AA8", "#5E8A63", "#3F9A9A", "#A85A7A", "#7A8A3E", "#C08A2E"];
const colorOf = (id: string) => MAP_COLORS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % MAP_COLORS.length];
const mb = (b: number) => (b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const day = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");
export const roomLink = (id: string) => `${window.location.origin}/?room=${id}`;

const CSS = `
.gr-rooms{position:fixed;inset:0;overflow:auto;font-family:Nunito,"Trebuchet MS","Segoe UI",system-ui,sans-serif;color:${BROWN};
  background:linear-gradient(rgba(24,36,64,.42),rgba(24,36,64,.58)),#2c4a72 url("/LoginpageScreen.png") center / cover no-repeat}
.gr-rooms h1,.gr-rooms h2,.gr-fred{font-family:Fredoka,Nunito,"Trebuchet MS",sans-serif}
.gr-panel{background:#FFF6E6;border:3px solid #F2B35A;border-radius:24px;box-shadow:0 8px 0 rgba(120,60,10,.22)}
.gr-map{background-image:linear-gradient(rgba(255,255,255,.18) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.18) 1px,transparent 1px);background-size:22px 22px}
.gr-pill{font-size:12px;font-weight:800;padding:5px 10px;border-radius:999px;display:inline-flex;align-items:center;gap:6px}
.gr-orange{border:0;cursor:pointer;color:#fff;font-weight:800;font-family:inherit;background:linear-gradient(#FFA93A,#F27A0C);box-shadow:0 4px 0 #B8560A;border-radius:999px;display:flex;align-items:center;justify-content:center;gap:8px}
.gr-orange:disabled{opacity:.6;cursor:default}
.gr-orange:active:not(:disabled){transform:translateY(2px);box-shadow:0 2px 0 #B8560A}
.gr-round{cursor:pointer;width:44px;height:44px;border-radius:50%;border:2px solid #E9CFA4;background:#FFF6E6;display:flex;align-items:center;justify-content:center;flex:none}
.gr-in{height:46px;box-sizing:border-box;padding:0 16px;border:2px solid #E9CFA4;border-radius:999px;background:#FFFDF8;font:inherit;font-size:15px;color:${BROWN};width:100%}
.gr-in:focus{outline:none;border-color:#F27A0C;box-shadow:0 0 0 3px #f8a53a44}
.gr-tab{cursor:pointer;font:inherit;font-weight:700;font-size:14px;height:38px;padding:0 16px;border-radius:999px;border:2px solid #E9CFA4;background:#FFFDF8;color:#6B4A2E}
.gr-tab[aria-selected=true]{font-weight:800;border-color:#F2B35A;background:#FFE2B0;color:#7A3E0C}
.gr-link{background:none;border:0;padding:0;font:inherit;color:#1F5FB0;cursor:pointer;text-decoration:underline}
`;

const Plus = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);
const LinkIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7A3E0C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
);
const Dots = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="#7A3E0C" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
);
const Warn = () => <span aria-hidden="true">⚠</span>;

export default function RoomsScreen({ initial }: { initial: RoomsPayload }) {
  const [data, setData] = useState<RoomsPayload>(initial);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "live" | "nopw">("all");
  const [name, setName] = useState("");
  const [engine, setEngine] = useState(initial.engines.find((e) => e.id === "dnd5e")?.id ?? initial.engines[0]?.id ?? "default");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  const [settings, setSettings] = useState<RoomRow | null>(null);
  const [pwOpen, setPwOpen] = useState(false);

  useEffect(() => {
    const on = (p: RoomsPayload) => setData(p);
    socket.on("gmRooms", on);
    return () => { socket.off("gmRooms", on); };
  }, []);
  useEffect(() => setData(initial), [initial]);
  // the settings pop-up follows the list
  useEffect(() => { if (settings) setSettings(data.rooms.find((r) => r.id === settings.id) ?? null); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const enter = async (r: RoomRow) => {
    setBusy(r.id);
    setErr("");
    const res = await call("roomEnter", { id: r.id });
    setBusy("");
    if (res.error || !res.session) return setErr(res.error ?? "Could not open the room");
    enterRoomSession(res.session);
  };
  const create = async () => {
    setBusy("create");
    setErr("");
    const res = await call("roomCreate", { name, engine, password: pw });
    setBusy("");
    if (res.error) return setErr(res.error);
    setName("");
    setPw("");
  };
  const copy = (r: RoomRow) => {
    navigator.clipboard?.writeText(roomLink(r.id)).catch(() => {});
    setCopied(r.id);
    window.setTimeout(() => setCopied((c) => (c === r.id ? "" : c)), 1800);
  };

  const term = q.trim().toLowerCase();
  const shown = useMemo(
    () => data.rooms
      .filter((r) => (filter === "live" ? r.online > 0 : filter === "nopw" ? !r.hasPassword : true))
      .filter((r) => !term || r.name.toLowerCase().includes(term) || r.engineName.toLowerCase().includes(term)),
    [data, filter, term],
  );
  const live = data.rooms.filter((r) => r.online > 0).length;
  const nopw = data.rooms.filter((r) => !r.hasPassword).length;
  const initials = data.me.name.slice(0, 2).toUpperCase();
  const full = data.usedBytes >= data.storageMb * 1024 * 1024;

  return (
    <div className="gr-rooms">
      <style>{CSS}</style>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@500;600;700;800&display=swap" />
      <div style={{ minHeight: "100%", boxSizing: "border-box", padding: "20px 24px 48px", display: "flex", flexDirection: "column", gap: 22 }}>
        {/* ---------- header ---------- */}
        <header className="gr-panel" style={{ maxWidth: 1340, width: "100%", margin: "0 auto", boxSizing: "border-box", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 24px", padding: "12px 20px", borderRadius: 20, boxShadow: "0 6px 0 rgba(120,60,10,.25)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <svg width="30" height="24" viewBox="0 0 30 24" aria-hidden="true"><path d="M3 20 L5 6 L11 12 L15 3 L19 12 L25 6 L27 20 Z" fill="#FFC531" stroke="#7A3E0C" strokeWidth="2" strokeLinejoin="round" /></svg>
            <span className="gr-fred" style={{ fontWeight: 700, fontSize: 30, color: "#F59A1B", letterSpacing: 0.5, textShadow: "2px 2px 0 #5A2E0A" }}>Groupies</span>
          </div>
          <span style={{ fontWeight: 800, fontSize: 15, padding: "10px 16px", borderRadius: 999, background: "#FFE2B0", color: "#7A3E0C" }}>Game rooms</span>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <span
              title="Pictures of all your rooms together"
              style={{ fontSize: 13, fontWeight: 800, color: full ? "#a93226" : "#1F5FB0", background: full ? "#fdecea" : "#E3EEFB", border: `2px solid ${full ? "#e6a39b" : "#9DBFE8"}`, padding: "6px 12px", borderRadius: 999 }}
            >
              {TIER_NAMES[data.tier]} plan · {data.rooms.length} room{data.rooms.length === 1 ? "" : "s"} · storage {mb(data.usedBytes)} / {data.storageMb} MB
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span aria-hidden="true" className="gr-fred" style={{ width: 38, height: 38, borderRadius: "50%", background: "#2F6DB5", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600 }}>{initials}</span>
              <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.25 }}>
                <strong style={{ fontSize: 15 }}>{data.me.name}</strong>
                <span style={{ fontSize: 13, display: "flex", gap: 8 }}>
                  <button className="gr-link" onClick={() => setPwOpen(true)}>Password</button>
                  <button className="gr-link" onClick={signOut}>Sign out</button>
                </span>
              </div>
            </div>
          </div>
        </header>

        <main style={{ maxWidth: 1340, width: "100%", margin: "0 auto", display: "flex", flexWrap: "wrap", gap: 22, alignItems: "flex-start" }}>
          {/* ---------- the rooms ---------- */}
          <section aria-labelledby="rooms-h" className="gr-panel" style={{ flex: "999 1 620px", minWidth: 0, boxSizing: "border-box", padding: "26px 26px 30px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 14 }}>
              <div>
                <h1 id="rooms-h" style={{ margin: 0, fontWeight: 600, fontSize: 34 }}>Your game rooms</h1>
                <p style={{ margin: "4px 0 0", fontSize: 15, color: "#7A5A3E" }}>Each room has its own players, maps, characters, chat and link.</p>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, background: "#FFFDF8", border: "2px solid #E9CFA4", borderRadius: 999, padding: "0 14px", height: 44 }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8A6A4A" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
                  <input type="search" aria-label="Search rooms" placeholder="Search rooms" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, outline: 0, background: "transparent", font: "inherit", fontSize: 15, width: 170, color: BROWN }} />
                </label>
                <button className="gr-orange" style={{ height: 44, padding: "0 20px", fontSize: 16 }} onClick={() => document.getElementById("gr-new-name")?.focus()}>
                  <Plus /> New room
                </button>
              </div>
            </div>

            <div role="tablist" aria-label="Filter rooms" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "20px 0" }}>
              <button role="tab" className="gr-tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>All · {data.rooms.length}</button>
              <button role="tab" className="gr-tab" aria-selected={filter === "live"} onClick={() => setFilter("live")}>Live now · {live}</button>
              <button role="tab" className="gr-tab" aria-selected={filter === "nopw"} onClick={() => setFilter("nopw")}>No password · {nopw}</button>
            </div>
            {err && <div role="alert" style={{ color: "#a93226", fontWeight: 700, marginBottom: 12 }}>{err}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 18 }}>
              {shown.map((r) => {
                const isLive = r.online > 0;
                return (
                  <article key={r.id} style={{ display: "flex", flexDirection: "column", background: "#FFFDF8", border: "2px solid #EBCB97", borderRadius: 18, overflow: "hidden", boxShadow: "0 4px 0 rgba(120,60,10,.14)" }}>
                    <div className="gr-map" style={{ height: 104, display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: 10, boxSizing: "border-box", backgroundColor: colorOf(r.id) }}>
                      <span className="gr-pill" style={{ background: isLive ? "#E2F6EA" : "#F3EADB", color: isLive ? "#1D7A45" : "#6B4A2E" }}>
                        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: isLive ? "#1D7A45" : "#6B4A2E" }} />
                        {isLive ? `Live now · ${r.online}` : "Idle"}
                      </span>
                      <span className="gr-pill" style={{ background: "rgba(255,253,248,.92)", color: BROWN }}>{r.engineName}</span>
                    </div>
                    <div style={{ padding: "14px 16px 16px", display: "flex", flexDirection: "column", gap: 10, flexGrow: 1 }}>
                      <div>
                        <h2 style={{ margin: 0, fontWeight: 600, fontSize: 20 }}>{r.name}</h2>
                        <p style={{ margin: "2px 0 0", fontSize: 13.5, color: "#7A5A3E" }}>
                          Map: {r.mapName || "-"} · {r.maps} map{r.maps === 1 ? "" : "s"} · used {day(r.lastUsedAt || r.createdAt)}
                        </p>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 30 }}>
                        <div style={{ display: "flex" }}>
                          {r.players.slice(0, 6).map((p) => (
                            <span key={p.id} title={`${p.name}${p.online ? " (online)" : ""}`} style={{ width: 30, height: 30, marginRight: -8, borderRadius: "50%", border: `2px solid ${p.online ? "#2ecc71" : "#FFFDF8"}`, background: p.color, color: "#fff", fontSize: 12, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", textShadow: "0 1px 1px #0006" }}>
                              {p.name.slice(0, 1).toUpperCase()}
                            </span>
                          ))}
                        </div>
                        <span style={{ marginLeft: r.players.length ? 8 : 0, fontSize: 13.5, fontWeight: 700, color: "#6B4A2E" }}>
                          {r.players.length ? `${r.players.length} player${r.players.length === 1 ? "" : "s"}` : "No players yet"}
                        </span>
                      </div>
                      {!r.hasPassword && (
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#8a5a00", background: "#FFF3C4", border: "1.5px solid #E8C24A", borderRadius: 10, padding: "5px 8px" }}>
                          <Warn /> No password: anyone with the link can join.{" "}
                          <button className="gr-link" style={{ color: "#8a5a00" }} onClick={() => setSettings(r)}>Set one</button>
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 4 }}>
                        <button className="gr-orange" style={{ flexGrow: 1, height: 44, fontSize: 15 }} disabled={busy === r.id} onClick={() => enter(r)}>
                          {busy === r.id ? "Opening..." : r.id === data.lastRoomId ? "Continue" : "Enter room"}
                        </button>
                        <button className="gr-round" aria-label={`Copy the link of ${r.name}`} title={copied === r.id ? "Copied!" : "Copy the room link"} onClick={() => copy(r)}>
                          {copied === r.id ? <span style={{ color: "#1D7A45", fontWeight: 800 }}>✓</span> : <LinkIcon />}
                        </button>
                        <button className="gr-round" aria-label={`Settings of ${r.name}`} title="Room settings" onClick={() => setSettings(r)}><Dots /></button>
                      </div>
                    </div>
                  </article>
                );
              })}
              {!shown.length && data.rooms.length > 0 && <div style={{ color: "#7A5A3E" }}>No room matches.</div>}
              <button
                onClick={() => document.getElementById("gr-new-name")?.focus()}
                style={{ minHeight: 280, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, cursor: "pointer", font: "inherit", border: "3px dashed #E0B271", borderRadius: 18, background: "rgba(255,226,176,.35)", color: "#7A3E0C" }}
              >
                <span aria-hidden="true" className="gr-orange" style={{ width: 56, height: 56, borderRadius: "50%", boxShadow: "0 3px 0 #B8560A" }}><Plus size={26} /></span>
                <span className="gr-fred" style={{ fontWeight: 600, fontSize: 19 }}>Create a new room</span>
                <span style={{ fontSize: 13.5, color: "#7A5A3E", textAlign: "center", maxWidth: 200 }}>Run another campaign or a one-shot side by side</span>
              </button>
            </div>
          </section>

          {/* ---------- a new room ---------- */}
          <aside aria-labelledby="create-h" className="gr-panel" style={{ flex: "1 1 340px", maxWidth: 440, minWidth: 0, boxSizing: "border-box", position: "relative", marginTop: 34, padding: "46px 24px 24px" }}>
            <div aria-hidden="true" style={{ position: "absolute", top: -34, left: "50%", marginLeft: -34, width: 68, height: 68 }}>
              <svg width="68" height="68" viewBox="0 0 68 68"><polygon points="34,3 61,18.5 61,49.5 34,65 7,49.5 7,18.5" fill="#2F6DB5" stroke="#173F73" strokeWidth="3" /><polygon points="34,14 52,44 16,44" fill="none" stroke="#9CC4F0" strokeWidth="2" /><text x="34" y="39" textAnchor="middle" fontFamily="Fredoka,sans-serif" fontWeight="600" fontSize="16" fill="#fff">20</text></svg>
            </div>
            <h2 id="create-h" style={{ margin: 0, textAlign: "center", fontWeight: 600, fontSize: 28 }}>Open a new table</h2>
            <p style={{ margin: "4px 0 18px", textAlign: "center", fontSize: 14.5, color: "#7A5A3E" }}>Set up a room, then share its link.</p>
            <form
              onSubmit={(e: { preventDefault: () => void }) => { e.preventDefault(); if (!busy) create(); }}
              style={{ display: "flex", flexDirection: "column", gap: 14, borderTop: "2px solid #EBD3AC", paddingTop: 18 }}
            >
              <label style={{ display: "flex", flexDirection: "column", gap: 6, fontWeight: 800, fontSize: 14 }}>
                Room name
                <input id="gr-new-name" className="gr-in" maxLength={40} placeholder="e.g. The Drowned Crown" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6, fontWeight: 800, fontSize: 14 }}>
                Game system
                <select className="gr-in" value={engine} onChange={(e) => setEngine(e.target.value)} style={{ padding: "0 14px" }}>
                  {data.engines.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6, fontWeight: 800, fontSize: 14 }}>
                Room password <span style={{ fontWeight: 600, fontSize: 12.5, color: "#7A5A3E" }}>One password for all players (you go in without it)</span>
                <span style={{ position: "relative", display: "block" }}>
                  <input className="gr-in" type={showPw ? "text" : "password"} autoComplete="new-password" placeholder="Optional, 4+ characters" value={pw} onChange={(e) => setPw(e.target.value)} style={{ paddingRight: 56 }} />
                  <button type="button" className="gr-link" onClick={() => setShowPw((v) => !v)} style={{ position: "absolute", right: 16, top: 13, fontSize: 13 }}>{showPw ? "Hide" : "Show"}</button>
                </span>
              </label>
              {!pw && (
                <div style={{ fontSize: 13, fontWeight: 700, color: "#8a5a00", background: "#FFF3C4", border: "1.5px solid #E8C24A", borderRadius: 12, padding: "8px 10px" }}>
                  <Warn /> Without a password, anyone who gets the room link can join.
                </div>
              )}
              <button type="submit" className="gr-orange" disabled={busy === "create" || !name.trim()} style={{ marginTop: 4, height: 52, fontSize: 18 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="#fff" /><circle cx="8" cy="8" r="1.7" fill="#F27A0C" /><circle cx="16" cy="16" r="1.7" fill="#F27A0C" /><circle cx="12" cy="12" r="1.7" fill="#F27A0C" /></svg>
                {busy === "create" ? "Creating..." : "Create room"}
              </button>
              <p style={{ margin: 0, textAlign: "center", fontSize: 13, color: "#7A5A3E" }}>Players join for free with the room's link. Storage is shared by all your rooms.</p>
            </form>
          </aside>
        </main>
      </div>
      {settings && <RoomSettings room={settings} onClose={() => setSettings(null)} onCopy={() => copy(settings)} copied={copied === settings.id} />}
      {pwOpen && <ChangePassword onClose={() => setPwOpen(false)} />}
    </div>
  );
}

// Room settings: name, link, password (set / change / remove), delete
export function RoomSettings({ room, onClose, onCopy, copied }: { room: RoomRow; onClose: () => void; onCopy: () => void; copied: boolean }) {
  const [name, setName] = useState(room.name);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [del, setDel] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (ev: string, payload: unknown, ok: string) => {
    setBusy(true);
    setMsg({});
    const r = await call(ev, payload);
    setBusy(false);
    if (r.error) setMsg({ err: r.error });
    else setMsg({ ok });
    return !r.error;
  };
  const box: CSSProperties = { borderTop: "2px solid #EBD3AC", paddingTop: 12, marginTop: 12, display: "flex", flexDirection: "column", gap: 8 };
  return (
    <div role="dialog" aria-modal="true" aria-label={`Settings of ${room.name}`} onPointerDown={(e: { target: unknown; currentTarget: unknown }) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 50, background: "#0008", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div className="gr-panel" style={{ width: 440, maxWidth: "100%", maxHeight: "calc(100vh - 24px)", overflowY: "auto", boxSizing: "border-box", padding: 22 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h2 style={{ margin: 0, flex: 1, fontWeight: 600, fontSize: 24 }}>Room settings</h2>
          <button className="gr-round" style={{ width: 36, height: 36 }} aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <div style={{ fontSize: 13, color: "#7A5A3E", marginTop: 2 }}>{room.engineName} · {room.players.length} players · {room.maps} maps · pictures {mb(room.storage)}</div>

        <div style={box}>
          <b>Name</b>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="gr-in" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="gr-orange" style={{ padding: "0 16px", height: 46 }} disabled={busy || !name.trim() || name === room.name} onClick={() => run("roomRename", { id: room.id, name }, "Name saved")}>Save</button>
          </div>
        </div>

        <div style={box}>
          <b>Room link</b>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="gr-in" readOnly value={roomLink(room.id)} onFocus={(e: { target: HTMLInputElement }) => e.target.select()} style={{ fontSize: 13 }} />
            <button className="gr-round" style={{ width: 46, height: 46 }} aria-label="Copy the room link" onClick={onCopy}>{copied ? "✓" : <LinkIcon />}</button>
          </div>
        </div>

        <div style={box}>
          <b>Password {room.hasPassword ? <span style={{ color: "#1D7A45" }}>· on</span> : <span style={{ color: "#a93226" }}>· none</span>}</b>
          {!room.hasPassword && (
            <div style={{ fontSize: 13, fontWeight: 700, color: "#8a5a00", background: "#FFF3C4", border: "1.5px solid #E8C24A", borderRadius: 12, padding: "8px 10px" }}>
              <Warn /> Anyone who has the room link can join this room.
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <input className="gr-in" type="text" autoComplete="off" placeholder={room.hasPassword ? "New password (replaces the old one)" : "Password, 4+ characters"} value={pw} onChange={(e) => setPw(e.target.value)} />
            <button className="gr-orange" style={{ padding: "0 16px", height: 46, whiteSpace: "nowrap" }} disabled={busy || pw.length < 4}
              onClick={async () => { if (await run("roomSetPassword", { id: room.id, password: pw }, room.hasPassword ? "New password saved: send it to your players" : "Password saved: send it to your players")) setPw(""); }}>
              {room.hasPassword ? "Change" : "Set"}
            </button>
          </div>
          {room.hasPassword && (
            <button className="gr-link" style={{ alignSelf: "flex-start", color: "#a93226" }} disabled={busy}
              onClick={() => { if (window.confirm("Remove the password? Anyone with the room link will be able to join.")) run("roomSetPassword", { id: room.id, password: null }, "Password removed"); }}>
              Remove the password
            </button>
          )}
          <div style={{ fontSize: 12.5, color: "#7A5A3E" }}>Players who already joined stay in; the password is asked when someone joins or signs in from a new browser.</div>
        </div>

        <div style={box}>
          <b style={{ color: "#a93226" }}>Delete this room</b>
          <div style={{ fontSize: 12.5, color: "#7A5A3E" }}>Its maps, tokens, characters, chat, players and pictures are deleted. Type the room name to confirm.</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="gr-in" placeholder={room.name} value={del} onChange={(e) => setDel(e.target.value)} />
            <button style={{ padding: "0 14px", height: 46, borderRadius: 999, border: "2px solid #c0392b", background: "#fff", color: "#c0392b", fontWeight: 800, cursor: "pointer", font: "inherit" }}
              disabled={busy || del !== room.name}
              onClick={async () => { if (await run("roomDelete", { id: room.id, confirm: del }, "Room deleted")) onClose(); }}>
              Delete
            </button>
          </div>
        </div>
        {msg.err && <div role="alert" style={{ color: "#a93226", fontWeight: 700, marginTop: 10 }}>{msg.err}</div>}
        {msg.ok && <div style={{ color: "#1D7A45", fontWeight: 700, marginTop: 10 }}>{msg.ok}</div>}
      </div>
    </div>
  );
}
