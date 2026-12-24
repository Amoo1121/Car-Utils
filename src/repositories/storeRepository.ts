import type { Store } from "../shared/carData";

export type PersistenceStatus =
  | "saving"
  | "session_changed"
  | "backup_unavailable"
  | "save_failed"
  | "backend_connected"
  | "backend_empty_importing_legacy"
  | "backend_persisted"
  | "backend_unavailable_using_local_backup"
  | "save_failed_local_backup_only";

export type PersistenceStatusSnapshot = {
  status: PersistenceStatus;
  updatedAt: number;
  error?: Error;
};

export type PersistenceStatusListener = (snapshot: PersistenceStatusSnapshot) => void;

export type StoreLoadSource = "remote" | "legacy" | "empty";

export type StoreLoadResult = {
  store: Store;
  source: StoreLoadSource;
  remoteAvailable: boolean;
  migratedFromLegacy: boolean;
  persistenceStatus: PersistenceStatusSnapshot;
  error?: Error;
};

export type RemoteStoreSnapshot = {
  store: Store;
  version?: number;
  updatedAt?: number;
};

export type PutStoreOptions = {
  expectedVersion?: number | null;
};

export interface RemoteStoreRepository {
  getStore(): Promise<RemoteStoreSnapshot | null>;
  putStore(store: Store, options?: PutStoreOptions): Promise<RemoteStoreSnapshot>;
}

export type LegacyStoreSnapshot = {
  store: Store;
  savedAt?: number;
  pending?: boolean;
};

export type SaveLegacyStoreOptions = {
  savedAt?: number;
  pending?: boolean;
};

export interface LegacyStoreRepository {
  loadLegacyStore(): Store | null;
  loadLegacyStoreSnapshot(): LegacyStoreSnapshot | null;
  saveLegacyStore(store: Store, options?: SaveLegacyStoreOptions): void;
}

export interface StoreRepository {
  load(): Promise<StoreLoadResult>;
  save(store: Store): Promise<Store | undefined>;
  replace(store: Store): Promise<void>;
  getPersistenceStatus(): PersistenceStatusSnapshot | null;
  subscribePersistenceStatus(listener: PersistenceStatusListener): () => void;
}
