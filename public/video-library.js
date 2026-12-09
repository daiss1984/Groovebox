import { binaryBlob, needsBinaryFallback, toBinary, transactionRequest } from './media-storage.js';

const entriesTable = 'entries';
const filesTable = 'files';
let databasePromise;
let binaryFallback = false;

function database() {
  databasePromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open('groovebox.videos', 1);
    let blocked = false;
    open.onupgradeneeded = () => {
      const entries = open.result.createObjectStore(entriesTable, { keyPath: 'id' });
      entries.createIndex('sourceId', 'sourceId');
      open.result.createObjectStore(filesTable, { keyPath: 'id' });
    };
    open.onsuccess = () => {
      const connection = open.result;
      if (blocked) { connection.close(); return; }
      connection.onversionchange = () => { connection.close(); databasePromise = undefined; };
      connection.onclose = () => { databasePromise = undefined; };
      resolve(connection);
    };
    open.onblocked = () => {
      blocked = true;
      reject(new DOMException('Video storage is blocked by another tab.', 'InvalidStateError'));
    };
    open.onerror = () => reject(open.error);
  }).catch(error => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

export async function listVideoEntries() {
  const entries = await transactionRequest(await database(), entriesTable, 'readonly', store => store.getAll());
  return entries.sort((a, b) => b.addedAt - a.addedAt);
}

function writeEntry(connection, entry, file) {
  return transactionRequest(connection, [entriesTable, filesTable], 'readwrite', (entries, transaction) => {
    const files = transaction.objectStore(filesTable);
    if (file) files.put({ id: entry.id, ...file });
    else files.delete(entry.id);
    return entries.put(entry);
  });
}

export async function saveVideoEntry({ id, name, sourceId, videoUrl, file, blob = file }) {
  if (typeof id !== 'string' || !id || typeof name !== 'string' || !name.trim()) {
    throw new TypeError('A video needs an ID and a name.');
  }
  const entry = { id, name, addedAt: Date.now() };
  const connection = await database();
  if (blob instanceof Blob) {
    if (!binaryFallback) {
      try {
        await writeEntry(connection, entry, { blob });
        return entry;
      } catch (error) {
        if (!needsBinaryFallback(error)) throw error;
        binaryFallback = true;
      }
    }
    await writeEntry(connection, entry, { binary: await toBinary(blob) });
  } else {
    if (typeof sourceId !== 'string' || !sourceId || typeof videoUrl !== 'string' || !videoUrl) {
      throw new TypeError('A cloud video needs a source and a playback URL.');
    }
    Object.assign(entry, { sourceId, videoUrl });
    await writeEntry(connection, entry);
  }
  return entry;
}

export async function readVideoFile(id) {
  const file = await transactionRequest(await database(), filesTable, 'readonly', store => store.get(id));
  return file?.blob ?? binaryBlob(file?.binary);
}

export async function removeVideoEntry(id) {
  await transactionRequest(await database(), [entriesTable, filesTable], 'readwrite', (entries, transaction) => {
    transaction.objectStore(filesTable).delete(id);
    return entries.delete(id);
  });
}

export async function removeSourceVideos(sourceId) {
  await transactionRequest(await database(), entriesTable, 'readwrite', entries => {
    const request = entries.index('sourceId').openCursor(IDBKeyRange.only(sourceId));
    request.onsuccess = () => {
      const row = request.result;
      if (!row) return;
      row.delete();
      row.continue();
    };
    return request;
  });
}
