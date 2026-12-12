/**
 * Measures keystroke → screen latency: one client "types", another watches, both on this
 * machine (same clock, so the numbers are exact). Run it against a local or deployed server.
 *
 *   npm run bench                                  # against ws://127.0.0.1:8787/ws
 *   npm run bench -- wss://your-server.example/ws 500
 */
import { performance } from "node:perf_hooks";
import { DraftSender } from "@unsent/draft-sync";
import { TestClient } from "../src/test-client";

const url = process.argv[2] ?? "ws://127.0.0.1:8787/ws";
const count = Number(process.argv[3] ?? 300);
const typingGapMs = 30; // about 33 characters a second, a fast typist

const sentence = "the quick brown fox jumps over the lazy dog ";
const chatId = `bench-${Date.now().toString(36)}`;

const writer = await TestClient.connect(url);
const watcher = await TestClient.connect(url);
await writer.join("bench-writer", chatId);
await watcher.join("bench-watcher", chatId);

const sender = new DraftSender();
const latencies: number[] = [];
let text = "";

for (let i = 0; i < count; i++) {
  // Mostly typing, sometimes a backspace.
  text = i % 9 === 8 && text.length > 0 ? text.slice(0, -1) : text + sentence[i % sentence.length];
  if (text.length > 3000) text = "";
  const edit = sender.next(text);
  if (!edit) continue;

  const start = performance.now();
  writer.send({ type: "draft.update", chatId, ...edit });
  await watcher.next("draft.update", (e) => e.seq === edit.seq);
  latencies.push(performance.now() - start);
  await new Promise((resolve) => setTimeout(resolve, typingGapMs));
}

await writer.close();
await watcher.close();

latencies.sort((a, b) => a - b);
const pick = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] ?? 0;
const mean = latencies.reduce((sum, x) => sum + x, 0) / latencies.length;
const ms = (x: number) => `${x.toFixed(2)} ms`;

console.log(`Server: ${url}`);
console.log(`Edits:  ${latencies.length}`);
console.log(`mean ${ms(mean)} | p50 ${ms(pick(50))} | p95 ${ms(pick(95))} | p99 ${ms(pick(99))} | max ${ms(pick(100))}`);
