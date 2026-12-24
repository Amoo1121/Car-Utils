import { normalizeStore, type Store } from "../shared/carData";
import { validateImportShape } from "../domain/store/migration";
import type { PutStoreOptions, RemoteStoreRepository, RemoteStoreSnapshot } from "./storeRepository";

type FetchLike = typeof fetch;

export class AccountChangedError extends Error {}

export class StoreVersionConflictError extends Error {
  constructor(readonly remoteSnapshot: RemoteStoreSnapshot | null) {
    super("Remote store version conflict.");
    this.name = "StoreVersionConflictError";
  }
}

export class HttpStoreRepository implements RemoteStoreRepository {
  constructor(
    private readonly baseUrl = getDefaultApiBaseUrl(),
    private readonly fetcher: FetchLike = fetch,
    private readonly accountId?: string,
  ) {}

  async getStore() {
    const response = await this.request(this.resolveUrl("/api/store"), {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });

    if (response.status === 404) {
      const body = await response.json();
      if (body?.store === null) return null;
      throw new Error("账本 API 不存在，请更新本机服务。");
    }
    if (!response.ok) {
      throw new Error(`Failed to load store from local API: HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (!this.accountId && payload?.store === null) return null;
    return this.snapshot(response, payload);
  }

  async putStore(store: Store, options: PutStoreOptions = {}) {
    const headers = new Headers({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    if (typeof options.expectedVersion === "number") {
      headers.set("If-Match", String(options.expectedVersion));
    } else if (options.expectedVersion === null) {
      headers.set("If-None-Match", "*");
    }

    const response = await this.request(this.resolveUrl("/api/store"), {
      method: "PUT",
      headers,
      body: JSON.stringify(store),
    });

    if (response.status === 409) {
      const payload = await response.json();
      throw new StoreVersionConflictError(payload?.store ? this.snapshot(response, payload) : null);
    }
    if (!response.ok) {
      throw new Error(`Failed to save store to local API: HTTP ${response.status}`);
    }

    return this.snapshot(response, await response.json());
  }

  private snapshot(response: Response, payload: unknown): RemoteStoreSnapshot {
    const value = unwrapStorePayload(payload);
    const metadata = readStoreMetadata(response, payload);
    if (this.accountId) {
      validateImportShape(value);
      if (!Array.isArray((value as Partial<Store>).users) || !metadata.version) {
        throw new Error("账本或版本信息不完整，已暂停写入");
      }
    }
    return { store: normalizeStore(value), ...metadata };
  }

  private resolveUrl(path: string) {
    const normalizedBaseUrl = this.baseUrl.replace(/\/$/, "");
    return normalizedBaseUrl ? `${normalizedBaseUrl}${path}` : path;
  }

  private async request(input: RequestInfo | URL, init?: RequestInit) {
    const fetcher = this.fetcher;
    const headers = new Headers(init?.headers);
    if (this.accountId) headers.set("X-Car-Utils-Account", this.accountId);
    const response = await fetcher(input, {
      ...init, headers, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 412) throw new AccountChangedError("登录已过期或账户已切换");
    return response;
  }
}

export function createHttpStoreRepository(baseUrl?: string, fetcher?: FetchLike) {
  return new HttpStoreRepository(baseUrl, fetcher);
}

function getDefaultApiBaseUrl() {
  return import.meta.env.VITE_CAR_UTILS_API_BASE_URL ?? "";
}

function unwrapStorePayload(payload: unknown) {
  if (payload && typeof payload === "object" && "store" in payload) {
    return (payload as { store?: unknown }).store ?? null;
  }

  return payload;
}

function readStoreMetadata(response: Response, payload?: unknown) {
  const payloadRecord = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const version = parseIntegerHeader(response.headers.get("x-car-utils-store-version")) ?? parsePayloadInteger(payloadRecord.version);
  const updatedAt = parseIntegerHeader(response.headers.get("x-car-utils-updated-at")) ?? parsePayloadInteger(payloadRecord.updatedAt);

  return {
    ...(version == null ? {} : { version }),
    ...(updatedAt == null ? {} : { updatedAt }),
  };
}

function parseIntegerHeader(value: string | null) {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

function parsePayloadInteger(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}
