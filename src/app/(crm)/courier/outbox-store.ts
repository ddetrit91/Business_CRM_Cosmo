import type { Snapshot } from "../deliveries/photo-field";

/** Запись о доставке, которая ждёт связи. Ключ повтора не даёт выполнить её дважды. */
export type Job = {
  key: string;
  /** Чужие записи с общего телефона не отправляются. */
  employeeId: string;
  deliveryId: string;
  orderNumber: string;
  action: "complete" | "fail";
  body: Record<string, unknown>;
  photos: Snapshot[];
  /** Почему сервер не принял запись. Такая больше не отправляется сама. */
  problem?: string;
};

const STORE = "jobs";
const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function open() {
  const request = indexedDB.open("crm-courier", 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
  return wait(request);
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  try {
    const transaction = db.transaction(STORE, mode);
    const saved = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const result = await wait(action(transaction.objectStore(STORE)));
    await saved; // только теперь запись точно на диске
    return result;
  } finally {
    db.close();
  }
}

export const readJobs = () => run<Job[]>("readonly", (store) => store.getAll());
export const saveJob = (job: Job) => run("readwrite", (store) => store.put(job));
export const removeJob = (key: string) => run("readwrite", (store) => store.delete(key));
