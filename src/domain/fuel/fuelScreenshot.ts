import type { FuelRecord } from "../store/types";
import { canonicalGrade } from "./fuelGrades";
import { isDeleted, recordCost } from "../store/utils";
import { createEmptyFuelDraft, type FuelRecordDraft } from "./fuelService";

// Vision returns normalized coordinates. The original screenshot is never part of the ledger.
export type TextBox = { text: string; x: number; y: number; width: number; height: number };
export type Region = Omit<TextBox, "text">;
export type Reading = { value: string; region: Region; role?: "before" | "after" };
export type FuelOrder = {
  date: string;
  time: string;
  station: string;
  fuelGrade: string;
  volume: string;
  pricePerUnit: string;
  paidAmount: string;
  originalAmount?: number;
  region: Region;
};
export type FuelScan = {
  orders: FuelOrder[];
  levels: Reading[];
  odometers: Reading[];
  vehicleDate?: string;
  vehicleTime?: string;
  partial: boolean;
};

function bounds(boxes: Region[]): Region {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

const center = (box: Region) => box.y + box.height / 2;

// Vision can return entire columns before the next column (notably the right-hand payments).
function visualLines(boxes: TextBox[]) {
  const lines: TextBox[][] = [];
  for (const box of [...boxes].sort((a, b) => center(a) - center(b))) {
    const last = lines.at(-1);
    if (last && center(box) - center(last[0]) < Math.min(box.height, last[0].height) * 0.65) {
      last.push(box);
    } else {
      lines.push([box]);
    }
  }
  return lines.map((line) => ({
    ...bounds(line),
    text: line
      .sort((a, b) => a.x - b.x)
      .map((box) => box.text)
      .join(""),
  }));
}

function findReadings(boxes: TextBox[], label: RegExp, pattern: RegExp) {
  const readings: Reading[] = [];
  for (const anchor of boxes) {
    const match = label.exec(anchor.text);
    if (!match) continue;
    const inline = anchor.text.slice(match.index + match[0].length).replace(/^[:：]/, "");
    const candidates = boxes
      .filter((box) => {
        const dy = center(box) - center(anchor);
        const dx = box.x - (anchor.x + anchor.width);
        const lineHeight = Math.max(anchor.height, box.height);
        const below = dy > 0 && dy < lineHeight * 2.5 && Math.abs(box.x - anchor.x) < anchor.width + 0.035;
        const beside = Math.abs(dy) < lineHeight * 0.6 && dx >= -0.01 && dx < 0.22;
        return below || beside;
      })
      .sort((a, b) => Math.abs(center(a) - center(anchor)) - Math.abs(center(b) - center(anchor)));
    for (const box of [{ ...anchor, text: inline }, ...candidates]) {
      const number = box.text.match(pattern)?.[1];
      if (!number) continue;
      const value = String(Number(number.replaceAll(",", "")));
      const role = match[0].includes("加油前") ? "before" : match[0].includes("加油后") ? "after" : undefined;
      if (!readings.some((r) => r.value === value && r.role === role))
        readings.push({ value, region: bounds([anchor, box]), role });
      break;
    }
  }
  return readings;
}

function timestamp(line: string) {
  const parts = line.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:(\d{2}:\d{2}(?::\d{2})?))?/);
  if (!parts) return;
  const date = [parts[1], parts[2].padStart(2, "0"), parts[3].padStart(2, "0")].join("-");
  const parsed = new Date(date + "T00:00:00Z");
  if (Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date)) {
    return { date, time: parts[4] ?? "" };
  }
}

