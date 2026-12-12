/** A random id. crypto.randomUUID only exists on https/localhost, so fall back for LAN testing. */
export function makeId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Who this browser tab is, until real accounts arrive in Phase 2. Kept in sessionStorage,
 * so a reload keeps your identity but two tabs are two different people.
 */
export function tabUserId(): string {
  const key = "unsent.userId";
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = makeId();
    sessionStorage.setItem(key, id);
  }
  return id;
}
