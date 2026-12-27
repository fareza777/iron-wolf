export const STORAGE_KEYS = [
  'iw_audio',
  'iw_muted',
  'iw_quality',
  'iw_sens',
  'iw_invert',
  'iw_hangar_v1',
  'iw_medals_v1',
  'iw_career',
];

type BridgeStorage = {
  get(keys: string[]): Promise<unknown[]>;
  set(keys: string[], values: unknown[]): Promise<unknown>;
};

let bridgeStorage: BridgeStorage | null = null;
let useMemory = false;
const memory = new Map<string, string>();
const pending = new Map<string, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function configureBridgeStorage(storage: BridgeStorage, keys: string[], values: unknown[]) {
  bridgeStorage = storage;
  useMemory = true;
  keys.forEach((key, i) => {
    const value = values[i];
    if (typeof value === 'string') memory.set(key, value);
    else if (value != null) memory.set(key, JSON.stringify(value));
  });
}

export function storageGet(key: string): string | null {
  if (useMemory) return memory.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}

export function storageSet(key: string, value: string) {
  if (!useMemory) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
    return;
  }
  memory.set(key, value);
  pending.set(key, value);
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(flushBridgeStorage, 700);
}

function flushBridgeStorage() {
  if (!bridgeStorage || !pending.size) return;
  const keys = [...pending.keys()];
  const values = keys.map((key) => pending.get(key));
  pending.clear();
  void bridgeStorage.set(keys, values).catch((e) => console.warn('Bridge storage save', e));
}

addEventListener('pagehide', flushBridgeStorage);
