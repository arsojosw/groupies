// Emoticons a token can show (same ids on the server, fxHandlers.ts EMOTES). One per token; it stays until turned off.
// The first three are safety tools for roleplay: when a player turns one on, an alert goes out
// (‼️ to everyone, ⚠️ and ⛔️ to the GM) and stays until the GM closes it.
// 📴 Away is a safety tool too: the GM is told (and the chat) when a player goes away, and again when they come back.
// safety: an alert tool (pulses on the token). vote: ✅ / ❌, the chat says "[Name] said Yes / No".
// hidden: no longer offered (tokens that still have it keep showing it).
// img: a picture (client/public/assets/emotes) in place of an emoji
export type Emote = { id: string; icon: string; label: string; safety?: boolean; vote?: boolean; hidden?: boolean; img?: string };
export const MAX_EMOTES = 3; // a token shows up to 3 at once; a 4th replaces the oldest (server: fxHandlers.ts)
export const EMOTES: Emote[] = [
  { id: "alert", icon: "‼️", label: "Request attention (everyone is told)", safety: true },
  { id: "warning", icon: "⚠️", label: "Request to stop the game (the GM is told)", safety: true },
  { id: "stop", icon: "⛔️", label: "Request to stop the game (the GM is told)", safety: true },
  { id: "away", icon: "📴", label: "Away from the table (the GM is told; turn it off when you are back)", safety: true },
  { id: "yes", icon: "✅", label: "Vote Yes (the chat says so)", vote: true },
  { id: "no", icon: "❌", label: "Vote No (the chat says so)", vote: true },
  { id: "happy", icon: "😀", label: "Happy" },
  { id: "laugh", icon: "😂", label: "Laugh" },
  { id: "love", icon: "😍", label: "Love" },
  { id: "cool", icon: "😎", label: "Cool", hidden: true },
  { id: "sad", icon: "😢", label: "Sad" },
  { id: "angry", icon: "😡", label: "Angry" },
  { id: "scared", icon: "😱", label: "Scared" },
  { id: "surprised", icon: "😮", label: "Surprised" },
  { id: "thinking", icon: "🤔", label: "Thinking" },
  { id: "sleepy", icon: "😴", label: "Sleepy", hidden: true },
  { id: "hurt", icon: "🤕", label: "Hurt" },
  { id: "evil", icon: "😈", label: "Evil grin" },
  { id: "sick", icon: "🤢", label: "Sick" },
  { id: "search", icon: "🔍", label: "Searching" },
  { id: "heart", icon: "❤️", label: "Heart" },
  { id: "heartbroken", icon: "💔", label: "Heartbroken" },
  { id: "anger", icon: "💢", label: "Anger" },
  { id: "zzz", icon: "💤", label: "Zzz" },
  { id: "music", icon: "🎵", label: "Music" },
  { id: "question", icon: "❓", label: "Question" },
  { id: "dizzy", icon: "🌀", label: "Dizzy" },
  { id: "poop", icon: "💩", label: "Poop" },
  { id: "web", icon: "🕸️", label: "Entangled / web" },
  { id: "fly", icon: "🪽", label: "Flying" },
  { id: "unconscious", icon: "💫", label: "Unconscious" },
  { id: "stun", icon: "⚡️", label: "Stunned" },
  { id: "fire", icon: "🔥", label: "Fire / burning" },
  { id: "wet", icon: "🫧", label: "Bubble / wet" },
  { id: "death", icon: "☠️", label: "Death / poison" },
  { id: "star", icon: "⭐️", label: "Star" },
  { id: "break", icon: "💥", label: "Break" },
  { id: "ice", icon: "❄️", label: "Ice" },
  { id: "battle", icon: "⚔️", label: "Battle" },
  { id: "diamond", icon: "💎", label: "Diamond" },
  { id: "key", icon: "🗝️", label: "Key" },
  { id: "navigate", icon: "🧭", label: "Navigate" },
  { id: "shield", icon: "🛡️", label: "Shield" },
  { id: "horse", icon: "🐎", label: "Riding / horse" },
  { id: "disable", icon: "🚫", label: "Disabled" },
  { id: "pin", icon: "📌", label: "Pinned" },
  { id: "water", icon: "💧", label: "Water / tired" },
  { id: "silence", icon: "🔇", label: "Silenced" },
  { id: "leader", icon: "👑", label: "Leader" },
  { id: "blind", icon: "🙈", label: "Blinded", img: "/assets/emotes/condition-blind.svg" },
  { id: "deaf", icon: "🙉", label: "Deafened", img: "/assets/emotes/condition-deaf.svg" },
];
export const emoteIcon = (id: string | undefined) => EMOTES.find((e) => e.id === id)?.icon ?? "";
export const emoteImg = (id: string | undefined) => EMOTES.find((e) => e.id === id)?.img;
// what the server sends: a list (older servers: one emoticon or none)
export const emoteList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" && v ? [v] : []);
// A colour circle the player made: the emoticon id is "color:#rrggbb"
export const COLOR_EMOTE = /^color:#[0-9a-f]{6}$/i;
export const emoteColor = (id: string | undefined) => (id && COLOR_EMOTE.test(id) ? id.slice(6) : null);
export const hasEmote = (id: string | undefined) => !!emoteIcon(id) || !!emoteColor(id);
// The player's own colour circles (this browser)
const COLORS_KEY = "vtt:emoteColors";
export const MAX_COLORS = 16;
export function loadColors(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLORS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)).slice(0, MAX_COLORS) : [];
  } catch {
    return [];
  }
}
export function saveColors(list: string[]) {
  try {
    localStorage.setItem(COLORS_KEY, JSON.stringify(list.slice(0, MAX_COLORS)));
  } catch {
    /* private mode: the circles last until the page is closed */
  }
}
export const isSafety = (id: string | undefined) => !!EMOTES.find((e) => e.id === id)?.safety;
