import { useState } from "react";
import { ChatScreen } from "./ChatScreen";
import { JoinScreen, type Session } from "./JoinScreen";

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  return session ? <ChatScreen session={session} onLeave={() => setSession(null)} /> : <JoinScreen onJoin={setSession} />;
}
