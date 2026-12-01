import { useEffect, useState } from "react";
import { socket } from "./socket";

// Safety-tool alerts (a player turned on ‼️ ⚠️ or ⛔️ on their token): bubbles at the top of the screen.
// ‼️ "request attention" goes to everyone, ⚠️ / ⛔️ "request stop the game" to the GM only.
// 📴 "is away from the table" and 👋 "is back at the table" go to the GM only.
// They stay until the GM closes them (players have no close button).
type Alert = { id: string; kind: string; name: string; text: string; ts: number; toAll: boolean };
const LOOK: Record<string, { icon: string; bg: string; border: string }> = {
  alert: { icon: "‼️", bg: "#fff4d6", border: "#e67e22" },
  warning: { icon: "⚠️", bg: "#fff8c4", border: "#d4ac0d" },
  stop: { icon: "⛔️", bg: "#fdecea", border: "#c0392b" },
  away: { icon: "📴", bg: "#eef1f5", border: "#7f8c8d" },
  back: { icon: "👋", bg: "#e9f7ef", border: "#27ae60" },
};

export function SafetyAlerts({ isGm }: { isGm: boolean }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  useEffect(() => {
    const hello = () => socket.emit("alertsHello", (r: unknown) => setAlerts(Array.isArray(r) ? (r as Alert[]) : []));
    const onAdd = (a: Alert) => setAlerts((all) => (all.some((x) => x.id === a.id) ? all : [...all, a]));
    const onRemove = (id: string) => setAlerts((all) => all.filter((x) => x.id !== id));
    socket.on("alertAdded", onAdd);
    socket.on("alertRemoved", onRemove);
    socket.on("connect", hello);
    hello();
    return () => {
      socket.off("alertAdded", onAdd);
      socket.off("alertRemoved", onRemove);
      socket.off("connect", hello);
    };
  }, []);
  if (!alerts.length) return null;
  const close = (id: string) => socket.emit("alertClose", { id }, () => {});
  return (
    <div
      role="alert" aria-live="assertive"
      style={{
        position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 200000,
        display: "flex", flexDirection: "column", gap: 6, alignItems: "center", maxWidth: "calc(100vw - 24px)", pointerEvents: "none",
      }}
    >
      <style>{`@keyframes vttAlertIn { 0% { transform: translateY(-20px); opacity: 0; } 100% { transform: none; opacity: 1; } }`}</style>
      {alerts.map((a) => {
        const l = LOOK[a.kind] ?? LOOK.alert;
        return (
          <div
            key={a.id}
            style={{
              pointerEvents: "auto", display: "flex", alignItems: "center", gap: 10, padding: "8px 10px 8px 14px",
              background: l.bg, color: "#222", border: `2px solid ${l.border}`, borderRadius: 22, boxShadow: "0 4px 14px #0005",
              fontSize: 15, animation: "vttAlertIn .25s ease-out",
            }}
          >
            <span style={{ fontSize: 20 }}>{l.icon}</span>
            <span><b>{a.name}</b> - {a.text}</span>
            <span style={{ fontSize: 11, color: "#666" }}>{new Date(a.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            {isGm && (
              <button
                onClick={() => close(a.id)} title="Close (everyone's bubble closes)" aria-label="Close alert"
                style={{ width: 28, height: 28, padding: 0, borderRadius: "50%", border: "1px solid #999", background: "#fff", cursor: "pointer", fontSize: 14, lineHeight: 1 }}
              >
                ✕
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
