// "Select class" / "Level up" on a character sheet: opens the Library panel at "Classes" with the sheet, the class slot,
// the class (and subclass) and the next level already chosen. Kept here until the Library's class browser takes it
// (it may not be on screen yet when the button is pressed).
export type ClassRequest = { sheetId: string; slot: 1 | 2 | 3; className?: string; subclass?: string; level?: number };
const EVENT = "vtt:class-request";
let pending: ClassRequest | null = null;

export function requestClass(r: ClassRequest) {
  pending = r;
  window.dispatchEvent(new CustomEvent(EVENT)); // Game.tsx opens the Library tab; the class browser takes the request
}
export function takeClassRequest(): ClassRequest | null {
  const r = pending;
  pending = null;
  return r;
}
export function onClassRequest(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}
