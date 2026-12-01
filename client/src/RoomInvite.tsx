import { useEffect, useState } from "react";
import { socket } from "./socket";

// GM, inside a room ("Room link & players" tab): the room's link to send to players, and its password.
// Players open the link, type the password (if the room has one) and pick or choose a name.
type Res = { ok?: boolean; error?: string };
export function RoomInvite({ roomId, hasPassword: initialPw }: { roomId: string; hasPassword: boolean }) {
  const [hasPassword, setHasPassword] = useState(initialPw);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/?room=${roomId}`;
  useEffect(() => {
    const on = (p: { id: string; hasPassword: boolean }) => { if (p.id === roomId) setHasPassword(p.hasPassword); };
    socket.on("roomInfo", on);
    return () => { socket.off("roomInfo", on); };
  }, [roomId]);
  const save = (password: string | null, ok: string) => {
    setMsg({});
    socket.emit("roomSetPassword", { id: roomId, password }, (r: Res) => {
      if (r?.error) return setMsg({ err: r.error });
      setMsg({ ok });
      setPw("");
    });
  };
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Room link</div>
      <div style={{ display: "flex", gap: 6 }}>
        <input readOnly value={link} onFocus={(e: { target: HTMLInputElement }) => e.target.select()} style={{ flex: 1, minWidth: 120 }} />
        <button onClick={() => { navigator.clipboard?.writeText(link).catch(() => {}); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}>
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <div style={{ fontWeight: 600, margin: "10px 0 4px" }}>
        Room password: {hasPassword ? <span style={{ color: "#1a7f37" }}>on</span> : <span style={{ color: "#c0392b" }}>none</span>}
      </div>
      {!hasPassword && (
        <div role="alert" style={{ fontSize: 13, fontWeight: 600, color: "#7a5000", background: "#fff3c4", border: "1px solid #e8c24a", borderRadius: 8, padding: "6px 8px", marginBottom: 6 }}>
          ⚠ This room has no password: anyone who has the link can join.
        </div>
      )}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input
          type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} style={{ flex: 1, minWidth: 120 }}
          placeholder={hasPassword ? "New password (replaces the old one)" : "Password, 4+ characters"}
        />
        <button disabled={pw.length < 4} onClick={() => save(pw, "Saved: send the new password to your players")}>{hasPassword ? "Change" : "Set"}</button>
        {hasPassword && (
          <button onClick={() => { if (window.confirm("Remove the password? Anyone with the room link will be able to join.")) save(null, "Password removed"); }}>
            Remove
          </button>
        )}
      </div>
      {msg.err && <div style={{ color: "#c0392b", fontSize: 13, marginTop: 4 }}>{msg.err}</div>}
      {msg.ok && <div style={{ color: "#1a7f37", fontSize: 13, marginTop: 4 }}>{msg.ok}</div>}
      <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)", marginTop: 4 }}>
        You go in without the password. Players who already joined stay in.
      </div>
    </div>
  );
}
