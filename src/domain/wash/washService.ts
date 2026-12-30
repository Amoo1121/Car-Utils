import type { Store, User, WashProduct, WashProductUsage, WashRecord, WashType } from "../store/types";
import {
  makeFallbackId,
  restoreEntity,
  softDeleteEntity,
  today,
  withCreatedTimestamps,
  withUpdatedTimestamp,
} from "../store/utils";

export type WashRecordInput = Omit<WashRecord, "id" | "userId">;

export type WashProductUsageDraft = {
  id: string;
  productId: string;
  name: string;
  category: string;
  step: string;
  purchasePrice: string;
  capacity: string;
  capacityUnit: WashProductUsage["capacityUnit"];
  usedAmount: string;
  usedUnit: WashProductUsage["usedUnit"];
  dilutionRatio: string;
  estimatedCost: string;
  note: string;
};

export type WashRecordDraft = {
  date: string;
  odometer: string;
  washType: WashType;
  shopName: string;
  location: string;
  items: string;
  minutes: string;
  laborCost: string;
  materialCost: string;
  waterElectricityCost: string;
  locationCost: string;
  cost: string;
  effectRating: string;
  nextSuggestedDate: string;
  notes: string;
  products: WashProductUsageDraft[];
};

export type WashMutationOptions = {
  id?: string;
  timestamp?: number;
};

const DEFAULT_DIY_ITEMS = "预洗, 正洗, 轮毂";

export function createEmptyWashDraft(washType: WashType = "diy"): WashRecordDraft {
  return {
    date: today(),
    odometer: "",
    washType,
    shopName: "",
    location: "",
    items: washType === "diy" ? DEFAULT_DIY_ITEMS : "",
    minutes: "",
    laborCost: "",
    materialCost: "",
    waterElectricityCost: "",
    locationCost: "",
    cost: "",
    effectRating: "",
    nextSuggestedDate: "",
    notes: "",
    products: [],
  };
}

export function createEmptyWashProductUsageDraft(): WashProductUsageDraft {
  return {
    id: makeFallbackId("wash_product_usage"),
    productId: "",
    name: "",
    category: "预洗液",
    step: "预洗",
    purchasePrice: "",
    capacity: "",
    capacityUnit: "ml",
    usedAmount: "",
    usedUnit: "ml",
    dilutionRatio: "",
    estimatedCost: "",
    note: "",
  };
}

export function createWashDraft(record: WashRecord): WashRecordDraft {
  return {
    date: record.date,
    odometer: record.odometer != null ? String(record.odometer) : "",
    washType: record.washType ?? "diy",
    shopName: record.shopName ?? "",
    location: record.location ?? "",
    items: record.items.join(", "),
    minutes: record.minutes ? String(record.minutes) : "",
    laborCost: record.laborCost != null ? String(record.laborCost) : "",
    materialCost: record.materialCost != null ? String(record.materialCost) : "",
    waterElectricityCost: record.waterElectricityCost != null ? String(record.waterElectricityCost) : "",
    locationCost: record.locationCost != null ? String(record.locationCost) : "",
    cost: record.cost ? String(record.cost) : "",
    effectRating: record.effectRating ? String(record.effectRating) : "",
    nextSuggestedDate: record.nextSuggestedDate ?? "",
    notes: record.notes,
    products: record.products?.map(createWashProductUsageDraft) ?? [],
  };
}

export function changeWashDraftType(draft: WashRecordDraft, washType: WashType): WashRecordDraft {
  if (draft.washType === washType) return draft;

  const leavingDefaultDiyFlow = draft.washType === "diy" && draft.items === DEFAULT_DIY_ITEMS;
  const returningToDiyFlow = washType === "diy" && !draft.items.trim();

  return {
    ...draft,
    washType,
    items: leavingDefaultDiyFlow ? "" : returningToDiyFlow ? DEFAULT_DIY_ITEMS : draft.items,
  };
}

export function createWashProductUsageDraft(product: WashProductUsage): WashProductUsageDraft {
  return {
    id: product.id ?? makeFallbackId("wash_product_usage"),
    productId: product.productId ?? "",
    name: product.name,
    category: product.category ?? "其他",
    step: product.step ?? "其他",
    purchasePrice: product.purchasePrice != null ? String(product.purchasePrice) : "",
    capacity: product.capacity != null ? String(product.capacity) : "",
    capacityUnit: product.capacityUnit ?? "ml",
    usedAmount: product.usedAmount != null ? String(product.usedAmount) : "",
    usedUnit: product.usedUnit ?? "ml",
    dilutionRatio: product.dilutionRatio ?? "",
    estimatedCost: product.estimatedCost != null ? String(product.estimatedCost) : product.cost != null ? String(product.cost) : "",
    note: product.note ?? "",
  };
}

