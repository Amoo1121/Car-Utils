import { describe, expect, it } from "vitest";
import { previewLedgerImport } from "../importLedger";
import { normalizeStore, parseStoreBackup } from "../migration";

describe("ledger import preview", () => {
  const email = "owner@example.com";
  const local = normalizeStore({
    users: [{ id: "current", email }],
    currentUserId: "current",
    vehicles: [{ id: "existing", userId: "current", updatedAt: 10, deletedAt: 20 }],
  });

  it("matches by email without importing other owners or resurrecting deleted vehicles", () => {
    const incoming = normalizeStore({
      users: [{ id: "old", email: email.toUpperCase() }, { id: "foreign", email: "other@example.com" }],
      vehicles: [
        { id: "existing", userId: "old", updatedAt: 15 },
        { id: "additional", userId: "old" },
        { id: "not-mine", userId: "foreign" },
      ],
      washRecords: [{ id: "removed", vehicleId: "existing", userId: "old", deletedAt: 30 }],
      syncState: { cloudEnabled: true, pendingChanges: [] },
    });
    const { store, counts } = previewLedgerImport(local, incoming);
    expect(counts).toEqual({ added: 1, skipped: 1, updated: 0, deleted: 1, excluded: 1 });
    expect(store.vehicles.map((v) => v.userId)).toEqual(["current", "current"]);
    expect(store.vehicles[0].deletedAt).toBe(20);
    expect(store.washRecords[0].deletedAt).toBe(30);
    expect(store.syncState).toEqual(local.syncState);
    expect(local.vehicles).toHaveLength(1);
  });

  it("remaps all aliases when the third user replaces the earlier canonical id", () => {
    const result = normalizeStore({
      users: [
        { id: "a", email, createdAt: 30 },
        { id: "b", email, createdAt: 20 },
        { id: "c", email, createdAt: 10 },
      ],
      vehicles: [{ id: "car", userId: "a" }],
      currentUserId: "b",
    });
    expect(result.currentUserId).toBe("c");
    expect(result.vehicles[0].userId).toBe("c");
  });

  it("rejects foreign, malformed, duplicate and newer ledgers before commit", () => {
    expect(() => previewLedgerImport(local, normalizeStore({ users: [{ id: "other" }] }))).toThrow(/当前账户/);
    expect(() => previewLedgerImport(local, { ...local, vehicles: [...local.vehicles, ...local.vehicles] })).toThrow(/重复/);
    expect(() => parseStoreBackup(JSON.stringify({ users: [], fuelRecords: {} }))).toThrow(/集合/);
    expect(() => parseStoreBackup(JSON.stringify({ washRecords: [{ products: [{ name: {} }] }] }))).toThrow(/耗材/);
    expect(() => parseStoreBackup(JSON.stringify({ washProducts: [{ purchases: [{ capacity: "invalid" }] }] }))).toThrow(/耗材/);
    expect(() => parseStoreBackup(JSON.stringify({ users: [], schemaVersion: 2 }))).toThrow(/版本/);
  });
});
