import {
  DATA_SCHEMA_VERSION,
  normalizeStore,
  normalizeEmail,
  type Store,
} from "./carData";
import { previewLedgerImport } from "../domain/store/importLedger";
import { validateImportShape } from "../domain/store/migration";

export const CLOUD_SYNC_CONFIG_KEY = "car-utils-cloud-sync-config-v1";

const DEFAULT_COLLECTION_NAME = "car_utils_sync";
const DEFAULT_CLOUDBASE_ENV_ID = "car-utils-sync-d8gc5l3xlb8350cdf";
const CLOUD_DOCUMENT_VERSION = 1;
const KDF_ITERATIONS = 120_000;

export type CloudSyncConfig = {
  provider: "cloudbase";
  envId: string;
  region: string;
  accessKey?: string;
  collectionName: string;
  syncKey: string;
};

export type CloudSyncResult = {
  mergedStore: Store;
  documentId: string;
  remoteFound: boolean;
  remoteUpdatedAt?: number;
  syncedAt: number;
};

type CloudSyncDocument = {
  app?: "car-utils";
  documentVersion?: number;
  syncDocumentId?: string;
  schemaVersion?: number;
  encrypted?: boolean;
  updatedAt?: number;
  store?: unknown;
  payload?: string;
  crypto?: {
    algorithm: "AES-GCM";
    kdf: "PBKDF2";
    hash: "SHA-256";
    iterations: number;
    salt: string;
    iv: string;
  };
};

export function createDefaultCloudSyncConfig(): CloudSyncConfig {
  return {
    provider: "cloudbase",
    envId: DEFAULT_CLOUDBASE_ENV_ID,
    region: "ap-shanghai",
    accessKey: "",
    collectionName: DEFAULT_COLLECTION_NAME,
    syncKey: "",
  };
}

export function loadCloudSyncConfig(accountId?: string): CloudSyncConfig {
  try {
    const raw = localStorage.getItem(accountId ? CLOUD_SYNC_CONFIG_KEY + ":" + accountId : CLOUD_SYNC_CONFIG_KEY);
    if (!raw) return createDefaultCloudSyncConfig();
    return normalizeCloudSyncConfig(JSON.parse(raw));
  } catch {
    return createDefaultCloudSyncConfig();
  }
}

export function saveCloudSyncConfig(config: CloudSyncConfig, accountId: string) {
  const settings = { ...normalizeCloudSyncConfig(config), syncKey: "", accessKey: "" };
  localStorage.setItem(CLOUD_SYNC_CONFIG_KEY + ":" + accountId, JSON.stringify(settings));
}

/** Only offer legacy credentials when this ledger previously synced to that document. */
export async function previousCloudConfig(documentId?: string) {
  if (!documentId || !globalThis.crypto?.subtle) return;
  const legacy = loadCloudSyncConfig();
  if (legacy.syncKey && await makeSyncDocumentId(legacy.syncKey) === documentId) return legacy;
}

export function validateCloudSyncConfig(config: CloudSyncConfig) {
  const normalizedConfig = normalizeCloudSyncConfig(config);
  if (!normalizedConfig.envId) return "请填写 CloudBase 环境 ID。";
  if (!normalizedConfig.syncKey || normalizedConfig.syncKey.length < 8) {
    return "请填写至少 8 位的同步密钥。两台设备需要使用同一个密钥。";
  }
  if (!/^[A-Za-z][A-Za-z0-9_-]{1,63}$/.test(normalizedConfig.collectionName)) {
    return "集合名需要以字母开头，只能包含字母、数字、下划线或短横线。";
  }
  return "";
}