export function getDefaultWashStepForProductCategory(category: string) {
  switch (category) {
    case "预洗液":
      return "预洗";
    case "正洗液":
    case "洗车液":
      return "正洗";
    case "轮毂清洁":
    case "铁粉去除":
      return "轮毂";
    case "轮胎养护":
      return "轮胎";
    case "内饰清洁":
      return "内饰";
    case "玻璃清洁":
    case "玻璃去油膜":
      return "玻璃";
    case "虫胶清洁":
    case "多用途清洁":
      return "去污";
    case "蜡/封体":
      return "打蜡/保护";
    case "毛巾/工具":
      return "收水";
    default:
      return "其他";
  }
}

export function getSuggestedWashUsageUnit(
  capacityUnit: WashProductUsage["capacityUnit"] | undefined,
): WashProductUsage["usedUnit"] {
  if (capacityUnit === "kg" || capacityUnit === "g") return "g";
  if (capacityUnit === "pcs") return "pcs";
  return "ml";
}

export function warehouseUsageDraft(product: WashProduct, last?: WashProductUsage, defaultDilution = ""): WashProductUsageDraft {
  const purchase = product.purchases.at(-1);
  const capacityUnit = purchase?.capacityUnit ?? "ml";
  const unit = getSuggestedWashUsageUnit(capacityUnit);
  const compatible = last?.usedUnit && getSuggestedWashUsageUnit(last.usedUnit) === unit;
  return {
    ...createEmptyWashProductUsageDraft(),
    productId: product.id,
    name: product.name,
    category: product.category,
    step: last?.step ?? getDefaultWashStepForProductCategory(product.category),
    purchasePrice: purchase?.purchasePrice?.toString() ?? "",
    capacity: purchase?.capacity?.toString() ?? "",
    capacityUnit,
    usedAmount: compatible && last.usedAmount != null ? String(last.usedAmount) : "",
    usedUnit: compatible ? last.usedUnit : unit,
    dilutionRatio: last?.dilutionRatio ?? defaultDilution,
  };
}

// Only reuse warehouse links from the previous wash. Costs are recalculated from the current bottle.
export function repeatableSupplies(previous: WashRecord, products: WashProduct[]) {
  if (previous.deletedAt || (previous.washType && previous.washType !== "diy")) return [];
  const available = new Map(products.filter((p) => !p.deletedAt && p.userId === previous.userId).map((p) => [p.id, p]));
  return (previous.products ?? []).flatMap((usage) => {
    const product = usage.productId && available.get(usage.productId);
    return product ? [{ product, usage }] : [];
  });
}

export function buildWashRecord(vehicleId: string, draft: WashRecordDraft): WashRecordInput {
  const products = draft.washType === "diy" ? buildWashProductUsages(draft.products) : [];
  const materialCost = draft.washType === "diy" ? resolveWashMaterialCost(draft) : toOptionalNumber(draft.materialCost);
  const resolvedCost = resolveWashCost(draft);

  return {
    vehicleId,
    date: draft.date,
    odometer: draft.odometer ? Number(draft.odometer) : undefined,
    items: draft.items
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    minutes: Number(draft.minutes || 0),
    cost: resolvedCost,
    notes: draft.notes,
    washType: draft.washType,
    shopName: draft.shopName.trim() || undefined,
    location: draft.location.trim() || undefined,
    laborCost: draft.laborCost ? Number(draft.laborCost) : undefined,
    materialCost,
    waterElectricityCost: draft.waterElectricityCost ? Number(draft.waterElectricityCost) : undefined,
    locationCost: draft.locationCost ? Number(draft.locationCost) : undefined,
    products,
    effectRating: draft.effectRating ? (Number(draft.effectRating) as WashRecord["effectRating"]) : undefined,
    nextSuggestedDate: draft.nextSuggestedDate || undefined,
  };
}

export function buildWashProductUsages(products: WashProductUsageDraft[]): WashProductUsage[] {
  return products
    .filter((product) => product.name.trim())
    .map((product) => {
      const costResult = getWashProductUsageCostResult(product);
      const estimatedCost = costResult.known ? costResult.cost : undefined;
      return {
        id: product.id,
        productId: product.productId || undefined,
        name: product.name.trim(),
        category: product.category,
        step: product.step,
        purchasePrice: product.purchasePrice ? Number(product.purchasePrice) : undefined,
        capacity: product.capacity ? Number(product.capacity) : undefined,
        capacityUnit: product.capacityUnit,
        usedAmount: product.usedAmount ? Number(product.usedAmount) : undefined,
        usedUnit: product.usedUnit,
        dilutionRatio: product.dilutionRatio.trim() || undefined,
        estimatedCost,
        cost: estimatedCost,
        note: product.note.trim() || undefined,
      };
    });
}

export function changeWashUsage(row: WashProductUsageDraft, changes: Partial<WashProductUsageDraft>) {
  const updated = { ...row, ...changes };
  const inputs = ["usedAmount", "usedUnit", "purchasePrice", "capacity", "capacityUnit"] as const;
  if (inputs.some((key) => updated[key] !== row[key])) updated.estimatedCost = "";
  return updated;
}

