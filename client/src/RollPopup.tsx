import { createPortal } from "react-dom";
import type { CSSProperties } from "react";
import type { Roll } from "./types";

// The dice result popup. It is drawn on the page itself (not inside the game area), above every panel,
// menu and the character sheet.
const box: CSSProperties = {
  background: "#fff", border: "1px solid #bbb", borderRadius: 10, boxShadow: "0 6px 24px #0005",
};

export type RollPopupData = { id: string; who: string; roll: Roll; note: string };

export function RollPopup({ popup, narrow, onClose }: { popup: RollPopupData | null; narrow: boolean; onClose: () => void }) {
  if (!popup) return null;
  const r = popup.roll;
  const img = (r as { img?: unknown }).img; // the roller's token (or portrait) picture, sent with the result
  const pic = typeof img === "string" && img ? img : null;
  return createPortal(
    <div
      onClick={onClose}
      style={{
        ...box, position: "fixed", left: "50%", top: narrow ? "14%" : "18%", transform: "translateX(-50%)",
        zIndex: 300, padding: pic ? "0 24px 12px" : "12px 24px", marginTop: pic ? 40 : 0, textAlign: "center", cursor: "pointer", minWidth: 150,
        maxWidth: "calc(100% - 32px)",
      }}
    >
      {pic && (
        <img
          src={pic} alt="" draggable={false}
          style={{
            display: "block", width: 80, height: 80, borderRadius: "50%", objectFit: "cover", margin: "-40px auto 6px",
            background: "#eee", border: "3px solid #fff", boxShadow: "0 2px 10px #0006",
          }}
        />
      )}
      <div style={{ fontSize: 12, color: "#555" }}>
        {popup.who} rolled {r.label ? `${r.label} (${r.formula})` : r.formula}
        {popup.note ? ` (${popup.note})` : ""}
      </div>
      <div style={{ fontSize: 48, fontWeight: 700, lineHeight: 1.1 }}>{r.total}</div>
      <div style={{ fontSize: 12, color: "#777" }}>
        [
        {r.rolls.map((v, i) => (
          <span key={i} style={r.keep && !r.keep[i] ? { textDecoration: "line-through", color: "#aaa" } : undefined}>
            {v}
            {i < r.rolls.length - 1 ? ", " : ""}
          </span>
        ))}
        ]
      </div>
    </div>,
    document.body
  );
}
