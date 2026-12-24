import type { FastifyInstance } from "fastify";
import { isLocalSetup, requireAuthenticatedUser } from "./authRoutes.js";
import type { SQLiteAuthRepository } from "./authRepository.js";
import { StoreVersionConflictError, type SQLiteStoreRepository, type StoreRecord } from "./storeRepository.js";

export function registerStoreRoutes(
  app: FastifyInstance,
  repository: SQLiteStoreRepository,
  authRepository: SQLiteAuthRepository,
) {
  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/store", async (request, reply) => {
    const user = requireAuthenticatedUser(request, reply, authRepository);
    if (!user) return;
    if (!matchesAccount(request.headers, user.id)) return reply.code(412).send({ error: "ACCOUNT_CHANGED" });
    let record = repository.getStore(user.id);
    if (!record) {
      const legacy = repository.getLegacyStore(user.email);
      if (legacy && !isLocalSetup(request)) {
        return reply.code(403).send({ error: "LOCAL_IMPORT_REQUIRED", message: "请先在主机上登录并迁移旧账本。" });
      }
      if (legacy) record = repository.saveStore(user.id, legacy, { expectedVersion: null });
    }
    if (!record) {
      return reply.code(404).send({ store: null });
    }

    setStoreVersionHeaders(reply, record);
    return record.store;
  });

  app.put("/api/store", async (request, reply) => {
    const user = requireAuthenticatedUser(request, reply, authRepository);
    if (!user) return;
    if (!matchesAccount(request.headers, user.id)) return reply.code(412).send({ error: "ACCOUNT_CHANGED" });
    try {
      const expectedVersion = parseExpectedVersion(request.headers);
      if (expectedVersion === undefined && repository.getStore(user.id)) {
        return reply.code(428).send({ error: "VERSION_REQUIRED" });
      }
      if (request.headers["x-car-utils-account"]) validateLedger(request.body);
      const savedRecord = repository.saveStore(user.id, request.body, {
        expectedVersion: expectedVersion ?? null,
      });
      setStoreVersionHeaders(reply, savedRecord);
      return reply.code(200).send(savedRecord.store);
    } catch (error) {
      if (error instanceof StoreVersionConflictError) {
        if (error.currentRecord) setStoreVersionHeaders(reply, error.currentRecord);
        return reply.code(409).send({
          error: "STORE_VERSION_CONFLICT",
          store: error.currentRecord?.store ?? null,
          updatedAt: error.currentRecord?.updatedAt,
          version: error.currentRecord?.version,
        });
      }

      if (!(error instanceof TypeError)) throw error;
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid store payload.",
      });
    }
  });
}

function matchesAccount(headers: Record<string, string | string[] | undefined>, id: string) {
  const expected = headers["x-car-utils-account"];
  return expected === undefined || expected === id;
}

function validateLedger(body: unknown) {
  const data = body as Record<string, unknown> | null;
  if (!data || data.schemaVersion !== 1 || !Array.isArray(data.users) || data.users.length !== 1 ||
      !data.currentUserId || data.users[0]?.id !== data.currentUserId) {
    throw new TypeError("Invalid single-account ledger.");
  }
  for (const key of ["vehicles", "fuelRecords", "washRecords", "washProducts", "expenseRecords"]) {
    const records = data[key];
    const ids = new Set<string>();
    if (!Array.isArray(records)) throw new TypeError("Missing collection: " + key);
    for (const item of records) {
      if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id) || item.userId !== data.currentUserId) {
        throw new TypeError("Invalid entity in " + key);
      }
      ids.add(item.id);
    }
  }
}

function parseExpectedVersion(headers: Record<string, string | string[] | undefined>) {
  const ifNoneMatch = readHeader(headers["if-none-match"]);
  if (ifNoneMatch?.trim() === "*") return null;

  const explicitVersion = readHeader(headers["x-car-utils-expected-version"]) ?? readHeader(headers["if-match"]);
  if (!explicitVersion) return undefined;

  const normalizedVersion = explicitVersion.trim().replace(/^"|"$/g, "");
  const version = Number(normalizedVersion);
  if (!Number.isInteger(version) || version < 0) {
    throw new TypeError("Expected store version must be a non-negative integer.");
  }

  return version;
}

function readHeader(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function setStoreVersionHeaders(reply: { header: (name: string, value: string) => unknown }, record: StoreRecord) {
  reply.header("x-car-utils-store-version", String(record.version));
  reply.header("x-car-utils-updated-at", String(record.updatedAt));
}