export function validateWashDraft(draft: WashRecordDraft) {
  if (!draft.date) return "请选择洗车日期";
  const invalid = (value: string) => !Number.isFinite(Number(value)) || Number(value) < 0;
  if ([draft.minutes, draft.cost, draft.waterElectricityCost, draft.locationCost, draft.laborCost].some(invalid)) {
    return "用时和花费必须是非负数";
  }
  if (draft.washType === "diy") {
    for (const row of draft.products) {
      if (!row.name.trim()) return "请填写耗材名称，或移除空白耗材";
      if ([row.capacity, row.usedAmount, row.purchasePrice].some(invalid)) return "耗材价格、容量和用量必须是非负数";
      if (row.usedAmount && row.capacity && getSuggestedWashUsageUnit(row.usedUnit) !== getSuggestedWashUsageUnit(row.capacityUnit)) {
        return row.name + " 的用量与容量单位不匹配";
      }
    }
  }
  return "";
}

export function resolveWashCost(draft: WashRecordDraft) {
  if (draft.washType !== "diy") return draft.cost ? Number(draft.cost) : 0;

  const materialCost = resolveWashMaterialCost(draft);

  const itemizedCost =
    Number(draft.laborCost || 0) +
    (materialCost ?? 0) +
    Number(draft.waterElectricityCost || 0) +
    Number(draft.locationCost || 0);
  const hasItemizedCost = [draft.laborCost, draft.materialCost, draft.waterElectricityCost, draft.locationCost].some(
    Boolean,
  ) || materialCost != null;

  if (hasItemizedCost) return itemizedCost;
  return draft.cost ? Number(draft.cost) : 0;
}

export function resolveWashProductUsageCost(product: WashProductUsageDraft) {
  return getWashProductUsageCostResult(product).cost;
}

export function estimateWashProductCost(product: WashProductUsageDraft) {
  const purchasePrice = Number(product.purchasePrice);
  const capacity = Number(product.capacity);
  const usedAmount = Number(product.usedAmount);
  const capacityBase = convertWashAmount(capacity, product.capacityUnit);
  const usedBase = convertWashAmount(usedAmount, product.usedUnit);

  if (purchasePrice <= 0 || capacityBase <= 0 || usedBase <= 0) return 0;
  return (purchasePrice / capacityBase) * usedBase;
}

export function resolveWashMaterialCost(draft: WashRecordDraft) {
  const productResults = draft.products
    .filter((product) => product.name.trim())
    .map(getWashProductUsageCostResult);

  if (productResults.some((result) => result.known)) {
    return productResults.reduce((sum, result) => sum + result.cost, 0);
  }

  return toOptionalNumber(draft.materialCost);
}

function getWashProductUsageCostResult(product: WashProductUsageDraft) {
  const manualCost = toOptionalNumber(product.estimatedCost);
  if (manualCost != null) return { cost: manualCost, known: true };

  const estimatedCost = estimateWashProductCost(product);
  return {
    cost: estimatedCost,
    known: estimatedCost > 0,
  };
}

function toOptionalNumber(value: string) {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function convertWashAmount(amount: number, unit: WashProductUsage["capacityUnit"] | WashProductUsage["usedUnit"]) {
  if (!Number.isFinite(amount)) return 0;
  if (unit === "L" || unit === "kg") return amount * 1000;
  return amount;
}

export function addWashRecordToStore(
  store: Store,
  currentUser: User | undefined,
  record: WashRecordInput,
  options: WashMutationOptions = {},
) {
  if (!currentUser) return null;

  return {
    ...store,
    washRecords: [
      ...store.washRecords,
      withCreatedTimestamps(
        {
          ...record,
          id: options.id ?? makeFallbackId("wash"),
          userId: currentUser.id,
        },
        options.timestamp,
      ),
    ],
  };
}

export function updateWashRecordInStore(
  store: Store,
  currentUser: User | undefined,
  recordId: string,
  record: WashRecordInput,
  options: WashMutationOptions = {},
) {
  if (!currentUser) return null;

  return {
    ...store,
    washRecords: store.washRecords.map((currentRecord) =>
      currentRecord.id === recordId && currentRecord.userId === currentUser.id
        ? withUpdatedTimestamp(
            {
              ...record,
              id: currentRecord.id,
              userId: currentRecord.userId,
              createdAt: currentRecord.createdAt,
              deletedAt: currentRecord.deletedAt,
            },
            options.timestamp,
          )
        : currentRecord,
    ),
  };
}

export function softDeleteWashRecordInStore(
  store: Store,
  currentUser: User | undefined,
  recordId: string,
  options: WashMutationOptions = {},
) {
  if (!currentUser) return null;

  return {
    ...store,
    washRecords: store.washRecords.map((record) =>
      record.id === recordId && record.userId === currentUser.id ? softDeleteEntity(record, options.timestamp) : record,
    ),
  };
}

export function restoreWashRecordInStore(
  store: Store,
  currentUser: User | undefined,
  recordId: string,
  options: WashMutationOptions = {},
) {
  if (!currentUser) return null;

  return {
    ...store,
    washRecords: store.washRecords.map((record) =>
      record.id === recordId && record.userId === currentUser.id ? restoreEntity(record, options.timestamp) : record,
    ),
  };
}
