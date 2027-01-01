/*! Open Historia — device-local game records © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
const BY_GAME = "byGame";

export const request = (operation) =>
  new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });

// A device-local database indexed by game: opened on first use, closed when a newer
// version replaces it.
export const openDeviceRows = (idb, name, storeName) => {
  let opening = null;
  const db = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const open = idb.open(name, 1);
        open.onupgradeneeded = () => {
          const database = open.result;
          if (!database.objectStoreNames.contains(storeName)) {
            database.createObjectStore(storeName).createIndex(BY_GAME, "gameId", { unique: false });
          }
        };
        open.onsuccess = () => {
          const database = open.result;
          // Deleted elsewhere (a newer version's store replacing it): let it.
          database.onversionchange = () => {
            database.close();
            opening = null;
          };
          resolve(database);
        };
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(new Error("The local store is open elsewhere."));
      }).catch((error) => {
        opening = null;
        throw error;
      });
    }
    return opening;
  };
  const store = async (mode) => (await db()).transaction(storeName, mode).objectStore(storeName);
  return {
    store,
    rowsOf: async (gameId) => (await request((await store("readonly")).index(BY_GAME).getAll(String(gameId)))) || [],
    async removeGame(gameId) {
      const objects = await store("readwrite");
      const keys = await request(objects.index(BY_GAME).getAllKeys(String(gameId)));
      await Promise.all((keys || []).map((key) => request(objects.delete(key))));
    },
    async close() {
      if (!opening) return;
      const database = await opening.catch(() => null);
      database?.close();
      opening = null;
    },
  };
};
