/**
 * Best-effort IndexedDB copy of recorded speech, kept on this device as a
 * short per-user history so a session can be replayed or processed again.
 * Every call resolves and never throws: if storage is unavailable (private
 * mode, quota, blocked) recording and uploading still work from memory.
 */

const DB_NAME = "care-filly-audio";
const SEGMENTS = "segments";
const SESSIONS = "sessions";
const SAVED_AT_INDEX = "savedAt";
const USER_INDEX = "userId";
const CREATED_AT_INDEX = "createdAt";

// Recordings hold patient audio, so history is short on every axis.
export const MAX_SESSIONS_PER_USER = 20;
const MAX_TOTAL_BYTES = 400 * 1024 * 1024;
export const RETENTION_HOURS = 48;
const RETENTION_MS = RETENTION_HOURS * 60 * 60 * 1000;

// 16 kHz mono 16-bit WAV: 32 bytes per millisecond plus a 44 byte header.
const WAV_BYTES_PER_MS = 32;
const WAV_HEADER_BYTES = 44;

export type StoredSessionStatus = "pending" | "uploaded" | "partial";

export interface StoredSession {
  sessionId: string;
  userId: string;
  createdAt: number;
  durationMs: number;
  segmentCount: number;
  bytes: number;
  status: StoredSessionStatus;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SEGMENTS)) {
          const segments = db.createObjectStore(SEGMENTS, {
            keyPath: ["sessionId", "seq"],
          });
          segments.createIndex(SAVED_AT_INDEX, "savedAt");
        }
        if (!db.objectStoreNames.contains(SESSIONS)) {
          const sessions = db.createObjectStore(SESSIONS, {
            keyPath: "sessionId",
          });
          sessions.createIndex(USER_INDEX, "userId");
          sessions.createIndex(CREATED_AT_INDEX, "createdAt");
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function write(
  action: (tx: IDBTransaction) => void,
  stores: string[] = [SEGMENTS],
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(stores, "readwrite");
      action(tx);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function read<T>(
  store: string,
  request: (store: IDBObjectStore) => IDBRequest<T>,
  fallback: T,
): Promise<T> {
  const db = await openDb();
  if (!db) return fallback;
  return new Promise((resolve) => {
    try {
      const req = request(db.transaction(store).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

const sessionRange = (sessionId: string) =>
  IDBKeyRange.bound([sessionId, -Infinity], [sessionId, Infinity]);

export function createSessionRecord(
  sessionId: string,
  userId: string,
): Promise<void> {
  const session: StoredSession = {
    sessionId,
    userId,
    createdAt: Date.now(),
    durationMs: 0,
    segmentCount: 0,
    bytes: 0,
    status: "pending",
  };
  return write(
    (tx) => {
      tx.objectStore(SESSIONS).put(session);
    },
    [SESSIONS],
  );
}

export function saveSegment(
  sessionId: string,
  seq: number,
  wav: Blob,
): Promise<void> {
  return write((tx) => {
    tx.objectStore(SEGMENTS).put({ sessionId, seq, wav, savedAt: Date.now() });
  });
}

export async function readSessionSegments(sessionId: string): Promise<Blob[]> {
  const rows = await read(
    SEGMENTS,
    (store) => store.getAll(sessionRange(sessionId)),
    [] as { wav: Blob }[],
  );
  return rows.map((row) => row.wav);
}

/** Recomputes the session's size and length from its stored segments. */
export function finalizeSession(
  sessionId: string,
  status: StoredSessionStatus,
): Promise<void> {
  return write(
    (tx) => {
      const sessions = tx.objectStore(SESSIONS);
      const segments = tx.objectStore(SEGMENTS).getAll(sessionRange(sessionId));
      segments.onsuccess = () => {
        const wavs = (segments.result as { wav: Blob }[]).map((r) => r.wav);
        const bytes = wavs.reduce((sum, wav) => sum + wav.size, 0);
        const existing = sessions.get(sessionId);
        existing.onsuccess = () => {
          if (!existing.result) return;
          sessions.put({
            ...existing.result,
            status,
            bytes,
            segmentCount: wavs.length,
            durationMs: Math.round(
              (bytes - wavs.length * WAV_HEADER_BYTES) / WAV_BYTES_PER_MS,
            ),
          });
        };
      };
    },
    [SEGMENTS, SESSIONS],
  );
}

/** Newest first. */
export async function listSessions(userId: string): Promise<StoredSession[]> {
  const sessions = await read(
    SESSIONS,
    (store) => store.index(USER_INDEX).getAll(userId),
    [] as StoredSession[],
  );
  return sessions.sort((a, b) => b.createdAt - a.createdAt);
}

export function deleteSession(sessionId: string): Promise<void> {
  return write(
    (tx) => {
      tx.objectStore(SEGMENTS).delete(sessionRange(sessionId));
      tx.objectStore(SESSIONS).delete(sessionId);
    },
    [SEGMENTS, SESSIONS],
  );
}

export async function deleteUserSessions(userId: string): Promise<void> {
  const sessions = await listSessions(userId);
  await Promise.all(sessions.map((s) => deleteSession(s.sessionId)));
}

/** Drops this user's expired sessions, then the oldest beyond the count and size caps. */
export async function enforceHistoryLimits(userId: string): Promise<void> {
  const sessions = await listSessions(userId);
  const cutoff = Date.now() - RETENTION_MS;
  let bytes = 0;
  const doomed = sessions.filter((session, index) => {
    bytes += session.bytes;
    return (
      session.createdAt < cutoff ||
      index >= MAX_SESSIONS_PER_USER ||
      bytes > MAX_TOTAL_BYTES
    );
  });
  await Promise.all(doomed.map((s) => deleteSession(s.sessionId)));
}

/** Removes every user's expired sessions and any segments left without one. */
export async function purgeExpired(): Promise<void> {
  const cutoff = Date.now() - RETENTION_MS;
  const expired = await read(
    SESSIONS,
    (store) =>
      store.index(CREATED_AT_INDEX).getAllKeys(IDBKeyRange.upperBound(cutoff)),
    [] as IDBValidKey[],
  );
  await Promise.all(expired.map((id) => deleteSession(String(id))));
  await write((tx) => {
    const segments = tx.objectStore(SEGMENTS);
    segments
      .index(SAVED_AT_INDEX)
      .openKeyCursor(IDBKeyRange.upperBound(cutoff)).onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursor | null>).result;
      if (!cursor) return;
      segments.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}
