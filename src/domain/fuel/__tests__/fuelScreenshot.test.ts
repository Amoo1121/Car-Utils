import { describe, expect, it } from "vitest";
import { gradeOptionsFor, matchGrade } from "../fuelGrades";
import type { FuelRecord } from "../../store/types";
import { fuelDiscount, updateFuelPricing } from "../fuelDraft";
import { buildFuelRecord, createFuelDraft } from "../fuelService";
import {
  applyReadings,
  collectOrders,
  missingReadings,
  parseFuelScreenshot,
  possibleDuplicates,
  scanDraft,
  suggestReadings,
  type TextBox,
} from "../fuelScreenshot";

function box(text: string, y: number, x = 0.08): TextBox {
  return { text, x, y, height: 0.018, width: 0.16 };
}

// Synthetic layout: the OCR engine returns the right column separately.
const rows = [
  box("示例加油站", 0.05),
  box("爱跑98号车用汽油", 0.08),
  box("单价：￥10.26/L 数量：36.72L 应付：￥376.74", 0.11),
  box("2026-02-18 10:15:30", 0.14),
  box("第二加油站", 0.19),
  box("95#汽油", 0.22),
  box("单价:7.8 数量:20.0L 应付:156.00", 0.25),
  box("2026-02-17 14:15:00", 0.28),
  box("第三加油站", 0.32),
  box("实付:¥303.30", 0.083, 0.72),
  box("实付:¥139.00", 0.224, 0.72),
  box("实付:¥109.00", 0.35, 0.72),
];
const orders = parseFuelScreenshot(rows);
const mileage = parseFuelScreenshot([box("里程", 0.6), box("8,437m", 0.63)]);
const level = (time: string, value: number) =>
  parseFuelScreenshot([
    box("2026/02/18 " + time + " 已从车辆更新", 0.11),
    box("油位", 0.52, 0.59),
    box(value + " %", 0.55, 0.58),
    box("106 km", 0.59, 0.7),
  ]);