function grade(text: string) {
  const name = text.replace(/^(?:油品名称|油品|商品名称|品名)[:：]?/, "").split(/实付|实际支付|支付金额|实收|单价|数量/)[0];
  const gas = name.match(/^([\p{Script=Han}A-Za-z]{0,16})(92|95|98|101)(?:号|#)?(?:车用汽油|汽油)?(?:\([^)]+\))?$/u);
  if (gas) {
    if (!gas[1] || gas[1] === "汽油") return gas[2] + "#";
    return canonicalGrade(name);
  }
  const diesel = name.match(/^(-?\d+)[号#]?(?:车用)?柴油/);
  if (diesel) return diesel[1] + "#柴油";
  return /^(?:油品名称|油品|商品名称|品名)[:：]/.test(text) ? name : "";
}

const stationPattern = /(?:加油站|能源站|加能站|油站|油站名称[:：]|站点名称[:：])/;
const paidPattern = /(?:实付(?:金额)?|实际支付|支付金额|实收)[:￥¥元]*([0-9]+(?:\.[0-9]+)?)/;
const quantityPattern = /(?:数量|加油量|升数|油量)[:￥¥]*(\d+(?:\.\d+)?)(?![\d.%])/;
const pricePattern = /(?:单价|油价)[:￥¥]*([0-9]+(?:\.[0-9]+)?)/;

function readOrders(lines: TextBox[]) {
  const orders: FuelOrder[] = [];
  let partial = false;
  let block: TextBox[] = [];
  function finish() {
    const texts = block.map((line) => line.text);
    const text = texts.join("\n");
    const paidAmount = text.match(paidPattern)?.[1] ?? "";
    const pricePerUnit = text.match(pricePattern)?.[1] ?? "";
    const volume = text.match(quantityPattern)?.[1] ?? "";
    // Never manufacture an order from a cropped payment, or join it to another card.
    if (!volume && !pricePerUnit) {
      if (paidAmount) partial = true;
      return;
    }
    if (!volume || !pricePerUnit || !paidAmount) partial = true;
    const stamp = texts.map(timestamp).find(Boolean);
    const station = texts.find((line) => stationPattern.test(line)) ?? "";
    const original = text.match(/(?:应付(?:金额)?|原价|挂牌总价)[:￥¥]*([0-9]+(?:\.[0-9]+)?)/)?.[1];
    orders.push({
      date: stamp?.date ?? "",
      time: stamp?.time ?? "",
      station: station.replace(/^(?:站点名称|油站名称|加油站名称|加油站)[:：]/, ""),
      fuelGrade: texts.map(grade).find(Boolean) ?? "",
      volume,
      pricePerUnit,
      paidAmount,
      originalAmount: original && Number(original) > 0 && Number.isFinite(Number(original)) ? Number(original) : undefined,
      region: bounds(block),
    });
  }
  for (const line of lines) {
    const startsCard = stationPattern.test(line.text);
    const repeatedField = [paidPattern, quantityPattern, pricePattern].some(
      (pattern) => pattern.test(line.text) && block.some((item) => pattern.test(item.text)),
    );
    if (startsCard || repeatedField) {
      finish();
      block = [];
    }
    block.push(line);
  }
  finish();
  return { orders, partial };
}

export function parseFuelScreenshot(input: TextBox[]): FuelScan {
  const boxes = input.map((box) => ({ ...box, text: box.text.normalize("NFKC").replace(/\s/g, "") }));
  const levels = findReadings(boxes, /^(?:加油前|加油后|当前|剩余)?(?:油位|油量|燃油量)/, /^(100|\d{1,2}(?:\.\d+)?)%$/);
  // Keep the anchor mandatory: a standalone km figure is often the remaining range.
  const odometers = findReadings(
    boxes,
    /^(?:累计行驶|行驶总|总行驶|总|累计)?里程(?:数)?|^ODO/i,
    /^((?:\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.\d+)?)(?:k?m|公里|千米)?$/i,
  );
  const lines = visualLines(boxes);
  const stamp = lines
    .filter((line) => /更新|同步/.test(line.text))
    .map((line) => timestamp(line.text))
    .find(Boolean);
  return { ...readOrders(lines), levels, odometers, vehicleDate: stamp?.date, vehicleTime: stamp?.time };
}

export function orderKey(order: FuelOrder) {
  return [order.date, order.time, order.station, order.pricePerUnit, order.volume, order.paidAmount].join("|");
}

export function collectOrders(scans: FuelScan[]) {
  const unique = new Map(scans.flatMap((scan) => scan.orders).map((order) => [orderKey(order), order]));
  const rank = (o: FuelOrder) => {
    const matching = scans.filter((s) => s.vehicleDate === o.date);
    const minutes = Math.min(
      ...matching.map((s) => (o.time && s.vehicleTime ? Math.abs(minute(o.time) - minute(s.vehicleTime)) : Infinity)),
    );
    return (o.volume && o.pricePerUnit && o.paidAmount ? 3 : 0) + Number(matching.length > 0) + Math.max(0, 1 - minutes / 120);
  };
  return [...unique.values()].sort((a, b) => rank(b) - rank(a) || (b.date + b.time).localeCompare(a.date + a.time));
}

function minute(value: string) {
  const [hour, min] = value.split(":").map(Number);
  return hour * 60 + min;
}

export function scanDraft(
  scans: FuelScan[],
  order: FuelOrder | undefined,
  recommended: FuelOrder | undefined,
  full: boolean,
  targetDate = "",
) {
  const draft = createEmptyFuelDraft("");
  draft.date = targetDate || order?.date || draft.date;
  if (order) {
    draft.station = order.station;
    draft.fuelGrade = order.fuelGrade;
    draft.volume = order.volume;
    draft.pricePerUnit = order.pricePerUnit;
    draft.paidAmount = order.paidAmount;
    draft.originalAmount = order.originalAmount;
  }
  const dates = new Set(scans.map((scan) => scan.vehicleDate).filter(Boolean));
  const odometers = [...new Map(scans.flatMap((scan) => scan.odometers.map((r) => [r.value, r] as const))).values()];
  const conflictingDay = dates.size > 1 || (dates.size === 1 && !dates.has(draft.date));
  const differentTrip = order !== recommended || conflictingDay || Boolean(order?.date && order.date !== draft.date);
  if (!differentTrip && odometers.length === 1) draft.odometer = odometers[0].value;
  // Only use explicit labels or nearby vehicle update times, never file order or the status-bar clock.
  const levels = scans.flatMap((scan) =>
    scan.levels.map((reading) => {
      const { vehicleDate, vehicleTime } = scan;
      const matchesDay = vehicleDate === draft.date;
      const delta = matchesDay && vehicleTime && order?.time ? minute(vehicleTime) - minute(order.time) : undefined;
      let role = reading.role;
      if (vehicleDate && !matchesDay) role = undefined;
      if (!role && delta && Math.abs(delta) <= 120) role = delta < 0 ? "before" : "after";
      return { ...reading, source: reading, role, date: vehicleDate, time: vehicleTime };
    }),
  );
  const unique = (role: Reading["role"]) => [...new Set(levels.filter((l) => l.role === role).map((l) => l.value))];
  const before = unique("before");
  const after = unique("after");
  if (before.length === 1) draft.fuelLevelBefore = before[0];
  if (after.length === 1) draft.fuelLevelAfter = after[0];
  if (full && levels.length === 1 && !differentTrip && !levels[0].role && !levels[0].time && levels[0].value !== "100") {
    draft.fuelLevelBefore = levels[0].value;
  }
  if (full) draft.fuelLevelAfter = "100";
  draft.fullTank = draft.fuelLevelAfter === "100";
  return { draft, odometers, levels, conflictingDay };
}

export type ScanReview = ReturnType<typeof scanDraft>;
export type ReadingPicks = Partial<Record<"fuelLevelBefore" | "fuelLevelAfter" | "odometer", Reading>>;

// Untimed screenshots are candidates, never proof of which refuel they belong to.
// Keep each source so removing a photo also removes the picked value, but not a typed correction.
export function suggestReadings({ levels, odometers, conflictingDay }: ScanReview, draft: FuelRecordDraft) {
  const picks: ReadingPicks = {};
  if (conflictingDay) return picks;
  if (!draft.odometer && odometers.length === 1) picks.odometer = odometers[0];
  if (draft.fuelLevelBefore || levels.some((level) => level.role || level.time)) return picks;
  if (!draft.fuelLevelAfter && levels.length === 2 && levels[0].value !== levels[1].value) {
    const [low, high] = [...levels].sort((a, b) => Number(a.value) - Number(b.value));
    picks.fuelLevelBefore = low.source;
    picks.fuelLevelAfter = high.source;
  } else if (draft.fullTank && levels.length === 1 && levels[0].value !== "100") {
    picks.fuelLevelBefore = levels[0].source;
  }
  return picks;
}

export function applyReadings(review: ScanReview, picks: ReadingPicks, edits: Partial<FuelRecordDraft>, full: boolean) {
  const draft = { ...review.draft };
  for (const key of ["fuelLevelBefore", "fuelLevelAfter", "odometer"] as const) {
    const reading = picks[key];
    if (!reading) continue;
    const present = key === "odometer"
      ? review.odometers.includes(reading)
      : review.levels.some((item) => item.source === reading);
    if (present) draft[key] = reading.value;
  }
  Object.assign(draft, edits);
  if (full) draft.fuelLevelAfter = "100";
  draft.fullTank = Number(draft.fuelLevelAfter) === 100;
  return draft;
}

export function possibleDuplicates(draft: FuelRecordDraft, records: FuelRecord[], vehicleId: string) {
  const close = (a: number, b: string) => Boolean(b.trim()) && Math.abs(a - Number(b)) < 0.011;
  return records.filter((record) => {
    if (record.vehicleId !== vehicleId || isDeleted(record) || record.date !== draft.date) return false;
    const sameStation = draft.station.trim() && record.station.trim() === draft.station.trim();
    const sameVolume = close(record.volume, draft.volume);
    const samePayment = close(recordCost(record), draft.paidAmount);
    return (samePayment && sameVolume) || (sameStation && (samePayment || sameVolume));
  });
}

// Backfilling must never replace a previously entered price, reading or note.
export function missingReadings(record: FuelRecord, draft: FuelRecordDraft) {
  const changes: Partial<Pick<FuelRecord, "odometer" | "fuelLevelBefore" | "fuelLevelAfter" | "fullTank">> = {};
  if (record.odometer == null && draft.odometer) changes.odometer = Number(draft.odometer);
  if (record.fuelLevelBefore == null && draft.fuelLevelBefore) changes.fuelLevelBefore = Number(draft.fuelLevelBefore);
  if (record.fuelLevelAfter == null && draft.fuelLevelAfter && (!record.fullTank || draft.fullTank)) {
    changes.fuelLevelAfter = Number(draft.fuelLevelAfter);
    if (draft.fullTank) changes.fullTank = true;
  }
  const before = record.fuelLevelBefore ?? changes.fuelLevelBefore;
  const after = record.fuelLevelAfter ?? changes.fuelLevelAfter;
  if (before != null && after != null && before > after) return {};
  return changes;
}
