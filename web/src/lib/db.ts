import type { GameRecord } from "../types";

const DB_NAME = "wordleai-stats";
const DB_VERSION = 1;
const STORE = "games";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open IndexedDB"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getAllGames(): Promise<GameRecord[]> {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readonly");
    const store = transaction.objectStore(STORE);
    const request = store.getAll();
    const games = await new Promise<GameRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as GameRecord[]);
      request.onerror = () => reject(request.error ?? new Error("Could not read games"));
    });
    await transactionDone(transaction);
    return games.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  } finally {
    db.close();
  }
}

export async function putGame(record: GameRecord): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put(record);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function putGames(records: GameRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    for (const record of records) store.put(record);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function clearGames(): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).clear();
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}
