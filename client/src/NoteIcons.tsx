// The symbols a map note can use. Same ids as NOTE_ICONS on the server.
export type NoteDraft = { icon: string; color: string; text: string };

const EO = "evenodd";
export const NOTE_GLYPHS: Record<string, { label: string; d: string; rule?: "evenodd" }> = {
  pin: {
    label: "Map point", rule: EO,
    d: "M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z",
  },
  heart: {
    label: "Heart",
    d: "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
  },
  home: { label: "Home", d: "M12 3L2 12h3v8h5v-6h4v6h5v-8h3L12 3z" },
  star: { label: "Star", d: "M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.1l-6.1 3.5 1.4-6.8-5.1-4.7 6.9-.8z" },
  flag: { label: "Flag", d: "M5 3h2v18H5zM7 4h12l-3 4.5L19 13H7z" },
  skull: {
    label: "Danger", rule: EO,
    d: "M12 2C7 2 3 5.6 3 10c0 2.6 1.3 4.8 3.3 6.2V20h3v-2h1.5v2h2.4v-2h1.5v2h3v-3.8C19.7 14.8 21 12.6 21 10c0-4.4-4-8-9-8zM8.5 12.5a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm7 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z",
  },
  exclamation: { label: "Warning", rule: EO, d: "M10 3h4l-1 12h-2zM12 17.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z" },
  cross: { label: "Cross", d: "M5 3l7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7-7-7z" },
  circle: { label: "Circle", d: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
  square: { label: "Square", d: "M4 4h16v16H4z" },
  triangle: { label: "Triangle", d: "M12 3L22 20H2z" },
  diamond: { label: "Diamond", d: "M12 2l9 10-9 10-9-10z" },
  hexagon: { label: "Hexagon", d: "M12 2l8.66 5v10L12 22l-8.66-5V7z" },
};
export const NOTE_ICON_IDS = Object.keys(NOTE_GLYPHS);
export const NOTE_COLORS = ["#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#3498db", "#9b59b6", "#ffffff", "#222222"];

export function NoteGlyph({ icon, color, size }: { icon: string; color: string; size: number | string }) {
  const g = NOTE_GLYPHS[icon] ?? NOTE_GLYPHS.pin;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ display: "block", overflow: "visible" }} aria-hidden>
      <path
        d={g.d} fill={color} fillRule={g.rule} stroke="#111" strokeWidth={1.3} strokeLinejoin="round"
        style={{ paintOrder: "stroke" }}
      />
    </svg>
  );
}
