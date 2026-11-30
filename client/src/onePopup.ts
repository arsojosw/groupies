import { useEffect, useRef } from "react";

// Only one of the map's tool pop-ups is open at a time (notes, map effects, weather, drawing, dice, menu):
// when one opens it tells the others on this page, and they close.
const EVENT = "vtt:popup-open";

export function useOnlyOnePopup(id: string, open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (open) window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
  }, [id, open]);
  useEffect(() => {
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) closeRef.current();
    };
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, [id]);
}
