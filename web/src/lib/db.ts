import type { GameRecord } from "../types";
import { normalizeActivityDays } from "./activity";

const DB_NAME = "wordleai-stats";
const DB_VERSION = 2;
const GAMES_STORE = "games";
const ACTIVITY_STORE = "activity";

interface ActivityRecord {
  date: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Non-destructive migration: existing games are left untouched and the
      // activity store is added only when this database predates the streak.
      if (!db.objectStoreNames.contains(GAMES_STORE)) {
        db.createObjectStore(GAMES_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(ACTIVITY_STORE)) {
        db.createObjectStore(ACTIVITY_STORE, { keyPath: "date" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open IndexedDB"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getAllGames(): Promise<GameRecord[]> {
  const db = await openDb();
  try {
    const transaction = db.transaction(GAMES_STORE, "readonly");
    const store = transaction.objectStore(GAMES_STORE);
    const request = store.getAll();
    const games = await new Promise<GameRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as GameRecord[]);
      request.onerror = () =>
        reject(request.error ?? new Error("Could not read games"));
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
    const transaction = db.transaction(GAMES_STORE, "readwrite");
    transaction.objectStore(GAMES_STORE).put(record);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function putGames(records: GameRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  try {
    const transaction = db.transaction(GAMES_STORE, "readwrite");
    const store = transaction.objectStore(GAMES_STORE);
    for (const record of records) store.put(record);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

/** Writes games and their activity days in ONE transaction: both land or neither. */
export async function putGamesWithActivityDays(
  records: GameRecord[],
  days: readonly string[],
): Promise<void> {
  const normalized = normalizeActivityDays(days);
  if (records.length === 0 && normalized.length === 0) return;
  const db = await openDb();
  try {
    const transaction = db.transaction(
      [GAMES_STORE, ACTIVITY_STORE],
      "readwrite",
    );
    const games = transaction.objectStore(GAMES_STORE);
    const activity = transaction.objectStore(ACTIVITY_STORE);
    for (const record of records) games.put(record);
    for (const day of normalized)
      activity.put({ date: day } satisfies ActivityRecord);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function getAllActivityDays(): Promise<string[]> {
  const db = await openDb();
  try {
    const transaction = db.transaction(ACTIVITY_STORE, "readonly");
    const request = transaction.objectStore(ACTIVITY_STORE).getAll();
    const records = await new Promise<ActivityRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as ActivityRecord[]);
      request.onerror = () =>
        reject(request.error ?? new Error("Could not read activity days"));
    });
    await transactionDone(transaction);
    return normalizeActivityDays(records.map((record) => record.date));
  } finally {
    db.close();
  }
}

/** Idempotent because the store is keyed by local date. */
export async function putActivityDay(day: string): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(ACTIVITY_STORE, "readwrite");
    transaction
      .objectStore(ACTIVITY_STORE)
      .put({ date: day } satisfies ActivityRecord);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function putActivityDays(days: readonly string[]): Promise<void> {
  const normalized = normalizeActivityDays(days);
  if (normalized.length === 0) return;
  const db = await openDb();
  try {
    const transaction = db.transaction(ACTIVITY_STORE, "readwrite");
    const store = transaction.objectStore(ACTIVITY_STORE);
    for (const day of normalized)
      store.put({ date: day } satisfies ActivityRecord);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  try {
    const transaction = db.transaction(
      [GAMES_STORE, ACTIVITY_STORE],
      "readwrite",
    );
    transaction.objectStore(GAMES_STORE).clear();
    transaction.objectStore(ACTIVITY_STORE).clear();
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}
