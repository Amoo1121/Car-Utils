import { afterEach, expect, it, vi } from "vitest";
import { normalizeStore } from "../carData";
import { createDefaultCloudSyncConfig, saveCloudSyncConfig, syncStoreWithCloud } from "../cloudSync";

const doc = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@cloudbase/js-sdk", () => ({
  default: { init: () => ({ database: () => ({ collection: () => ({ doc: () => doc }) }) }) },
}));

const config = { ...createDefaultCloudSyncConfig(), syncKey: "sample-sync-key", accessKey: "sample-access" };
function ledger(id: string, email: string) {
  return normalizeStore({
    users: [{ id, email }], currentUserId: id,
    vehicles: [{ id: "vehicle-" + id, userId: id, nickname: "Private car" }],
  });
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("round-trips encrypted v1 documents across local account IDs without saving credentials", async () => {
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { setItem, getItem: () => null });
  saveCloudSyncConfig(config, "a");
  expect(setItem.mock.calls[0][0]).toBe("car-utils-cloud-sync-config-v1:a");
  expect(setItem.mock.calls[0][1]).not.toContain(config.syncKey);
  expect(setItem.mock.calls[0][1]).not.toContain(config.accessKey);

  doc.get.mockResolvedValueOnce({ data: [] });
  await syncStoreWithCloud(ledger("a", "owner@example.com"), config);
  const document = doc.set.mock.calls[0][0];
  expect(document).toMatchObject({
    encrypted: true, documentVersion: 1, schemaVersion: 1,
    crypto: { algorithm: "AES-GCM", kdf: "PBKDF2", hash: "SHA-256", iterations: 120000 },
  });
  expect(JSON.stringify(document)).not.toContain("Private car");
  expect(JSON.stringify(document)).not.toContain(config.syncKey);
  doc.get.mockResolvedValue({ data: [document] });
  const result = await syncStoreWithCloud(ledger("b", "owner@example.com"), config);
  expect(result.mergedStore.currentUserId).toBe("b");
  expect(result.mergedStore.vehicles.map((v) => v.userId)).toEqual(["b", "b"]);
  await expect(syncStoreWithCloud(ledger("c", "another@example.com"), config)).rejects.toThrow(/当前账户/);
  expect(doc.set).toHaveBeenCalledTimes(2);
});

it("does not overwrite an unsupported document or an unreadable remote", async () => {
  doc.get.mockResolvedValueOnce({ data: [{ documentVersion: 2 }] }).mockRejectedValueOnce(Error("offline"));
  const local = ledger("a", "owner@example.com");
  await expect(syncStoreWithCloud(local, config)).rejects.toThrow(/版本/);
  await expect(syncStoreWithCloud(local, config)).rejects.toThrow(/offline/);
  expect(doc.set).not.toHaveBeenCalled();
});
