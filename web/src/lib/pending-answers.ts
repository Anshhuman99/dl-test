import type { OptionLabel } from './exam-types';

export interface QueuedAnswerAction {
  questionId: string;
  selectedOptionId: string | null;
  selectedLabel: OptionLabel | null;
  isFlagged: boolean;
  timestamp: number;
}

const storeName = 'pending';
let connection: Promise<IDBDatabase> | undefined;

function openQueue() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ditest-exam-answers', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  return connection;
}

export async function readPendingAnswers(attemptId: string): Promise<QueuedAnswerAction[]> {
  try {
    const db = await openQueue();
    const queue = await new Promise<QueuedAnswerAction[] | undefined>((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(attemptId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (Array.isArray(queue)) return queue;
  } catch {
    // Existing clients and browsers without IndexedDB can use the localStorage queue.
  }
  try {
    const queue = JSON.parse(localStorage.getItem(`di_pending_${attemptId}`) || '[]');
    return Array.isArray(queue) ? queue : [];
  } catch {
    return [];
  }
}

export async function writePendingAnswers(attemptId: string, queue: QueuedAnswerAction[]) {
  try {
    const db = await openQueue();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite', { durability: 'strict' });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore(storeName).put(queue, attemptId);
    });
  } catch {
    try {
      localStorage.setItem(`di_pending_${attemptId}`, JSON.stringify(queue));
    } catch {
      // The caller retains the queue in memory when browser storage is unavailable.
    }
  }
}
