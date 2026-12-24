import { useCallback, useEffect, useRef, useState } from "react";
import { mergeStores, normalizeStore, emptyStore, filterActive, type Store } from "../shared/carData";
import { hasNewerEntities } from "../domain/store/merge";
import { mergeAuthenticatedStoreSources, scopeStoreToAuthenticatedUser } from "../domain/user/authStore";
import { createAuthenticatedStoreRepository } from "../repositories/hybridStoreRepository";
import { createLocalStorageStoreRepository } from "../repositories/localStorageStoreRepository";
import { authRepository, type AuthCredentials, type AuthUser } from "../repositories/authRepository";
import type { PersistenceStatusSnapshot, StoreRepository } from "../repositories/storeRepository";

export type SessionStatus = "checking" | "signed_out" | "loading" | "ready" | "unavailable";

const REFRESH_ON_FOCUS_AFTER_MS = 30_000;

/**
 * Owns authentication, the per-user store and its persistence.
 * `commit` always builds on the latest store via a ref, so several mutations in
 * the same tick (e.g. create product + save wash) never overwrite each other.
 */
export function useSession() {
  const [status, setStatus] = useState<SessionStatus>("checking");
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [store, setStore] = useState<Store>(() => normalizeStore(emptyStore));
  const [persistence, setPersistence] = useState<PersistenceStatusSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const storeRef = useRef(store);
  const repositoryRef = useRef<StoreRepository | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const reading = useRef(false);
  const lastSyncRef = useRef(0);
  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;

  const applyStore = useCallback((next: Store) => {
    storeRef.current = next;
    setStore(next);
  }, []);

  const initialize = useCallback(
    async (user: AuthUser, isActive: () => boolean = () => true) => {
      const repository = createAuthenticatedStoreRepository(user.id);
      unsubscribeRef.current?.();
      repositoryRef.current = repository;
      unsubscribeRef.current = repository.subscribePersistenceStatus((snapshot) => {
        if (isActive()) setPersistence(snapshot);
      });

      const result = await repository.load();
      if (!isActive() || repositoryRef.current !== repository) return;
      if (result.persistenceStatus.status === "session_changed" || (!result.remoteAvailable && result.source === "empty")) {
        throw new Error("无法读取当前账户账本，请重新连接。");
      }
      // Data recorded before password accounts existed lives in the unscoped localStorage key.
      const legacy = createLocalStorageStoreRepository().loadPreAuthBackup(user.id, result.source === "empty");
      const merged = mergeAuthenticatedStoreSources(result.store, legacy?.store, user);
      let next = merged.store;
      if (result.source === "empty" || merged.importedLegacy) {
        const reconciled = await repository.save(next);
        if (reconciled) next = scopeStoreToAuthenticatedUser(reconciled, user);
        if (repository.getPersistenceStatus()?.status === "backend_persisted" && merged.importedLegacy) legacy?.markImported();
      }
      lastSyncRef.current = Date.now();
      if (isActive() && repositoryRef.current === repository) applyStore(next);
    },
    [applyStore],
  );

  useEffect(() => {
    let active = true;
    authRepository
      .getSession()
      .then(async (user) => {
        if (!active) return;
        if (!user) {
          setStatus("signed_out");
          return;
        }
        setAuthUser(user);
        setStatus("loading");
        await initialize(user, () => active);
        if (active) setStatus("ready");
      })
      .catch((error) => {
        console.warn("Failed to restore the Car Utils session.", error);
        if (active) setStatus("unavailable");
      });
    return () => {
      active = false;
      unsubscribeRef.current?.();
    };
  }, [initialize]);

  const commit = useCallback(
    (next: Store) => {
      applyStore(next);
      lastSyncRef.current = Date.now();
      const repository = repositoryRef.current;
      void repository?.save(next).then((saved) => {
        const user = authUserRef.current;
        if (saved && user && repository === repositoryRef.current && storeRef.current === next) {
          applyStore(scopeStoreToAuthenticatedUser(saved, user));
        }
      });
    },
    [applyStore],
  );

  const refresh = useCallback(async () => {
    const repository = repositoryRef.current;
    const user = authUserRef.current;
    if (!repository || !user || reading.current) return;
    reading.current = true;
    setRefreshing(true);
    try {
      const result = await repository.load();
      if (repositoryRef.current !== repository || !result.remoteAvailable) return;
      const current = storeRef.current;
      // Keep anything that only exists locally (e.g. saved while the server was down).
      const next = scopeStoreToAuthenticatedUser(mergeStores(current, result.store), user);
      applyStore(next);
      if (hasNewerEntities(current, result.store)) {
        void repository.save(next);
      }
      lastSyncRef.current = Date.now();
    } finally {
      reading.current = false;
      setRefreshing(false);
    }
  }, [applyStore]);

  // A temporary API outage may not trigger a browser online or focus event.
  useEffect(() => {
    if (status !== "ready") return;
    if (
      !["save_failed", "save_failed_local_backup_only", "backend_unavailable_using_local_backup"].includes(
        persistence?.status ?? "",
      )
    )
      return;
    const retry = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(retry, 30_000);
    window.addEventListener("online", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [status, persistence?.status, refresh]);

  useEffect(() => {
    if (persistence?.status !== "save_failed" && persistence?.status !== "saving") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [persistence?.status]);

  // Pick up changes made on another device (e.g. the phone) when the window regains focus.
  useEffect(() => {
    if (status !== "ready") return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastSyncRef.current < REFRESH_ON_FOCUS_AFTER_MS) return;
      if (document.querySelector(".sheet-layer")) return; // never yank data from under an open editor
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh, status]);

  const authenticate = useCallback(
    async (mode: "login" | "register", credentials: AuthCredentials) => {
      const user = mode === "login" ? await authRepository.login(credentials) : await authRepository.register(credentials);
      // Keep the form mounted so the user can see and retry a ledger-load error.
      await initialize(user);
      setAuthUser(user);
      setStatus("ready");
    },
    [initialize],
  );

  const clear = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    repositoryRef.current = null;
    setAuthUser(null);
    applyStore(normalizeStore(emptyStore));
    setPersistence(null);
    setStatus("signed_out");
  }, [applyStore]);

  const logout = useCallback(async () => {
    if (["saving", "save_failed"].includes(repositoryRef.current?.getPersistenceStatus()?.status ?? "")) {
      window.alert("账本尚未保存，请先重试或导出备份。");
      return;
    }
    try {
      await authRepository.logout();
      clear();
    } catch {
      window.alert("无法连接服务，退出未完成。请恢复连接后重试。");
    }
  }, [clear]);

  const updateAuthUser = useCallback(
    (user: AuthUser) => {
      setAuthUser(user);
      commit(scopeStoreToAuthenticatedUser(storeRef.current, user));
    },
    [commit],
  );

  /** Replaces the store (import / cloud sync) while keeping it scoped to the signed-in account. */
  const replaceStore = useCallback(
    (next: Store) => {
      const user = authUserRef.current;
      if (!user || user.id !== authUser?.id || !repositoryRef.current) throw new Error("账户已切换，请重新操作。");
      const merged = mergeStores(storeRef.current, next);
      const scoped = scopeStoreToAuthenticatedUser({ ...merged, syncState: next.syncState ?? merged.syncState }, user);
      commit(scoped);
      return scoped;
    },
    [commit, authUser?.id],
  );

  return {
    status,
    authUser,
    store,
    storeRef,
    persistence,
    refreshing,
    commit,
    refresh,
    authenticate,
    logout,
    clear,
    updateAuthUser,
    replaceStore,
    hasActiveVehicles: filterActive(store.vehicles).length > 0,
  };
}

export type Session = ReturnType<typeof useSession>;
