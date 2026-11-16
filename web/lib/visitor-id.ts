// Random per-browser visitor id: 32 lowercase hex chars, kept in localStorage under lakeshore.visitor.
// Every storage access is guarded (private windows and blocked site data throw); the fallback is an
// in-memory id that lasts for the page session.
const KEY = "lakeshore.visitor";
const FORMAT = /^[a-f0-9]{32}$/;
let memoryId: string | null = null;

function randomId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

type Store = Pick<Storage, "getItem" | "setItem">;

export function getVisitorId(storage?: Store | null): string {
  let store: Store | null | undefined = storage;
  if (storage === undefined) {
    try {
      store = typeof window !== "undefined" ? window.localStorage : null;
    } catch {
      store = null;
    }
  }
  try {
    const existing = store?.getItem(KEY);
    if (existing && FORMAT.test(existing)) return existing;
  } catch {
    /* fall through */
  }
  const id = memoryId ?? randomId();
  try {
    if (!store) throw new Error("no storage");
    store.setItem(KEY, id);
    memoryId = null;
  } catch {
    memoryId = id;
  }
  return id;
}
