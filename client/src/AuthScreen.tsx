import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { enterRoomSession, getSession, reconnectWith, socket } from "./socket";
import { DIE_SVG } from "./diceArt";

// The sign-in screen: the Groupies picture (client/public/LoginpageScreen.png) fills the screen, the form sits in a
// cream card on the right with a d20 on top. Same card for "Create account" and for players opening a room link
// (/?room=<id>: the room password if it has one, then pick the name you had or choose a new one).
type TablePlayer = { id: string; name: string; online: boolean };
type Res = {
  ok?: boolean; error?: string; session?: string; needName?: boolean; needPassword?: boolean; gm?: boolean;
  campaign?: string; canCreate?: boolean; players?: TablePlayer[];
};

const BG = "/LoginpageScreen.png";
const BROWN = "#4a2a12";
const red: CSSProperties = { color: "#c0392b", fontSize: 14, margin: "8px 0 0", textAlign: "center" };
const note: CSSProperties = { fontSize: 12.5, color: "#7a6450", textAlign: "center", margin: "10px 0 0" };
const link: CSSProperties = { color: "#1f6fd1", fontWeight: 600, cursor: "pointer", background: "none", border: "none", padding: 0, font: "inherit" };

const CSS = `
.gr-auth{position:fixed;inset:0;overflow:auto;font-family:"Nunito","Trebuchet MS","Segoe UI",system-ui,sans-serif;color:${BROWN};
  background:#7fb7e0 url("${BG}") 30% top / cover no-repeat;display:flex;align-items:center;justify-content:flex-end;
  padding:24px max(24px,5vw);box-sizing:border-box}
.gr-card{position:relative;width:min(440px,100%);margin:56px 0 24px;padding:58px 34px 26px;box-sizing:border-box;
  background:linear-gradient(#fffaf0,#fbefd9);border-radius:30px;
  border:3px solid #e2b26a;box-shadow:0 0 0 6px #fff6e3,0 0 0 8px #d9a65c,0 18px 50px #0006;
  animation:grIn .45s ease-out}
.gr-card:before{content:"";position:absolute;inset:8px;border:1.5px dashed #e8c58d;border-radius:23px;pointer-events:none}
@keyframes grIn{0%{transform:translateY(18px);opacity:0}100%{transform:none;opacity:1}}
.gr-die{position:absolute;left:50%;top:-52px;transform:translateX(-50%);width:96px;height:96px;
  filter:hue-rotate(205deg) saturate(1.2) drop-shadow(0 4px 6px #0005)}
.gr-star{position:absolute;top:-6px;font-size:26px;color:#f4b43a;text-shadow:0 1px 0 #c27c12}
.gr-title{margin:0;text-align:center;font-size:30px;font-weight:800;letter-spacing:.2px;line-height:1.15}
.gr-sub{margin:4px 0 0;text-align:center;font-size:16px;color:#5b4632}
.gr-rule{height:1px;background:#e7cfa6;margin:16px 0 18px}
.gr-field{display:flex;align-items:center;gap:10px;margin:0 0 12px;padding:0 16px;height:52px;border-radius:26px;
  background:#fffdf8;border:1.5px solid #e3cfae;box-shadow:inset 0 1px 2px #0000000d}
.gr-field:focus-within{border-color:#f08a1c;box-shadow:0 0 0 3px #f8a53a33}
.gr-field input{flex:1;min-width:0;height:100%;border:none;outline:none;background:transparent;font:inherit;font-size:16px;color:${BROWN}}
.gr-field input::placeholder{color:#a08a72}
.gr-field input:-webkit-autofill{-webkit-box-shadow:0 0 0 40px #fffdf8 inset;-webkit-text-fill-color:${BROWN};caret-color:${BROWN}}
.gr-eye{border:none;background:none;padding:4px;cursor:pointer;color:#7a6450;display:flex}
.gr-btn{width:100%;height:54px;border:none;border-radius:27px;cursor:pointer;font:inherit;font-size:20px;font-weight:800;color:#fff;
  background:linear-gradient(#ffa62b,#f07c0c);box-shadow:0 4px 0 #c45f05,0 8px 16px #f07c0c55;display:flex;align-items:center;
  justify-content:center;gap:10px;margin-top:4px;text-shadow:0 1px 1px #0003}
.gr-btn:hover:not(:disabled){filter:brightness(1.05)}
.gr-btn:active:not(:disabled){transform:translateY(2px);box-shadow:0 2px 0 #c45f05}
.gr-btn:disabled{opacity:.65;cursor:wait}
.gr-choice{display:block;width:100%;text-align:left;padding:10px 16px;margin:0 0 8px;border-radius:22px;cursor:pointer;
  font:inherit;font-size:15px;color:${BROWN};background:#fffdf8;border:1.5px solid #e3cfae}
.gr-choice:hover:not(:disabled){border-color:#f08a1c}
.gr-label{font-weight:700;font-size:14px;margin:0 0 8px}
@media (max-width:820px){.gr-auth{justify-content:center;align-items:flex-end;background-position:12% top}
  .gr-card{padding:54px 22px 22px}.gr-title{font-size:25px}}
`;

