import { useEffect, useState } from "react";
import AdminPanel from "./AdminPanel";
import AuthScreen from "./AuthScreen";
import Game from "./Game";
import LockedScreen from "./LockedScreen";
import RoomsScreen from "./RoomsScreen";
import { enterRoomSession, leaveRoom, socket } from "./socket";
import type { AdminInit, Init, Locked, RoomsPayload } from "./types";

const params = new URLSearchParams(window.location.search);
const joinCode = params.get("join"); // old invite links (they now only say to ask for the room link)
let roomCode = params.get("room"); // a room link: /?room=<id>
const clearUrl = () => {
  roomCode = null;
  window.history.replaceState(null, "", "/");
};

type Screen =
  | { kind: "connecting" }
  | { kind: "unauth" }
  | { kind: "rooms"; data: RoomsPayload }
  | { kind: "game"; init: Init; version: number }
  | { kind: "admin"; init: AdminInit }
  | { kind: "locked"; info: Locked };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "connecting" });

  useEffect(() => {
    // A GM who opens a room link (theirs) goes into that room
    const openRoomLink = (current?: string) => {
      const id = roomCode;
      if (!id) return false;
      clearUrl();
      if (id === current) return false;
      socket.emit("roomEnter", { id }, (r: { session?: string; error?: string }) => {
        if (r?.session) enterRoomSession(r.session);
      });
      return true;
    };
    const onInit = (init: Init) => {
      if (init.me.role === "gm" && openRoomLink(init.campaign.id)) return;
      if (roomCode || joinCode) clearUrl();
      setScreen((prev) => ({ kind: "game", init, version: prev.kind === "game" ? prev.version + 1 : 1 }));
    };
    const onRooms = (data: RoomsPayload) => {
      if (openRoomLink()) return;
      setScreen((prev) => (prev.kind === "rooms" ? prev : { kind: "rooms", data }));
    };
    const onAdmin = (init: AdminInit) => setScreen({ kind: "admin", init });
    const onLocked = (info: Locked) => setScreen({ kind: "locked", info });
    const onUnauth = () => setScreen({ kind: "unauth" });
    const onClosed = () => leaveRoom(); // the GM's room was deleted (in another tab): back to My rooms
    socket.on("init", onInit);
    socket.on("gmRooms", onRooms);
    socket.on("adminInit", onAdmin);
    socket.on("locked", onLocked);
    socket.on("unauth", onUnauth);
    socket.on("roomClosed", onClosed);
    if (socket.connected) socket.emit("hello");
    return () => {
      socket.off("init", onInit);
      socket.off("gmRooms", onRooms);
      socket.off("adminInit", onAdmin);
      socket.off("locked", onLocked);
      socket.off("unauth", onUnauth);
      socket.off("roomClosed", onClosed);
    };
  }, []);

  switch (screen.kind) {
    case "connecting":
      return <div style={{ padding: 40, fontFamily: "sans-serif" }}>Connecting...</div>;
    case "unauth":
      return <AuthScreen joinCode={joinCode} roomCode={roomCode} />;
    case "rooms":
      return <RoomsScreen initial={screen.data} />;
    case "admin":
      return <AdminPanel init={screen.init} />;
    case "locked":
      return <LockedScreen info={screen.info} />;
    default:
      return <Game key={screen.version} init={screen.init} />;
  }
}
