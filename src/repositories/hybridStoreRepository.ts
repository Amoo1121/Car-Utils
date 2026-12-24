import { STORAGE_KEY, mergeStores, normalizeStore, type Store } from "../shared/carData";
import { hasNewerEntities } from "../domain/store/merge";
import {
  AccountChangedError,
  HttpStoreRepository,
  StoreVersionConflictError,
  createHttpStoreRepository,
} from "./httpStoreRepository";
import { createLocalStorageStoreRepository } from "./localStorageStoreRepository";
import type {
  LegacyStoreRepository,
  PersistenceStatus,
  PersistenceStatusListener,
  PersistenceStatusSnapshot,
  RemoteStoreSnapshot,
  RemoteStoreRepository,
  StoreLoadResult,
  StoreRepository,
} from "./storeRepository";

export class HybridStoreRepository implements StoreRepository {
  private queue = Promise.resolve();
  private persistenceStatus: PersistenceStatusSnapshot | null = null;
  private readonly listeners = new Set<PersistenceStatusListener>();
  private revision = 0;
  private remote?: RemoteStoreSnapshot | null;
  private unsaved?: Store;

  constructor(
    private readonly remoteRepository: RemoteStoreRepository,
    private readonly legacyRepository: LegacyStoreRepository,
  ) {}

  // Reads must share the write queue: a late GET cannot roll the revision back.
  private enqueue<T>(operation: () => Promise<T>) {
    const result = this.queue.then(operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  load() {
    const revision = this.revision;
    return this.enqueue(() => this.read(revision));
  }

  private async read(revision: number): Promise<StoreLoadResult> {
    let recovery = this.unsaved;
    try {
      const remote = await this.remoteRepository.getStore();
      this.remote = remote;
      const backup = this.legacyRepository.loadLegacyStoreSnapshot();
      // Old backups had only a timestamp; new backups explicitly record pending writes.
      if (
        backup &&
        (!remote ||
          backup.pending ||
          (backup.pending == null &&
            backup.savedAt != null &&
            (hasNewerEntities(backup.store, remote.store) || (backup.savedAt ?? 0) > (remote.updatedAt ?? Infinity))))
      ) {
        recovery = combine(recovery, normalizeStore(backup.store));
      }
      if (recovery && revision === this.revision) {
        recovery = combine(recovery, remote?.store);
        this.unsaved = recovery;
        this.status("backend_empty_importing_legacy");
        const saved = await this.write(recovery);
        this.acknowledge(saved, revision);
        return {
          store: saved.store,
          source: "legacy",
          remoteAvailable: true,
          migratedFromLegacy: true,
          persistenceStatus: this.persistenceStatus!,
        };
      }
      if (revision === this.revision) {
        const backedUp = !remote || this.backup(remote.store, false, remote.updatedAt);
        this.status(backedUp ? "backend_connected" : "backup_unavailable");
      }
      return {
        store: remote?.store ?? normalizeStore(undefined),
        source: remote ? "remote" : "empty",
        remoteAvailable: true,
        migratedFromLegacy: false,
        persistenceStatus: this.persistenceStatus!,
      };
    } catch (reason) {
      const error = asError(reason);
      console.warn("Could not reconcile local ledger.", error);
      const backup = this.legacyRepository.loadLegacyStore();
      const store = recovery ?? backup;
      if (revision === this.revision) {
        this.status(
          recovery && !this.backup(recovery, true)
            ? "save_failed"
            : error instanceof AccountChangedError
              ? "session_changed"
              : "backend_unavailable_using_local_backup",
          error,
        );
      }
      return {
        store: store ?? normalizeStore(undefined),
        source: store ? "legacy" : "empty",
        error,
        remoteAvailable: false,
        migratedFromLegacy: false,
        persistenceStatus: this.persistenceStatus!,
      };
    }
  }

  save(value: Store) {
    const revision = ++this.revision;
    const backup = this.legacyRepository.loadLegacyStoreSnapshot();
    let next = normalizeStore(value);
    if (backup?.pending) next = combine(next, backup.store);
    this.unsaved = next;
    this.backup(next, true);
    this.status("saving");

    return this.enqueue(async () => {
      try {
        // Another tab's entities from a previous conflict may not yet be visible to the editor.
        if (this.remote === undefined) this.remote = await this.remoteRepository.getStore();
        next = combine(next, this.remote?.store);
        const saved = await this.write(next);
        this.acknowledge(saved, revision);
        return revision === this.revision && hasNewerEntities(saved.store, value) ? saved.store : undefined;
      } catch (reason) {
        const error = asError(reason);
        console.warn("Could not save ledger.", error);
        if (revision === this.revision) {
          this.unsaved = next;
          const backedUp = this.backup(next, true);
          this.status(
            !backedUp
              ? "save_failed"
              : error instanceof AccountChangedError
                ? "session_changed"
                : "save_failed_local_backup_only",
            error,
          );
        }
        return undefined;
      }
    });
  }

  async replace(store: Store) {
    await this.save(store);
  }

  private backup(store: Store, pending: boolean, savedAt?: number) {
    try {
      const shared = this.legacyRepository.loadLegacyStoreSnapshot();
      if (shared?.pending && hasNewerEntities(shared.store, store)) {
        store = mergeStores(store, shared.store);
        pending = true;
      }
      this.legacyRepository.saveLegacyStore(store, { savedAt, pending });
      return true;
    } catch (error) {
      console.warn("Cannot update browser backup.", error);
      return false;
    }
  }

  private async write(store: Store): Promise<RemoteStoreSnapshot> {
    try {
      return await this.remoteRepository.putStore(store, { expectedVersion: this.remote?.version ?? null });
    } catch (error) {
      if (!(error instanceof StoreVersionConflictError) || !error.remoteSnapshot) throw error;
      this.remote = error.remoteSnapshot;
      const merged = mergeStores(this.remote.store, store);
      return this.remoteRepository.putStore(merged, { expectedVersion: this.remote.version });
    }
  }

  private acknowledge(snapshot: RemoteStoreSnapshot, revision: number) {
    this.remote = snapshot;
    if (revision !== this.revision) return;
    this.unsaved = undefined;
    this.status(this.backup(snapshot.store, false, snapshot.updatedAt) ? "backend_persisted" : "backup_unavailable");
  }

  getPersistenceStatus() {
    return this.persistenceStatus;
  }

  subscribePersistenceStatus(listener: PersistenceStatusListener) {
    this.listeners.add(listener);
    if (this.persistenceStatus) listener(this.persistenceStatus);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private status(status: PersistenceStatus, error?: Error) {
    this.persistenceStatus = { status, updatedAt: Date.now(), error };
    this.listeners.forEach((listener) => listener(this.persistenceStatus!));
  }
}

function combine(local: Store | undefined, incoming: Store | undefined): Store {
  if (!local) return incoming!;
  return incoming && hasNewerEntities(incoming, local) ? mergeStores(local, incoming) : local;
}

export function createHybridStoreRepository(
  remoteRepository: RemoteStoreRepository = createHttpStoreRepository(),
  legacyRepository: LegacyStoreRepository = createLocalStorageStoreRepository(),
) {
  return new HybridStoreRepository(remoteRepository, legacyRepository);
}

export function createAuthenticatedStoreRepository(userId: string) {
  return createHybridStoreRepository(
    new HttpStoreRepository(undefined, fetch, userId),
    createLocalStorageStoreRepository(undefined, `${STORAGE_KEY}:auth:${encodeURIComponent(userId)}`),
  );
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error || "Unknown store repository error"));
}