const Icon = ({ d, color = "#7a5a3c", size = 20 }: { d: string; color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} fillRule="evenodd" aria-hidden><path d={d} /></svg>
);
const USER = "M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-4.4 0-9 2.2-9 5.5V22h18v-2.5c0-3.3-4.6-5.5-9-5.5z";
const LOCK = "M17 9V7A5 5 0 0 0 7 7v2H5v13h14V9h-2zm-8-2a3 3 0 0 1 6 0v2H9V7zm3 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4z";
const TABLE = "M3 6h18v3H3zm2 4h2v9H5zm12 0h2v9h-2zM3 4h18v1H3z";
const EYE = "M12 5C6.5 5 2.7 9.3 1.5 12c1.2 2.7 5 7 10.5 7s9.3-4.3 10.5-7C21.3 9.3 17.5 5 12 5zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm0-6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z";
const EYE_OFF = "M2 4.3 3.3 3 21 20.7 19.7 22l-3.1-3.1c-1.4.7-3 1.1-4.6 1.1C6.5 20 2.7 15.7 1.5 13c.7-1.6 2-3.6 4-5.2L2 4.3zM12 6c5.5 0 9.3 4.3 10.5 7-.5 1.2-1.4 2.6-2.7 3.9l-3.2-3.2A4 4 0 0 0 11.3 9L8.9 6.6C9.9 6.2 10.9 6 12 6z";
const DIE_ICON = "M12 2l8.66 5v10L12 22l-8.66-5V7zM8 8.5a1.3 1.3 0 1 0 0 .01zM16 8.5a1.3 1.3 0 1 0 0 .01zM12 12a1.3 1.3 0 1 0 0 .01zM8 15.5a1.3 1.3 0 1 0 0 .01zM16 15.5a1.3 1.3 0 1 0 0 .01z";

export function Card({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="gr-auth">
      <style>{CSS}</style>
      <div className="gr-card" role="main">
        <span className="gr-star" style={{ left: "calc(50% - 86px)" }} aria-hidden>✦</span>
        <svg className="gr-die" viewBox="0 0 200 200" aria-hidden dangerouslySetInnerHTML={{ __html: DIE_SVG[20] ?? "" }} />
        <span className="gr-star" style={{ left: "calc(50% + 62px)" }} aria-hidden>✦</span>
        <h1 className="gr-title">{title}</h1>
        <p className="gr-sub">{sub}</p>
        <div className="gr-rule" />
        {children}
      </div>
    </div>
  );
}

