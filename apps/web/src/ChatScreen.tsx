import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { LIMITS, WS_PATH, type User } from "@unsent/protocol";
import { ChatClient, type ChatMessage, type ChatState, type LiveDraft } from "./chat-client";
import { tabUserId } from "./ids";
import type { Session } from "./JoinScreen";

function wsUrl(): string {
  const override = import.meta.env.VITE_WS_URL as string | undefined;
  if (override) return override;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${WS_PATH}`;
}

export function ChatScreen({ session, onLeave }: { session: Session; onLeave: () => void }) {
  const [client, setClient] = useState<ChatClient | null>(null);

  useEffect(() => {
    const created = new ChatClient({ url: wsUrl(), chatId: session.chatId, name: session.name, userId: tabUserId() });
    setClient(created);
    return () => created.close();
  }, [session.chatId, session.name]);

  return client ? <ChatView client={client} chatId={session.chatId} onLeave={onLeave} /> : null;
}

function ChatView({ client, chatId, onLeave }: { client: ChatClient; chatId: string; onLeave: () => void }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const others = state.viewers.filter((u) => u.id !== state.me.id);

  // Keep the newest message and live bubbles in view, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [state.messages, state.drafts]);

  function change(value: string) {
    setText(value);
    client.updateDraft(value);
  }

  function submit() {
    if (!client.sendMessage(text)) return;
    setText("");
    stickToBottom.current = true;
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line. Never send while a Japanese/Chinese/Korean IME is composing.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="chat">
      <header className="chat-header">
        <button className="icon-button" onClick={onLeave} aria-label="Leave room" title="Leave room">
          ‹
        </button>
        <div className="chat-title">
          <h1>#{chatId}</h1>
          <p>{others.length === 0 ? "Only you here. Invite someone!" : `${listNames(others)} and you`}</p>
        </div>
        <StatusBadge status={state.status} rttMs={state.rttMs} />
        <InviteButton chatId={chatId} />
      </header>

      {state.status === "offline" && <div className="banner">Connection lost. Reconnecting…</div>}
      {state.status === "replaced" && <div className="banner">You opened this chat somewhere else.</div>}

      <div
        className="messages"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {state.messages.length === 0 && state.drafts.length === 0 && (
          <p className="empty">No messages yet. Start typing: they'll see it letter by letter.</p>
        )}
        {state.messages.map((message) => (
          <MessageBubble key={message.clientMsgId} message={message} mine={message.sender.id === state.me.id} />
        ))}
        {state.drafts.map((draft) => (
          <LiveBubble key={draft.user.id} draft={draft} />
        ))}
      </div>

      <footer className="composer">
        {others.length > 0 && (
          <p className="live-notice">
            <span className="live-dot" /> Live: {listNames(others)} can see what you type
          </p>
        )}
        <div className="composer-row">
          <textarea
            autoFocus
            value={text}
            rows={Math.min(5, text.split("\n").length)}
            maxLength={LIMITS.textMax}
            placeholder="Type a message"
            aria-label="Message"
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button className="send" onClick={submit} disabled={!text.trim()} aria-label="Send" title="Send">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M3 20.5 21 12 3 3.5l.01 6.6L15 12 3.01 13.9z" fill="currentColor" />
            </svg>
          </button>
        </div>
      </footer>
    </div>
  );
}

function MessageBubble({ message, mine }: { message: ChatMessage; mine: boolean }) {
  return (
    <div className={`msg ${mine ? "mine" : "theirs"}`}>
      {!mine && <div className="author">{message.sender.name}</div>}
      <div className="body">{message.body}</div>
      <div className="meta">
        {formatTime(message.sentAt)}
        {mine && <span className="tick">{message.pending ? " · sending" : " ✓"}</span>}
      </div>
    </div>
  );
}

function LiveBubble({ draft }: { draft: LiveDraft }) {
  const caret = Math.min(draft.caret, draft.text.length);
  return (
    <div className="msg theirs live" aria-live="polite">
      <div className="author">
        {draft.user.name} <span className="live-tag">typing live</span>
      </div>
      <div className="body">
        {draft.text.slice(0, caret)}
        <span className="caret" />
        {draft.text.slice(caret)}
      </div>
      {draft.lagMs !== null && <div className="meta">~{Math.round(draft.lagMs)} ms behind</div>}
    </div>
  );
}

function StatusBadge({ status, rttMs }: { status: ChatState["status"]; rttMs: number | null }) {
  const label = {
    online: rttMs === null ? "online" : `${rttMs} ms`,
    connecting: "connecting…",
    offline: "offline",
    replaced: "inactive",
  }[status];
  return (
    <span className={`status status-${status}`} title={status === "online" ? "Round trip to the server" : undefined}>
      <span className="status-dot" />
      {label}
    </span>
  );
}

function InviteButton({ chatId }: { chatId: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    const url = `${location.origin}${location.pathname}?room=${chatId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy this invite link:", url);
    }
  }

  return (
    <button className="invite" onClick={() => void copy()}>
      {copied ? "Copied!" : "Invite"}
    </button>
  );
}

const listFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

function listNames(users: User[]): string {
  return listFormat.format(users.map((u) => u.name));
}

function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
