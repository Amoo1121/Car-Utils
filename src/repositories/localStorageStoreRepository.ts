import { STORAGE_KEY, type Store } from "../shared/carData";
import { migrateData, validateImportShape } from "../domain/store/migration";
import type { LegacyStoreRepository, SaveLegacyStoreOptions } from "./storeRepository";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export class LocalStorageStoreRepository implements LegacyStoreRepository {
  private readonly metadataKey: string;
  private unreadable = false;

  constructor(
    private readonly storage: StorageLike | null = getBrowserLocalStorage(),
    private readonly storageKey = STORAGE_KEY,
  ) {
    this.metadataKey = `${storageKey}:metadata`;
  }

  loadLegacyStore() {
    return this.loadLegacyStoreSnapshot()?.store ?? null;
  }

  loadLegacyStoreSnapshot() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return null;
      const value = JSON.parse(raw);
      validateImportShape(value);
      if (!Array.isArray(value.users)) throw new Error("浏览器备份缺少账户列表");
      // Undated pre-auth rows must not overwrite newer edits or tombstones on sign-in.
      const store = migrateData(value, this.storageKey === STORAGE_KEY ? 1 : Date.now());
      this.unreadable = false;
      return { store, ...this.readMetadata() };
    } catch (error) {
      this.unreadable = true;
      console.warn("Cannot read browser backup; preserving the original.", error);
      return null;
    }
  }

  loadPreAuthBackup(userId: string, empty: boolean) {
    const key = this.storageKey + ":claimed:" + encodeURIComponent(userId);
    const store = this.loadLegacyStore();
    if (!store || (!empty && this.storage?.getItem(key))) return null;
    return {
      store,
      markImported: () => {
        try {
          this.storage?.setItem(key, "1");
        } catch (error) {
          console.warn("Could not mark legacy import complete.", error);
        }
      },
    };
  }

  saveLegacyStore(store: Store, options: SaveLegacyStoreOptions = {}) {
    if (!this.storage || this.unreadable) throw new Error("浏览器备份不可写");
    const metadata = JSON.stringify({ savedAt: options.savedAt ?? Date.now(), pending: options.pending ?? true });
    // An interrupted write must err on the side of replaying, never acknowledging early.
    if (options.pending !== false) this.storage.setItem(this.metadataKey, metadata);
    this.storage.setItem(this.storageKey, JSON.stringify(store));
    if (options.pending === false) this.storage.setItem(this.metadataKey, metadata);
  }

  private readMetadata() {
    try {
      const raw = this.storage?.getItem(this.metadataKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return {
        savedAt: Number.isFinite(parsed.savedAt) ? parsed.savedAt as number : undefined,
        pending: typeof parsed.pending === "boolean" ? parsed.pending : undefined,
      };
    } catch {
      return { pending: true };
    }
  }
}

export function createLocalStorageStoreRepository(storage?: StorageLike | null, storageKey = STORAGE_KEY) {
  return new LocalStorageStoreRepository(storage, storageKey);
}

function getBrowserLocalStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