export default function AuthScreen({ joinCode, roomCode }: { joinCode: string | null; roomCode?: string | null }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [campaignName, setCampaignName] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [joinState, setJoinState] = useState<"checking" | "password" | "form" | "failed">("checking");
  const [roomPw, setRoomPw] = useState("");
  const [tableName, setTableName] = useState("");
  const [players, setPlayers] = useState<TablePlayer[]>([]);
  const [canCreate, setCanCreate] = useState(true);

  // Room link: in at once if this browser already belongs to the room (or is its GM); else the password, then a name
  const onRoom = (res: Res) => {
    setBusy(false);
    if (res.ok && res.session) {
      window.history.replaceState(null, "", "/");
      if (res.gm) enterRoomSession(res.session); // the GM: straight into their room
      else reconnectWith(res.session);
    } else if (res.needPassword) {
      setTableName(res.campaign ?? "");
      setError(res.error ?? "");
      setJoinState("password");
    } else if (res.needName) {
      setTableName(res.campaign ?? "");
      setPlayers(res.players ?? []);
      setCanCreate(res.canCreate !== false);
      setError("");
      setJoinState("form");
    } else {
      setError(res.error ?? "Something went wrong");
      if (joinState === "checking") setJoinState("failed");
    }
  };
  useEffect(() => {
    if (roomCode) socket.emit("joinRoom", { room: roomCode, session: getSession() }, onRoom);
    else if (joinCode) {
      setError("Invite links are no longer used. Ask your GM for the room link.");
      setJoinState("failed");
    }
  }, [roomCode, joinCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitPassword = () => {
    if (!roomPw) return setError("Type the room password");
    setBusy(true);
    setError("");
    socket.emit("joinRoom", { room: roomCode, password: roomPw }, onRoom);
  };

  const finish = (res: Res) => {
    setBusy(false);
    if (res.ok && res.session) {
      window.history.replaceState(null, "", "/");
      reconnectWith(res.session);
    } else if (res.needPassword) {
      setError(res.error ?? "Type the room password");
      setJoinState("password");
    } else {
      setError(res.error ?? "Something went wrong");
    }
  };

  const submitJoin = () => {
    if (!name.trim()) return setError("Enter a display name");
    setBusy(true);
    setError("");
    socket.emit("joinRoom", { room: roomCode, password: roomPw, name }, finish);
  };

  // Come back as a player who already joined this room
  const submitExisting = (playerId: string) => {
    setBusy(true);
    setError("");
    socket.emit("joinRoom", { room: roomCode, password: roomPw, playerId }, finish);
  };

  const submitGm = () => {
    setBusy(true);
    setError("");
    if (mode === "login") socket.emit("login", { username, password }, finish);
    else socket.emit("register", { username, password, campaignName }, finish);
  };

  // ---------- a player with a room link ----------
  if (roomCode || joinCode) {
    return (
      <Card title="Join the table!" sub={tableName ? `You are invited to ${tableName}` : "Your Virtual Tabletop Adventure Awaits"}>
        {joinState === "checking" && <p className="gr-sub">Checking the room link...</p>}
        {joinState === "failed" && <p style={red}>{error}</p>}
        {joinState === "password" && (
          <form onSubmit={(e: { preventDefault: () => void }) => { e.preventDefault(); if (!busy) submitPassword(); }}>
            <div className="gr-label">This room has a password. Your GM gave it to you.</div>
            <label className="gr-field">
              <Icon d={LOCK} />
              <input
                type={showPw ? "text" : "password"} placeholder="Room password" autoFocus autoComplete="off"
                value={roomPw} onChange={(e) => setRoomPw(e.target.value)}
              />
              <button type="button" className="gr-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide password" : "Show password"}>
                <Icon d={showPw ? EYE_OFF : EYE} />
              </button>
            </label>
            <button type="submit" className="gr-btn" disabled={busy}>
              <Icon d={DIE_ICON} color="#fff" size={22} /> Continue
            </button>
            {error && <p style={red}>{error}</p>}
          </form>
        )}
        {joinState === "form" && (
          <>
            {players.length > 0 && (
              <>
                <div className="gr-label">Already joined before? Pick your name:</div>
                {players.map((pl) => (
                  <button key={pl.id} className="gr-choice" disabled={busy} onClick={() => submitExisting(pl.id)}>
                    {pl.name}
                    {pl.online ? <span style={{ color: "#2e8b57", fontSize: 13 }}> · online now</span> : null}
                  </button>
                ))}
              </>
            )}
            {canCreate ? (
              <>
                <div className="gr-label" style={{ marginTop: players.length > 0 ? 12 : 0 }}>
                  {players.length > 0 ? "New here? Choose a display name:" : "Choose a display name:"}
                </div>
                <label className="gr-field">
                  <Icon d={USER} />
                  <input
                    placeholder="Display name" maxLength={20} value={name} autoFocus
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && submitJoin()}
                  />
                </label>
                <button className="gr-btn" disabled={busy} onClick={submitJoin}>
                  <Icon d={DIE_ICON} color="#fff" size={22} /> Join
                </button>
              </>
            ) : (
              <p style={note}>
                This link has no free places for new players.
                {players.length === 0 ? " Ask your GM for a new link." : " Pick your name above if you were here before."}
              </p>
            )}
            {error && <p style={red}>{error}</p>}
          </>
        )}
        <p style={note}>
          Game Masters: <a href="/" style={link}>sign in here</a>
        </p>
      </Card>
    );
  }

  // ---------- GM: sign in / create account ----------
  const login = mode === "login";
  return (
    <Card title={login ? "Welcome to Groupies!" : "Create a GM account"} sub="Your Virtual Tabletop Adventure Awaits">
      <form onSubmit={(e: { preventDefault: () => void }) => { e.preventDefault(); if (!busy) submitGm(); }}>
        <label className="gr-field">
          <Icon d={USER} />
          <input placeholder="Username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="gr-field">
          <Icon d={LOCK} />
          <input
            type={showPw ? "text" : "password"} placeholder={login ? "Password" : "Password (8+ characters)"}
            autoComplete={login ? "current-password" : "new-password"} value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button" className="gr-eye" onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? "Hide password" : "Show password"} title={showPw ? "Hide password" : "Show password"}
          >
            <Icon d={showPw ? EYE_OFF : EYE} />
          </button>
        </label>
        {!login && (
          <label className="gr-field">
            <Icon d={TABLE} />
            <input placeholder="Table name (optional)" maxLength={40} value={campaignName} onChange={(e) => setCampaignName(e.target.value)} />
          </label>
        )}
        <button type="submit" className="gr-btn" disabled={busy}>
          <Icon d={DIE_ICON} color="#fff" size={22} /> {login ? "Login" : "Create account"}
        </button>
      </form>
      {error && <p style={red}>{error}</p>}
      {!login && <p style={note}>New accounts are activated by the administrator after payment is confirmed.</p>}
      <p style={{ ...note, fontSize: 15, color: BROWN, marginTop: 16 }}>
        {login ? "Don't have an account? " : "Already have an account? "}
        <button
          type="button" style={link}
          onClick={() => { setError(""); setMode(login ? "register" : "login"); }}
        >
          {login ? "Sign Up" : "Sign In"}
        </button>
      </p>
      <p style={note}>Players: open the invite link your GM sent you.</p>
    </Card>
  );
}