export async function syncStoreWithCloud(localStore: Store, config: CloudSyncConfig): Promise<CloudSyncResult> {
  const normalizedConfig = normalizeCloudSyncConfig(config);
  const validationError = validateCloudSyncConfig(normalizedConfig);
  if (validationError) throw new Error(validationError);

  ensureWebCrypto();

  const documentId = await makeSyncDocumentId(normalizedConfig.syncKey);
  const cloudbaseApp = await createCloudBaseClient(normalizedConfig);
  const database = cloudbaseApp.database();
  const documentRef = database.collection(normalizedConfig.collectionName).doc(documentId);
  const remoteDocument = await readCloudDocument(documentRef);
  const remoteStore = remoteDocument ? await readRemoteStore(remoteDocument, normalizedConfig.syncKey) : null;
  if (remoteDocument && !remoteStore) throw new Error("云端文档格式无法识别，已停止同步。");
  const owner = localStore.users.find((user) => user.id === localStore.currentUserId);
  if (remoteStore && (!owner || remoteStore.users.length !== 1 ||
      (remoteStore.users[0].id !== owner.id && normalizeEmail(remoteStore.users[0].email) !== normalizeEmail(owner.email)))) {
    throw new Error("云端账本不属于当前账户，已停止同步，请核对同步密钥。");
  }
  const syncedAt = Date.now();
  const merged = remoteStore ? previewLedgerImport(localStore, remoteStore) : null;
  if (merged?.counts.excluded) throw new Error("云端包含其他账户的记录，已停止同步。");
  const mergedBase = merged?.store ?? normalizeStore(localStore);
  const mergedStore = normalizeStore({
    ...mergedBase,
    syncState: {
      ...(mergedBase.syncState ?? { pendingChanges: [], cloudEnabled: true }),
      pendingChanges: mergedBase.syncState?.pendingChanges ?? [],
      cloudEnabled: true,
      cloudUserId: documentId,
      lastPulledAt: syncedAt,
      lastPushedAt: syncedAt,
      lastSyncAt: syncedAt,
    },
  });
  const salt = remoteDocument?.crypto?.salt ? base64ToBytes(remoteDocument.crypto.salt) : undefined;
  const encryptedDocument = await encryptStore(mergedStore, normalizedConfig.syncKey, documentId, salt);

  await documentRef.set(encryptedDocument);

  return {
    mergedStore,
    documentId,
    remoteFound: Boolean(remoteStore),
    remoteUpdatedAt: remoteDocument?.updatedAt,
    syncedAt,
  };
}

function normalizeCloudSyncConfig(value: Partial<CloudSyncConfig> | unknown): CloudSyncConfig {
  const config = value && typeof value === "object" ? (value as Partial<CloudSyncConfig>) : {};
  return {
    provider: "cloudbase",
    envId: config.envId?.trim() ?? "",
    region: config.region?.trim() || "ap-shanghai",
    accessKey: config.accessKey?.trim() ?? "",
    collectionName: config.collectionName?.trim() || DEFAULT_COLLECTION_NAME,
    syncKey: config.syncKey ?? "",
  };
}

async function createCloudBaseClient(config: CloudSyncConfig) {
  const cloudbaseModule: any = await import("@cloudbase/js-sdk");
  const cloudbase = cloudbaseModule.default ?? cloudbaseModule;
  const app = cloudbase.init({
    env: config.envId,
    region: config.region,
    ...(config.accessKey ? { accessKey: config.accessKey } : {}),
  });

  if (!config.accessKey) {
    const auth = typeof app.auth === "function" ? app.auth({ persistence: "local" }) : app.auth;
    if (auth?.signInAnonymously) {
      try {
        let loginState = null;
        try {
          loginState = auth.getLoginState ? await auth.getLoginState() : null;
        } catch {
          loginState = null;
        }

        if (!loginState) {
          const signInResult = await auth.signInAnonymously({});
          if (signInResult?.error) {
            throw new Error(getErrorMessage(signInResult.error));
          }
        }
      } catch (error) {
        throw new Error(`CloudBase 匿名登录失败：${getErrorMessage(error)}`);
      }
    }
  }

  return app;
}

