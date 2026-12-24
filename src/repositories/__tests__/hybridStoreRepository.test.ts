import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeStore, type Store } from "../../shared/carData";
import { HybridStoreRepository } from "../hybridStoreRepository";
import { HttpStoreRepository, StoreVersionConflictError } from "../httpStoreRepository";
import { LocalStorageStoreRepository } from "../localStorageStoreRepository";
import type {
  LegacyStoreRepository,
  PutStoreOptions,
  RemoteStoreRepository,
  RemoteStoreSnapshot,
  SaveLegacyStoreOptions,
} from "../storeRepository";

class MemoryRemoteRepository implements RemoteStoreRepository {
  savedStore: Store | null = null;
  version: number | undefined;
  updatedAt: number | undefined;

  constructor(
    private store: Store | null,
    private readonly shouldFail = false,
    metadata: { version?: number; updatedAt?: number } = {},
  ) {
    this.version = metadata.version;
    this.updatedAt = metadata.updatedAt;
  }

  async getStore() {
    if (this.shouldFail) throw new Error("API unavailable");
    return this.store
      ? {
          store: this.store,
          version: this.version,
          updatedAt: this.updatedAt,
        }
      : null;
  }

  async putStore(store: Store, options: PutStoreOptions = {}) {
    if (this.shouldFail) throw new Error("API unavailable");
    if (typeof options.expectedVersion === "number" && this.version !== options.expectedVersion) {
      throw new StoreVersionConflictError(this.store ? { store: this.store, version: this.version, updatedAt: this.updatedAt } : null);
    }
    if (options.expectedVersion === null && this.store) {
      throw new StoreVersionConflictError({ store: this.store, version: this.version, updatedAt: this.updatedAt });
    }
    this.savedStore = normalizeStore(store);
    this.store = this.savedStore;
    this.version = (this.version ?? 0) + 1;
    this.updatedAt = Date.now();
    return {
      store: this.savedStore,
      version: this.version,
      updatedAt: this.updatedAt,
    };
  }

  setRemoteSnapshot(store: Store, metadata: { version?: number; updatedAt?: number }) {
    this.store = store;
    this.version = metadata.version;
    this.updatedAt = metadata.updatedAt;
  }
}

class MemoryLegacyRepository implements LegacyStoreRepository {
  savedStore: Store | null = null;
  savedAt: number | undefined;

  constructor(
    private readonly store: Store | null,
    savedAt?: number,
  ) {
    this.savedAt = savedAt;
  }

  loadLegacyStore() {
    return this.loadLegacyStoreSnapshot()?.store ?? null;
  }

  loadLegacyStoreSnapshot() {
    if (!this.store) return null;
    return {
      store: this.store,
      savedAt: this.savedAt,
    };
  }

  saveLegacyStore(store: Store, options: SaveLegacyStoreOptions = {}) {
    this.savedStore = normalizeStore(store);
    this.savedAt = options.savedAt ?? Date.now();
  }
}

class DeferredRemoteRepository implements RemoteStoreRepository {
  requests: Array<{
    store: Store;
    resolve: (snapshot: RemoteStoreSnapshot) => void;
  }> = [];
  savedStores: Store[] = [];
  private version = 0;

  async getStore() {
    return null;
  }

  async putStore(store: Store) {
    return new Promise<RemoteStoreSnapshot>((resolve) => {
      this.requests.push({
        store: normalizeStore(store),
        resolve,
      });
    });
  }

  resolveNext() {
    const request = this.requests.shift();
    if (!request) throw new Error("No pending save request.");
    this.version += 1;
    this.savedStores.push(request.store);
    request.resolve({
      store: request.store,
      version: this.version,
      updatedAt: Date.now(),
    });
  }
}

