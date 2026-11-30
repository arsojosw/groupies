import { useEffect, useState } from "react";
import { socket } from "./socket";
import { useSheets } from "./useSheets";
import { useTheme } from "./useTheme";
import { SheetWindow } from "./SheetWindow";
import { RollPopup } from "./RollPopup";
import type { RollPopupData } from "./RollPopup";
import type { Roll } from "./types";

type ChatMsg = { id: string; kind?: string; fromName: string; roll?: Roll; to: string[] | null };

// A browser tab that shows one character sheet (address: /?sheet=<id>). It signs in with the same login as the
// game tab, so editing and rolling work from here; the rolls also go to the table's chat as always.
export function SheetTab({ id }: { id: string }) {
  const api = useSheets();
  useTheme(); // the table's window colours here too
  const [popup, setPopup] = useState<RollPopupData | null>(null);
  const [waited, setWaited] = useState(false);
  const sheet = api.sheets[id];

  useEffect(() => {
    const t = window.setTimeout(() => setWaited(true), 4000);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const onChat = (m: ChatMsg) => {
      if (m.kind !== "roll" || !m.roll) return;
      setPopup({ id: m.id, who: m.fromName, roll: m.roll, note: m.to === null ? "" : "whisper" });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPopup(null), 4000);
    };
    socket.on("chat", onChat);
    return () => {
      socket.off("chat", onChat);
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    document.title = sheet?.name ? `${sheet.name} - character sheet` : "Character sheet";
  }, [sheet?.name]);

  let msg = "";
  if (!api.ready) msg = waited ? "Could not load the sheet. Log in to the game in another tab first, then reload this page." : "Loading...";
  else if (!sheet || !api.ruleset) msg = "This sheet is not available (it may have been deleted, or it is not yours).";

  if (msg) return <div style={{ padding: 24, fontFamily: "sans-serif", color: "#555" }}>{msg}</div>;
  return (
    <>
      <SheetWindow api={api} sheet={sheet} rs={api.ruleset!} isGm={api.meGm} onClose={() => window.close()} standalone />
      <RollPopup popup={popup} narrow={false} onClose={() => setPopup(null)} />
    </>
  );
}