async function readCloudDocument(documentRef: any): Promise<CloudSyncDocument | null> {
  try {
    const result = await documentRef.get();
    const data = result?.data;
    const document = Array.isArray(data) ? data[0] : data;
    return document && typeof document === "object" && Object.keys(document).length > 0
      ? (document as CloudSyncDocument)
      : null;
  } catch (error) {
    if (isMissingDocumentError(error)) return null;
    throw new Error(`读取云端数据失败：${getErrorMessage(error)}`);
  }
}

async function readRemoteStore(document: CloudSyncDocument, syncKey: string) {
  if ((document.documentVersion != null && document.documentVersion !== CLOUD_DOCUMENT_VERSION) ||
      (document.schemaVersion ?? 0) > DATA_SCHEMA_VERSION) {
    throw new Error("云端文档版本不兼容，已停止同步。");
  }
  if (document.encrypted && (!document.payload || !document.crypto)) throw new Error("云端文档不完整。");
  if (document.encrypted && document.payload && document.crypto) {
    return decryptStore(document, syncKey);
  }

  if (document.store) {
    validateImportShape(document.store);
    return normalizeStore(document.store);
  }
  return null;
}

async function encryptStore(
  store: Store,
  syncKey: string,
  documentId: string,
  existingSalt?: Uint8Array,
): Promise<CloudSyncDocument> {
  const salt = existingSalt ?? crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(syncKey, salt);
  const payload = new TextEncoder().encode(JSON.stringify(normalizeStore(store)));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: bytesToArrayBuffer(iv) },
    key,
    bytesToArrayBuffer(payload),
  );

  return {
    app: "car-utils",
    documentVersion: CLOUD_DOCUMENT_VERSION,
    syncDocumentId: documentId,
    schemaVersion: DATA_SCHEMA_VERSION,
    encrypted: true,
    updatedAt: Date.now(),
    crypto: {
      algorithm: "AES-GCM",
      kdf: "PBKDF2",
      hash: "SHA-256",
      iterations: KDF_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
    },
    payload: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptStore(document: CloudSyncDocument, syncKey: string) {
  if (!document.crypto?.salt || !document.crypto.iv || !document.payload) {
    throw new Error("云端同步文档缺少加密信息。");
  }

  try {
    const salt = base64ToBytes(document.crypto.salt);
    const iv = base64ToBytes(document.crypto.iv);
    const key = await deriveAesKey(syncKey, salt, document.crypto.iterations);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytesToArrayBuffer(iv) },
      key,
      bytesToArrayBuffer(base64ToBytes(document.payload)),
    );
    const value = JSON.parse(new TextDecoder().decode(decrypted));
    validateImportShape(value);
    return normalizeStore(value);
  } catch (error) {
    throw new Error(`无法解密云端数据，请检查同步密钥是否一致：${getErrorMessage(error)}`);
  }
}

async function deriveAesKey(syncKey: string, salt: Uint8Array, iterations = KDF_ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    bytesToArrayBuffer(new TextEncoder().encode(syncKey)),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: bytesToArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function makeSyncDocumentId(syncKey: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytesToArrayBuffer(new TextEncoder().encode(`car-utils:${syncKey}`)),
  );
  return `car_utils_${bytesToHex(new Uint8Array(digest)).slice(0, 48)}`;
}

function ensureWebCrypto() {
  if (typeof crypto === "undefined" || !crypto.subtle || !crypto.getRandomValues) {
    throw new Error("云同步需要 HTTPS 或 localhost 环境，以启用浏览器加密能力。当前页面可以继续本地记录和 JSON 备份。");
  }
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function isMissingDocumentError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes("document not found") ||
    message.includes("document does not exist") ||
    message.includes("db_doc_not_found")
  );
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const details = error as Record<string, unknown>;
    return String(details.msg ?? details.errMsg ?? details.error_description ?? details.error ?? details.code ?? "未知错误");
  }
  return String(error || "未知错误");
}
