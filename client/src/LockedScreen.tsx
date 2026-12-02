import { getSession, reconnectWith, signOut } from "./socket";
import { Card } from "./AuthScreen";
import type { Locked } from "./types";

// Account / table not active: the same Groupies card as the sign-in screen (background picture, d20 on top).
export default function LockedScreen({ info }: { info: Locked }) {
  const isGm = info.role === "gm";
  return (
    <Card
      title={isGm ? "Account not active" : "Table not active"}
      sub={isGm ? "Your adventure is waiting to begin" : "The table is resting for now"}
    >
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: "#fff3dc", border: "1.5px solid #e8c58d", borderRadius: 16, padding: "12px 14px", marginBottom: 16 }}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#e08a1e" strokeWidth={2.2} strokeLinecap="round" aria-hidden style={{ flex: "none", marginTop: 1 }}><circle cx="12" cy="12" r="9.5" /><path d="M12 7v5.5l3.5 2" /></svg>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.45 }}>
          {isGm ? (
            <>Your GM account is not active. It is either waiting for activation or its paid period has ended. Ask the
              administrator to activate or renew it, then press <b>Check again</b>.</>
          ) : (
            <>The table <b>{info.campaign}</b> is not active right now. Please ask your GM, then press <b>Check again</b>.</>
          )}
        </p>
      </div>
      <button type="button" className="gr-btn" onClick={() => reconnectWith(getSession())}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 3v5h5" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 21v-5h-5" />
        </svg>
        Check again
      </button>
      <p style={{ textAlign: "center", margin: "16px 0 0", fontSize: 15 }}>
        <button type="button" onClick={signOut} style={{ color: "#1f6fd1", fontWeight: 600, cursor: "pointer", background: "none", border: "none", padding: 0, font: "inherit" }}>
          Sign out
        </button>
      </p>
    </Card>
  );
}
