import { DB_VERSION, type SchemaNames, upgradeSchema } from "./schema.ts";

/**
 * openDatabase opens the database at DB_VERSION, creating what is missing. When
 * a newer release in another tab needs to upgrade it, or the browser closes it,
 * the connection closes and `onClose` runs; without that, an open tab would
 * block the upgrade until the tab closes.
 */
export function openDatabase(
  dbName: string,
  names: SchemaNames,
  onClose: () => void,
): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const factory = globalThis.indexedDB;
    if (!factory) {
      reject(
        new Error(
          "IndexedDB is not available in this environment. " +
            "In tests, import 'fake-indexeddb/auto' first.",
        ),
      );
      return;
    }
    const request = factory.open(dbName, DB_VERSION);
    request.onupgradeneeded = (event) =>
      upgradeSchema(request, event.oldVersion, names);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        onClose();
      };
      db.onclose = onClose;
      resolve(db);
    };
    request.onerror = () =>
      reject(request.error ?? new Error(`Failed to open IndexedDB ${dbName}`));
  });
}
