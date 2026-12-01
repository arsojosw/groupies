import { io } from "socket.io-client";

// Sessions: the account session (localStorage, every tab) and, for a GM inside a game room, a room session
// (sessionStorage: this browser tab only, so two tabs can be in two rooms). The socket uses the room session if
// there is one, else the account session (a GM then sees "My rooms").
const KEY = "vtt:session";
const ROOM_KEY = "vtt:roomSession";

function baseSession(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}
function roomSession(): string {
  try {
    return sessionStorage.getItem(ROOM_KEY) ?? "";
  } catch {
    return "";
  }
}
export function getSession(): string {
  return roomSession() || baseSession();
}

function storeSession(s: string) {
  try {
    if (s) localStorage.setItem(KEY, s);
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
function storeRoomSession(s: string) {
  try {
    if (s) sessionStorage.setItem(ROOM_KEY, s);
    else sessionStorage.removeItem(ROOM_KEY);
  } catch {
    /* ignore */
  }
}

export const socket = io({ auth: { session: getSession() } });

function reconnect() {
  socket.auth = { session: getSession() };
  socket.disconnect().connect();
}

// Reconnect so the server sees the new login (an account session: leaves any room)
export function reconnectWith(session: string) {
  storeSession(session);
  storeRoomSession("");
  reconnect();
}

// GM: go into a game room (the session the server gave for it), or back to "My rooms"
export function enterRoomSession(session: string) {
  storeRoomSession(session);
  reconnect();
}
export function leaveRoom() {
  storeRoomSession("");
  reconnect();
}
export const inRoom = () => !!roomSession();

export function signOut() {
  const also = baseSession();
  const finish = () =>
    socket.emit("logout", { also }, () => {
      storeRoomSession("");
      reconnectWith("");
    });
  if (socket.connected) finish();
  else {
    socket.once("connect", finish);
    socket.connect();
  }
}
// Keep the new session(s) after a password change without reconnecting
// (base: the new account session when the change was made from inside a room)
export function updateSession(session: string, base?: string) {
  if (roomSession()) {
    storeRoomSession(session);
    if (base) storeSession(base);
  } else storeSession(session);
  socket.auth = { session };
}
