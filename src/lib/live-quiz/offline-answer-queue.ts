import type { PendingLiveQuizAnswer } from "./contracts";

const DATABASE_NAME = "saga-live-quiz";
const DATABASE_VERSION = 2;
const ANSWER_STORE = "pending-answers";
const SESSION_INDEX = "sessionId";
const SESSION_PARTICIPANT_INDEX = "sessionParticipant";

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Offline answer storage is unavailable in this browser."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.objectStoreNames.contains(ANSWER_STORE)
        ? request.transaction!.objectStore(ANSWER_STORE)
        : database.createObjectStore(ANSWER_STORE, { keyPath: "idempotencyKey" });

      if (!store.indexNames.contains(SESSION_INDEX)) {
        store.createIndex(SESSION_INDEX, SESSION_INDEX, { unique: false });
      }
      if (!store.indexNames.contains(SESSION_PARTICIPANT_INDEX)) {
        store.createIndex(SESSION_PARTICIPANT_INDEX, ["sessionId", "participantId"], { unique: false });
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open offline answer storage."));
    request.onblocked = () => reject(new Error("Offline answer storage is busy in another SAGA tab."));
  });
}

function validatePendingAnswer(answer: PendingLiveQuizAnswer) {
  if (!answer.idempotencyKey.trim() || !answer.sessionId.trim() || !answer.participantId.trim() || !answer.questionKey.trim()) {
    throw new Error("A pending live quiz answer is missing its session or question identity.");
  }
  if (!Number.isFinite(Date.parse(answer.queuedAt))) {
    throw new Error("A pending live quiz answer has an invalid local queue timestamp.");
  }
}

export async function queueLiveQuizAnswer(answer: PendingLiveQuizAnswer): Promise<void> {
  validatePendingAnswer(answer);
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(ANSWER_STORE, "readwrite");
      transaction.objectStore(ANSWER_STORE).put(answer);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the pending answer."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Saving the pending answer was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function getPendingLiveQuizAnswers(sessionId: string, participantId: string): Promise<PendingLiveQuizAnswer[]> {
  if (!sessionId.trim() || !participantId.trim()) return [];
  const database = await openDatabase();

  try {
    return await new Promise<PendingLiveQuizAnswer[]>((resolve, reject) => {
      const transaction = database.transaction(ANSWER_STORE, "readonly");
      const request = transaction.objectStore(ANSWER_STORE).index(SESSION_PARTICIPANT_INDEX).getAll(IDBKeyRange.only([sessionId, participantId]));
      request.onsuccess = () => {
        const rows = request.result as PendingLiveQuizAnswer[];
        rows.sort((left, right) => left.queuedAt.localeCompare(right.queuedAt));
        resolve(rows);
      };
      request.onerror = () => reject(request.error ?? new Error("Could not read pending answers."));
    });
  } finally {
    database.close();
  }
}

export async function acknowledgeLiveQuizAnswer(idempotencyKey: string): Promise<void> {
  if (!idempotencyKey.trim()) return;
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(ANSWER_STORE, "readwrite");
      transaction.objectStore(ANSWER_STORE).delete(idempotencyKey);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not clear a synchronized answer."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Clearing a synchronized answer was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function clearPendingLiveQuizAnswers(sessionId: string, participantId: string): Promise<void> {
  if (!sessionId.trim() || !participantId.trim()) return;
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(ANSWER_STORE, "readwrite");
      const store = transaction.objectStore(ANSWER_STORE);
      const indexRequest = store.index(SESSION_PARTICIPANT_INDEX).getAllKeys(IDBKeyRange.only([sessionId, participantId]));

      indexRequest.onsuccess = () => {
        for (const key of indexRequest.result) store.delete(key);
      };
      indexRequest.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not clear session answers."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Clearing session answers was interrupted."));
    });
  } finally {
    database.close();
  }
}
