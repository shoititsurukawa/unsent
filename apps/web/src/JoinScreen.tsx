import { useState, type FormEvent } from "react";
import { LIMITS } from "@unsent/protocol";

export interface Session {
  name: string;
  chatId: string;
}

const NAME_KEY = "unsent.name";

/** "My Room!" → "my-room", to fit the server's chat id rules. */
export function toChatId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 32);
}

export function JoinScreen({ onJoin }: { onJoin: (session: Session) => void }) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const [room, setRoom] = useState(() => new URLSearchParams(location.search).get("room") ?? "lobby");
  const chatId = toChatId(room);
  const canJoin = name.trim().length > 0 && chatId.length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canJoin) return;
    localStorage.setItem(NAME_KEY, name.trim());
    const url = new URL(location.href);
    url.searchParams.set("room", chatId);
    history.replaceState(null, "", url);
    onJoin({ name: name.trim(), chatId });
  }

  return (
    <main className="join">
      <form className="join-card" onSubmit={submit}>
        <h1 className="logo">
          unsent<span className="logo-caret" />
        </h1>
        <p className="tagline">The chat where you see every word as it's typed.</p>

        <label>
          Your name
          <input
            autoFocus
            value={name}
            maxLength={LIMITS.nameMax}
            placeholder="e.g. Sam"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label>
          Room
          <input value={room} maxLength={40} placeholder="lobby" onChange={(e) => setRoom(e.target.value)} />
        </label>

        <button type="submit" disabled={!canJoin}>
          Join room
        </button>
        <p className="hint">Everyone in the room sees what you type, before you send it.</p>
      </form>
    </main>
  );
}
