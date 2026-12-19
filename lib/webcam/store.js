// Calibration sessions and lab settings, kept in this browser only. Browser only.
// Sessions hold features and numbers, never images or video. A separate database from the
// Analyzer's history, so neither schema has to change for the other.

const DB = "nua-webcam";
const STORE = "sessions";
const SETTINGS = "nua-webcam-settings";

let dbPromise;
function open() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB unavailable"));
  if (!dbPromise)
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((e) => {
      dbPromise = null;
      throw e;
    });
  return dbPromise;
}

function run(mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const out = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : undefined);
        tx.onerror = () => reject(tx.error);
      })
  );
}

export const saveSession = (s) => run("readwrite", (st) => st.put(s));
export const deleteSession = (id) => run("readwrite", (st) => st.delete(id));
export const clearSessions = () => run("readwrite", (st) => st.clear());
export async function listSessions() {
  try {
    const all = await run("readonly", (st) => st.getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS)) || {};
  } catch {
    return {};
  }
}

export function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  try {
    localStorage.setItem(SETTINGS, JSON.stringify(next));
  } catch {}
  return next;
}

export function downloadJson(name, data) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
