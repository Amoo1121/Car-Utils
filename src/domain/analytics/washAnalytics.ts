import type { WashProduct, WashRecord } from "../store/types";
import { isDeleted } from "../store/utils";
import { convertWashAmount } from "../wash/washService";

export type WashOverviewStats = {
  washCost: number;
  recordCount: number;
  averageCost: number;
};

export type WashProductInventoryStats = {
  hasCapacity: boolean;
  unit: string;
  purchased: number;
  used: number;
  remaining: number;
};

export function calculateWashOverview(washRecords: WashRecord[]): WashOverviewStats {
  const activeRecords = washRecords.filter((record) => !isDeleted(record));
  const washCost = activeRecords.reduce((sum, record) => sum + record.cost, 0);
  return {
    washCost,
    recordCount: activeRecords.length,
    averageCost: activeRecords.length > 0 ? washCost / activeRecords.length : 0,
  };
}

/** Build once per account and wash history, not once per product or keystroke. */
export function indexWashUsage(records: WashRecord[]) {
  const byProduct = new Map<string, { count: number; used: number }>();
  for (const record of records) {
    if (isDeleted(record)) continue;
    for (const row of record.products ?? []) {
      if (!row.productId) continue;
      const usage = byProduct.get(row.productId) ?? { count: 0, used: 0 };
      usage.count++;
      usage.used += convertWashAmount(row.usedAmount ?? 0, row.usedUnit);
      byProduct.set(row.productId, usage);
    }
  }
  return byProduct;
}

export function calculateWashProductInventory(
  product: WashProduct,
  washRecords: WashRecord[] | ReturnType<typeof indexWashUsage>,
): WashProductInventoryStats {
  const firstCapacityPurchase = product.purchases.find((purchase) => purchase.capacity != null && purchase.capacity > 0);
  const unit = firstCapacityPurchase?.capacityUnit ?? "ml";
  const purchased = product.purchases.reduce(
    (sum, purchase) => sum + convertWashAmount(purchase.capacity ?? 0, purchase.capacityUnit ?? unit),
    0,
  );
  const usage = Array.isArray(washRecords) ? indexWashUsage(washRecords) : washRecords;
  const used = usage.get(product.id)?.used ?? 0;
  const remainingBase = Math.max(purchased - used, 0);
  const divisor = unit === "L" || unit === "kg" ? 1000 : 1;

  return {
    hasCapacity: purchased > 0,
    unit,
    purchased: purchased / divisor,
    used: used / divisor,
    remaining: remainingBase / divisor,
  };
}
