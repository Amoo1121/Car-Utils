import { collections, mergeStores } from "./merge";
import type { BaseEntity, Store } from "./types";
import { getEntityTime, isDeleted, normalizeEmail } from "./utils";

/** Import business rows only. Account settings, login and local sync state are not portable. */
export function previewLedgerImport(local: Store, incoming: Store) {
  const user = local.users.find((item) => item.id === local.currentUserId);
  const owner = user && incoming.users.find((item) =>
    !isDeleted(item) && (item.id === user.id || (user.email && normalizeEmail(item.email) === normalizeEmail(user.email))));
  if (!user || !owner) throw new Error("备份中没有当前账户，请检查邮箱或切换账户。");
  const counts = { added: 0, updated: 0, deleted: 0, skipped: 0, excluded: 0 };
  function select<T extends BaseEntity & { userId: string }>(items: T[]) {
    const owned = items.filter((item) => item.userId === owner!.id);
    counts.excluded += items.length - owned.length;
    return owned.map((item) => ({ ...item, userId: user!.id }));
  }
  const scoped: Store = {
    ...local,
    vehicles: select(incoming.vehicles),
    fuelRecords: select(incoming.fuelRecords),
    washRecords: select(incoming.washRecords),
    washProducts: select(incoming.washProducts),
    expenseRecords: select(incoming.expenseRecords),
  };
  for (const key of collections) {
    if (key === "users") continue;
    const existing = new Map<string, BaseEntity>(local[key].map((item) => [item.id, item] as const));
    const ids = new Set<string>();
    for (const item of scoped[key]) {
      if (ids.has(item.id)) throw new Error("备份含重复记录 ID，请检查文件。");
      ids.add(item.id);
      const old = existing.get(item.id);
      if (old && getEntityTime(old) >= getEntityTime(item)) counts.skipped++;
      else if (isDeleted(item)) counts.deleted++;
      else if (old) counts.updated++;
      else counts.added++;
    }
  }
  return { counts, store: mergeStores(local, scoped) };
}