describe("screenshot readings", () => {
  it("matches regular grades without merging brands or offering deleted products", () => {
    const options = gradeOptionsFor([{ fuelGrade: "自定义", deletedAt: 100 } as FuelRecord]);
    expect(matchGrade("98号车用汽油（VIB）", options)).toBe("98#");
    expect(matchGrade("爱跑 98", options)).toBe("爱跑98号车用汽油（VIB）");
    expect(matchGrade("其他品牌98", options)).toBe("");
    expect(matchGrade("自定义", options)).toBe("");
  });

  it.each([
    [0, 1],
    [0.3, 0.65],
    [0.02, 1.5],
  ])("uses relative lines at offset %s scale %s", (offset, scale) => {
    const shifted = rows.map((row) => ({ ...row, y: offset + row.y * scale, height: row.height * scale })).reverse();
    const result = parseFuelScreenshot(shifted);
    expect(result.partial).toBe(true);
    expect(result.orders).toHaveLength(2);
    expect(result.orders[0]).toMatchObject({
      station: "示例加油站",
      fuelGrade: "爱跑98号车用汽油（VIB）",
      paidAmount: "303.30",
      date: "2026-02-18",
      time: "10:15:30",
    });
    expect(result.orders[1]).toMatchObject({ fuelGrade: "95#", paidAmount: "139.00", volume: "20.0" });
    expect(collectOrders([result, orders])).toHaveLength(2);
  });

  it("ignores remaining range and percentage-only quantities", () => {
    expect(level("10:10", 25).odometers).toEqual([]);
    expect(parseFuelScreenshot([box("剩余续航里程 345km", 0.9), box("油量：20%", 0.3)]).orders).toEqual([]);
    expect(parseFuelScreenshot([box("总里程: 8,437.5 km", 0.7)]).odometers[0].value).toBe("8437.5");
  });

  it("matches by timestamp even when uploaded after, order, odometer, before", () => {
    const scans = [level("10:20", 78), orders, mileage, level("10:11", 28)];
    const [order, old] = collectOrders(scans);
    expect(scanDraft(scans, order, order, false).draft).toMatchObject({
      odometer: "8437",
      fuelLevelBefore: "28",
      fuelLevelAfter: "78",
      fullTank: false,
    });
    expect(scanDraft(scans, old, order, false).draft).toMatchObject({
      odometer: "",
      fuelLevelBefore: "",
      fuelLevelAfter: "",
      paidAmount: "139.00",
    });
  });

  it("recommends the closest order on the same day and doesn't infer same-minute roles", () => {
    const sameDay = parseFuelScreenshot(rows.map((row) => ({ ...row, text: row.text.replace("02-17", "02-18") })));
    const scans = [sameDay, level("10:15", 60)];
    const [order] = collectOrders(scans);
    expect(order.time).toBe("10:15:30");
    expect(scanDraft(scans, order, order, false).draft).toMatchObject({ fuelLevelBefore: "", fuelLevelAfter: "" });
  });

  it("leaves ambiguous readings for review unless the user confirms a full tank", () => {
    const a = parseFuelScreenshot([box("油位 28%", 0.4)]);
    const b = parseFuelScreenshot([box("油位 70%", 0.8)]);
    const [order] = orders.orders;
    expect(scanDraft([a, b], order, order, false).draft).toMatchObject({ fuelLevelBefore: "", fuelLevelAfter: "" });
    expect(scanDraft([a], order, order, true).draft).toMatchObject({
      fuelLevelBefore: "28",
      fuelLevelAfter: "100",
      fullTank: true,
    });
    expect(scanDraft([level("18:00", 40)], order, order, false).draft.fuelLevelAfter).toBe("");
  });

  it("offers but never silently assigns a reversed pair and mileage to an earlier order", () => {
    const [current, earlier] = orders.orders;
    const high = parseFuelScreenshot([box("油位 38%", 0.3)]);
    const low = parseFuelScreenshot([box("油位 20%", 0.7)]);
    const review = scanDraft([orders, high, mileage, low], earlier, current, false);
    expect(review.draft).toMatchObject({ odometer: "", fuelLevelBefore: "", fuelLevelAfter: "" });
    const picks = suggestReadings(review, review.draft);
    const applied = applyReadings(review, picks, {}, false);
    expect(applied).toMatchObject({ odometer: "8437", fuelLevelBefore: "20", fuelLevelAfter: "38" });
    expect(applyReadings(review, picks, {}, true)).toMatchObject({ fuelLevelAfter: "100", fullTank: true });
    expect(suggestReadings(review, applied)).toEqual({});
    const withoutLow = scanDraft([orders, high], earlier, current, false);
    expect(applyReadings(withoutLow, picks, {}, false)).toMatchObject({ odometer: "", fuelLevelBefore: "", fuelLevelAfter: "38" });
    expect(applyReadings(withoutLow, picks, { fuelLevelBefore: "21" }, false).fuelLevelBefore).toBe("21");
  });

  it("never offers a combined fill across vehicle dates, duplicate levels, or manual entries", () => {
    const [current, earlier] = orders.orders;
    const a = parseFuelScreenshot([box("油位 35%", 0.2)]);
    const b = parseFuelScreenshot([box("油位 60%", 0.4)]);
    const conflicting = scanDraft([level("10:15", 20), mileage, b], earlier, current, false);
    expect(conflicting.conflictingDay).toBe(true);
    expect(suggestReadings(conflicting, conflicting.draft)).toEqual({});
    const duplicate = scanDraft([a, a], current, current, false);
    expect(suggestReadings(duplicate, duplicate.draft)).toEqual({});
    const review = scanDraft([a, b], current, current, false);
    expect(suggestReadings(review, { ...review.draft, fuelLevelBefore: "0" })).toEqual({});
    expect(suggestReadings(review, { ...review.draft, fuelLevelAfter: "50" })).toEqual({});
    const corrected = scanDraft([orders, mileage], current, current, false, earlier.date);
    expect(corrected.draft.odometer).toBe("");
  });

  it("preserves receipt cents across save and edit, invalidating the total on price changes", () => {
    const [order] = orders.orders;
    const { draft } = scanDraft([orders], order, order, true);
    const record = { ...buildFuelRecord("v", draft), id: "one", userId: "user" };
    expect(record).toMatchObject({ totalCost: 376.74, originalAmount: 376.74, discountAmount: 73.44 });
    const edit = createFuelDraft(record, ["爱跑98号车用汽油（VIB）"]);
    expect(fuelDiscount(edit)).toBe("73.44");
    const changed = updateFuelPricing(edit, "pricePerUnit", "10.50", "paid", "");
    expect(buildFuelRecord("v", changed)).toMatchObject({ originalAmount: undefined, discountAmount: 82.26 });
  });

  it("only flags similar active orders on the same vehicle and fills missing readings", () => {
    const [order] = orders.orders;
    const { draft } = scanDraft([mileage, level("10:13", 28)], order, order, true);
    const record: FuelRecord = {
      ...buildFuelRecord("v", draft),
      id: "one",
      userId: "u",
      odometer: 9000,
      fuelLevelBefore: undefined,
    };
    expect(
      possibleDuplicates(
        draft,
        [record, { ...record, vehicleId: "other" }, { ...record, deletedAt: 100 }, { ...record, date: "2026-02-10" }],
        "v",
      ),
    ).toEqual([record]);
    expect(missingReadings(record, draft)).toEqual({ fuelLevelBefore: 28 });
    expect(missingReadings({ ...record, fuelLevelAfter: 20 }, draft)).toEqual({});
  });
});