describe("HybridStoreRepository", () => {
  it("recovers pending edits despite clock skew and keeps newer remote tombstones", async () => {
    const storage = new Map<string, string>();
    const backup = new LocalStorageStoreRepository({
      getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
    });
    const user = { id: "u", email: "test@example.com" };
    const vehicle = { id: "car", userId: "u", updatedAt: 1 };
    backup.saveLegacyStore(normalizeStore({
      users: [user], vehicles: [vehicle, { ...vehicle, id: "offline" }],
    }), { savedAt: 10, pending: true });
    const remote = new MemoryRemoteRepository(normalizeStore({
      users: [user], vehicles: [{ ...vehicle, deletedAt: 45 }, { ...vehicle, id: "online" }],
    }), false, { version: 2, updatedAt: 5000 });
    const result = await new HybridStoreRepository(remote, backup).load();
    expect(result.store.vehicles.map((v) => v.id).sort()).toEqual(["car", "offline", "online"]);
    expect(remote.savedStore?.vehicles.find((v) => v.id === "car")?.deletedAt).toBe(45);
    expect(backup.loadLegacyStoreSnapshot()?.pending).toBe(false);
  });

  it("distinguishes a full browser cache from failure of both storage paths", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const backup = new LocalStorageStoreRepository({ getItem: () => null, setItem: () => { throw Error("quota"); } });
    const remote = new MemoryRemoteRepository(null);
    const repository = new HybridStoreRepository(remote, backup);
    const value = normalizeStore({ users: [{ id: "u" }] });
    await repository.save(value);
    expect(remote.savedStore).toEqual(value);
    expect(repository.getPersistenceStatus()?.status).toBe("backup_unavailable");
    vi.spyOn(remote, "putStore").mockRejectedValueOnce(Error("down"));
    await repository.save(value);
    expect(repository.getPersistenceStatus()?.status).toBe("save_failed");
    await repository.load();
    expect(repository.getPersistenceStatus()?.status).toBe("backup_unavailable");
    expect(remote.version).toBe(2);
  });

  it("preserves corrupt backups and does not treat a wrong route as an empty ledger", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.fn();
    const legacy = new LocalStorageStoreRepository({ getItem: () => "[]", setItem });
    const repo = new HybridStoreRepository(new MemoryRemoteRepository(normalizeStore({})), legacy);
    expect((await repo.load()).persistenceStatus.status).toBe("backup_unavailable");
    expect(setItem).not.toHaveBeenCalled();
    const http = new HttpStoreRepository("", async () => Response.json({ ok: true }), "u");
    await expect(http.getStore()).rejects.toThrow(/不完整/);
  });

  it("does not replay an edit against a different signed-in account", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const remote = new HttpStoreRepository("", async (_, init) => {
      expect(new Headers(init?.headers).get("X-Car-Utils-Account")).toBe("first");
      return new Response(null, { status: 412 });
    }, "first");
    const backup = new MemoryLegacyRepository(null);
    const repo = new HybridStoreRepository(remote, backup);
    await repo.save(normalizeStore({ users: [{ id: "first" }] }));
    expect(repo.getPersistenceStatus()?.status).toBe("session_changed");
    expect(backup.savedStore?.users[0].id).toBe("first");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("migrates legacy localStorage data to the backend when the backend has no store", async () => {
    const legacyStore = normalizeStore({
      users: [{ id: "legacy_user", name: "Legacy", email: "legacy@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(null);
    const legacyRepository = new MemoryLegacyRepository(legacyStore);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);
    const statuses: string[] = [];
    repository.subscribePersistenceStatus((snapshot) => statuses.push(snapshot.status));

    const result = await repository.load();

    expect(result.source).toBe("legacy");
    expect(result.remoteAvailable).toBe(true);
    expect(result.migratedFromLegacy).toBe(true);
    expect(result.persistenceStatus.status).toBe("backend_persisted");
    expect(repository.getPersistenceStatus()?.status).toBe("backend_persisted");
    expect(statuses).toEqual(["backend_empty_importing_legacy", "backend_persisted"]);
    expect(result.store.users[0].id).toBe("legacy_user");
    expect(remoteRepository.savedStore?.users[0].id).toBe("legacy_user");
    expect(legacyRepository.savedStore?.users[0].id).toBe("legacy_user");
  });

  it("prefers backend data when the backend already has a store", async () => {
    const remoteStore = normalizeStore({
      users: [{ id: "remote_user", name: "Remote", email: "remote@example.com" }],
    });
    const legacyStore = normalizeStore({
      users: [{ id: "legacy_user", name: "Legacy", email: "legacy@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(remoteStore);
    const legacyRepository = new MemoryLegacyRepository(legacyStore);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const result = await repository.load();

    expect(result.source).toBe("remote");
    expect(result.remoteAvailable).toBe(true);
    expect(result.migratedFromLegacy).toBe(false);
    expect(result.persistenceStatus.status).toBe("backend_connected");
    expect(repository.getPersistenceStatus()?.status).toBe("backend_connected");
    expect(result.store.users[0].id).toBe("remote_user");
    expect(remoteRepository.savedStore).toBeNull();
    expect(legacyRepository.savedStore?.users[0].id).toBe("remote_user");
  });

  it("save writes to the backend and keeps a legacy localStorage backup", async () => {
    const store = normalizeStore({
      users: [{ id: "user_1", name: "User", email: "user@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(null);
    const legacyRepository = new MemoryLegacyRepository(null);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    await repository.save(store);

    expect(remoteRepository.savedStore?.users[0].id).toBe("user_1");
    expect(legacyRepository.savedStore?.users[0].id).toBe("user_1");
    expect(repository.getPersistenceStatus()?.status).toBe("backend_persisted");
  });

  it("does not let an older queued save overwrite a newer localStorage backup", async () => {
    const firstStore = normalizeStore({
      users: [{ id: "user_1", name: "First", email: "user@example.com" }],
    });
    const secondStore = normalizeStore({
      users: [{ id: "user_1", name: "Second", email: "user@example.com" }],
    });
    const remoteRepository = new DeferredRemoteRepository();
    const legacyRepository = new MemoryLegacyRepository(null);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const firstSave = repository.save(firstStore);
    const secondSave = repository.save(secondStore);
    await waitForAsyncQueue();

    expect(legacyRepository.savedStore?.users[0].name).toBe("Second");
    expect(remoteRepository.requests).toHaveLength(1);

    remoteRepository.resolveNext();
    await firstSave;
    await waitForAsyncQueue();

    expect(legacyRepository.savedStore?.users[0].name).toBe("Second");
    expect(remoteRepository.requests).toHaveLength(1);

    remoteRepository.resolveNext();
    await secondSave;

    expect(remoteRepository.savedStores.map((store) => store.users[0].name)).toEqual(["First", "Second"]);
    expect(legacyRepository.savedStore?.users[0].name).toBe("Second");
  });

  it("falls back to legacy localStorage when the backend API is unavailable", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const legacyStore = normalizeStore({
      users: [{ id: "legacy_user", name: "Legacy", email: "legacy@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(null, true);
    const legacyRepository = new MemoryLegacyRepository(legacyStore);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const result = await repository.load();

    expect(result.source).toBe("legacy");
    expect(result.remoteAvailable).toBe(false);
    expect(result.error?.message).toBe("API unavailable");
    expect(result.persistenceStatus.status).toBe("backend_unavailable_using_local_backup");
    expect(repository.getPersistenceStatus()?.status).toBe("backend_unavailable_using_local_backup");
    expect(result.store.users[0].id).toBe("legacy_user");
    expect(warning).toHaveBeenCalled();
  });

  it("prefers a newer legacy backup over an older backend store", async () => {
    const remoteStore = normalizeStore({
      users: [{ id: "remote_user", name: "Remote", email: "remote@example.com" }],
    });
    const legacyStore = normalizeStore({
      users: [{ id: "legacy_user", name: "Legacy", email: "legacy@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(remoteStore, false, { version: 1, updatedAt: 100 });
    const legacyRepository = new MemoryLegacyRepository(legacyStore, 200);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const result = await repository.load();

    expect(result.source).toBe("legacy");
    expect(result.migratedFromLegacy).toBe(true);
    expect(result.store.users[0].id).toBe("legacy_user");
    expect(remoteRepository.savedStore?.users[0].id).toBe("legacy_user");
  });

  it("merges and retries once when the backend rejects a stale save version", async () => {
    const remoteStore = normalizeStore({
      users: [{ id: "user_remote", name: "Remote", email: "remote@example.com", createdAt: 1, updatedAt: 1 }],
    });
    const newerRemoteStore = normalizeStore({
      users: [
        { id: "user_remote", name: "Remote", email: "remote@example.com", createdAt: 1, updatedAt: 1 },
        { id: "user_other", name: "Other", email: "other@example.com", createdAt: 2, updatedAt: 2 },
      ],
    });
    const localStore = normalizeStore({
      users: [
        { id: "user_remote", name: "Remote", email: "remote@example.com", createdAt: 1, updatedAt: 1 },
        { id: "user_local", name: "Local", email: "local@example.com", createdAt: 3, updatedAt: 3 },
      ],
    });
    const remoteRepository = new MemoryRemoteRepository(remoteStore, false, { version: 1, updatedAt: 100 });
    const legacyRepository = new MemoryLegacyRepository(null);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    await repository.load();
    remoteRepository.setRemoteSnapshot(newerRemoteStore, { version: 2, updatedAt: 200 });
    // The next keystroke may still have the pre-conflict view of the ledger.
    const first = repository.save(localStore);
    const second = repository.save(localStore);
    await Promise.all([first, second]);
    expect(remoteRepository.version).toBe(4);

    expect(remoteRepository.savedStore?.users.map((user) => user.id).sort()).toEqual([
      "user_local",
      "user_other",
      "user_remote",
    ]);
    expect(repository.getPersistenceStatus()?.status).toBe("backend_persisted");
  });

  it.each([true, false])("recovers a load-time conflict while importing backup (existing Store: %s)", async (exists) => {
    const oldStore = normalizeStore({ users: [{ id: "original", email: "original@example.com" }] });
    const newerStore = normalizeStore({
      users: [...oldStore.users, { id: "remote", email: "remote@example.com", deletedAt: 50, updatedAt: 50 }],
    });
    const legacyStore = normalizeStore({ users: [...oldStore.users, { id: "local", email: "local@example.com" }] });
    const remoteRepository = new MemoryRemoteRepository(exists ? oldStore : null, false, { version: 1, updatedAt: 100 });
    const originalPut = remoteRepository.putStore.bind(remoteRepository);
    vi.spyOn(remoteRepository, "putStore").mockImplementationOnce((store, options) => {
      // Another tab writes after GET and before the backup import PUT.
      remoteRepository.setRemoteSnapshot(newerStore, { version: 2, updatedAt: 300 });
      return originalPut(store, options);
    });
    const legacyRepository = new MemoryLegacyRepository(legacyStore, 200);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const result = await repository.load();

    expect(result.remoteAvailable).toBe(true);
    expect(result.persistenceStatus.status).toBe("backend_persisted");
    expect(result.store.users.map((user) => user.id).sort()).toEqual(["local", "original", "remote"]);
    expect(result.store.users.find((user) => user.id === "remote")?.deletedAt).toBe(50);
    expect(legacyRepository.savedStore).toEqual(result.store);
    expect(remoteRepository.savedStore).toEqual(result.store);
    expect(remoteRepository.putStore).toHaveBeenCalledTimes(2);
  });

  it("keeps a legacy backup and reports save_failed_local_backup_only when backend save fails", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = normalizeStore({
      users: [{ id: "user_1", name: "User", email: "user@example.com" }],
    });
    const remoteRepository = new MemoryRemoteRepository(null, true);
    const legacyRepository = new MemoryLegacyRepository(null);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    await repository.save(store);

    expect(legacyRepository.savedStore?.users[0].id).toBe("user_1");
    expect(repository.getPersistenceStatus()?.status).toBe("save_failed_local_backup_only");
    expect(repository.getPersistenceStatus()?.error?.message).toBe("API unavailable");
    expect(warning).toHaveBeenCalled();
  });

  it("normalizes stores loaded from legacy localStorage before returning and migrating them", async () => {
    const legacyStore = {
      users: [{ id: "legacy_user", name: "Legacy", email: "legacy@example.com" }],
    } as Store;
    const remoteRepository = new MemoryRemoteRepository(null);
    const legacyRepository = new MemoryLegacyRepository(legacyStore);
    const repository = new HybridStoreRepository(remoteRepository, legacyRepository);

    const result = await repository.load();

    expect(result.store.schemaVersion).toBe(1);
    expect(result.store.users[0]).toMatchObject({
      id: "legacy_user",
      type: "user",
      deletedAt: null,
      schemaVersion: 1,
    });
    expect(remoteRepository.savedStore?.users[0].schemaVersion).toBe(1);
  });
});

function waitForAsyncQueue() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
