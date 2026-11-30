// Emoticons a token can show (same ids on the server, fxHandlers.ts EMOTES). One per token; it stays until turned off.
// The first three are safety tools for roleplay: when a player turns one on, an alert goes out
// (‼️ to everyone, ⚠️ and ⛔️ to the GM) and stays until the GM closes it.
export type Emote = { id: string; icon: string; label: string; safety?: boolean };
export const EMOTES: Emote[] = [
  { id: "alert", icon: "‼️", label: "Request attention (everyone is told)", safety: true },
  { id: "warning", icon: "⚠️", label: "Request to stop the game (the GM is told)", safety: true },
  { id: "stop", icon: "⛔️", label: "Request to stop the game (the GM is told)", safety: true },
  { id: "happy", icon: "😀", label: "Happy" },
  { id: "laugh", icon: "😂", label: "Laugh" },
  { id: "love", icon: "😍", label: "Love" },
  { id: "cool", icon: "😎", label: "Cool" },
  { id: "sad", icon: "😢", label: "Sad" },
  { id: "angry", icon: "😡", label: "Angry" },
  { id: "scared", icon: "😱", label: "Scared" },
  { id: "surprised", icon: "😮", label: "Surprised" },
  { id: "thinking", icon: "🤔", label: "Thinking" },
  { id: "sleepy", icon: "😴", label: "Sleepy" },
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
  { id: "yes", icon: "✅", label: "Yes" },
  { id: "no", icon: "❌", label: "No" },
  { id: "away", icon: "📴", label: "Away" },
  { id: "poop", icon: "💩", label: "Poop" },
];
export const emoteIcon = (id: string | undefined) => EMOTES.find((e) => e.id === id)?.icon ?? "";
export const isSafety = (id: string | undefined) => !!EMOTES.find((e) => e.id === id)?.safety;
