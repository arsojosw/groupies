import { emoteIcon, isSafety } from "./emotes";

// The emoticon of each token (fx.emotes, from the server): it stays until it is turned off.
// It sits in the top right quarter of the token (half its width = a quarter of its area) and lives inside the map
// layer, so it moves and zooms with the token. It pops in when it changes; safety ones (‼️ ⚠️ ⛔️) keep pulsing.
const CELL = 40;
type T = { id: string; x: number; y: number; size: number };

export function EmoteLayer({ tokens, emotes }: { tokens: T[]; emotes: Record<string, string> }) {
  const list = tokens.filter((t) => emoteIcon(emotes[t.id]));
  if (!list.length) return null;
  return (
    <>
      <style>{`
        @keyframes vttEmoteIn {
          0% { transform: scale(0.2); opacity: 0; }
          60% { transform: scale(1.15); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes vttEmotePulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.18); }
        }
      `}</style>
      {list.map((t) => {
        const e = emotes[t.id];
        const side = t.size * CELL;
        const box = side / 2; // the top right quarter of the token
        return (
          <div
            key={`${t.id}-${e}`} aria-label={`Emoticon ${emoteIcon(e)}`}
            style={{
              position: "absolute", left: t.x + side - box, top: t.y, width: box, height: box, zIndex: 99999,
              pointerEvents: "none", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: box * 0.9, lineHeight: 1, filter: "drop-shadow(0 1px 2px #0008)", transformOrigin: "30% 70%",
              animation: isSafety(e) ? "vttEmoteIn .35s ease-out, vttEmotePulse 1.2s ease-in-out .35s infinite" : "vttEmoteIn .35s ease-out",
            }}
          >
            {emoteIcon(e)}
          </div>
        );
      })}
    </>
  );
}
