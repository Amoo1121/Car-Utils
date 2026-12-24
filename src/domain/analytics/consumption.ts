import type { FuelRecord, Vehicle } from "../store/types";
import { isDeleted, paidUnitPrice, recordCost } from "../store/utils";

export type ConsumptionMethod = "gauge" | "full_tank";

export type ConsumptionInterval = {
  fromRecordId: string;
  toRecordId: string;
  fromDate: string;
  toDate: string;
  distance: number;
  consumed: number;
  /** L/100km (or kWh/100km for EVs). */
  per100km: number;
  costPerKm: number;
  method: ConsumptionMethod;
  fuelGrade?: string;
  station?: string;
};

export type ConsumptionSummary = {
  intervals: ConsumptionInterval[];
  /** Distance-weighted average over all valid intervals. 0 when unknown. */
  average: number;
  /** Average of the most recent intervals (up to 3). */
  recent: number;
  best?: ConsumptionInterval;
  worst?: ConsumptionInterval;
  totalDistance: number;
  confidence: "none" | "low" | "medium" | "high";
  unit: "L" | "kWh";
  /** Explains why consumption cannot be computed yet. */
  hint?: string;
};

const MIN_PER_100KM = 1.5;
const MAX_PER_100KM = 35;

export function energyUnit(vehicle: Pick<Vehicle, "energyType">): "L" | "kWh" {
  return vehicle.energyType === "纯电" ? "kWh" : "L";
}

function capacityOf(vehicle: Vehicle) {
  const capacity = vehicle.energyType === "纯电" ? vehicle.batterySize : vehicle.tankSize;
  return capacity && capacity > 0 ? capacity : undefined;
}

function hasOdometer(record: FuelRecord) {
  return typeof record.odometer === "number" && record.odometer > 0;
}

/**
 * Computes real-world consumption between refuels.
 *
 * Two independent methods are supported so that both common logging styles work:
 * - gauge: tank capacity × (level after previous refuel − level before this refuel)
 * - full_tank: classic "fill to full" — volume added at the closing full-tank refuel
 *   plus all partial refuels in between, divided by distance since the previous full tank.
 */
export function calculateConsumption(vehicle: Vehicle, fuelRecords: FuelRecord[]): ConsumptionSummary {
  const unit = energyUnit(vehicle);
  const capacity = capacityOf(vehicle);
  const ordered = fuelRecords
    .filter((record) => !isDeleted(record) && record.vehicleId === vehicle.id)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt ?? 0) - (b.createdAt ?? 0));

  // Keep partial refuels even without odometer readings. A valid full-to-full
  // stretch replaces (never overlaps) any gauge estimates inside that stretch.
  const intervals: ConsumptionInterval[] = [];
  let anchor: FuelRecord | undefined;
  let anchorStart = 0;
  let volume = 0;
  let mixed = false;
  let previous: FuelRecord | undefined;
  for (const current of ordered) {
    if (anchor) volume += current.volume;
    if (previous && hasOdometer(previous) && hasOdometer(current)) {
      const distance = current.odometer! - previous.odometer!;
      const after = previous.fuelLevelAfter ?? (previous.fullTank ? 100 : undefined);
      const before = current.fuelLevelBefore;
      if (capacity && after != null && before != null && after <= 100 && before >= 0) {
        const interval = buildInterval(previous, current, distance, capacity * (after - before) / 100, "gauge");
        if (interval) intervals.push(interval);
      }
    }

    if (hasOdometer(current) && current.fullTank && (current.fuelLevelAfter ?? 100) === 100) {
      if (anchor) {
        const interval = buildInterval(anchor, current, current.odometer! - anchor.odometer!, volume, "full_tank");
        if (interval) {
          intervals.length = anchorStart;
          if (mixed) {
            interval.station = undefined;
            interval.fuelGrade = undefined;
          }
          intervals.push(interval);
        }
      }
      anchor = current;
      anchorStart = intervals.length;
      volume = 0;
      mixed = false;
    } else if (anchor && (anchor.station.trim() !== current.station.trim() || anchor.fuelGrade !== current.fuelGrade)) {
      mixed = true;
    }
    previous = current;
  }

  const totalDistance = intervals.reduce((sum, interval) => sum + interval.distance, 0);
  const totalConsumed = intervals.reduce((sum, interval) => sum + interval.consumed, 0);
  const average = totalDistance > 0 ? (totalConsumed / totalDistance) * 100 : 0;
  const recentIntervals = intervals.slice(-3);
  const recentDistance = recentIntervals.reduce((sum, interval) => sum + interval.distance, 0);
  const recentConsumed = recentIntervals.reduce((sum, interval) => sum + interval.consumed, 0);
  const sortedByValue = [...intervals].sort((a, b) => a.per100km - b.per100km);

  return {
    intervals,
    average,
    recent: recentDistance > 0 ? (recentConsumed / recentDistance) * 100 : 0,
    best: sortedByValue[0],
    worst: sortedByValue.at(-1),
    totalDistance,
    confidence: confidenceFor(intervals.length, totalDistance),
    unit,
    hint: intervals.length > 0 ? undefined : explainMissingConsumption(vehicle, ordered.filter(hasOdometer), capacity),
  };
}

function buildInterval(
  from: FuelRecord,
  to: FuelRecord,
  distance: number,
  consumed: number,
  method: ConsumptionMethod,
): ConsumptionInterval | null {
  if (!Number.isFinite(distance) || !Number.isFinite(consumed) || distance <= 0 || consumed <= 0) return null;
  const per100km = (consumed / distance) * 100;
  if (per100km < MIN_PER_100KM || per100km > MAX_PER_100KM) return null;

  return {
    fromRecordId: from.id,
    toRecordId: to.id,
    fromDate: from.date,
    toDate: to.date,
    distance,
    consumed,
    per100km,
    costPerKm: (consumed * paidUnitPrice(from)) / distance,
    method,
    fuelGrade: from.fuelGrade,
    station: from.station.trim() || undefined,
  };
}

function confidenceFor(count: number, distance: number): ConsumptionSummary["confidence"] {
  if (count === 0) return "none";
  if (count >= 6 && distance >= 1500) return "high";
  if (count >= 3 && distance >= 500) return "medium";
  return "low";
}

function explainMissingConsumption(vehicle: Vehicle, ordered: FuelRecord[], capacity: number | undefined) {
  if (ordered.length < 2) return "至少需要两笔带里程的补能记录。";
  const hasLevels = ordered.some((record) => record.fuelLevelBefore != null || record.fuelLevelAfter != null);
  const fullTankCount = ordered.filter((record) => record.fullTank).length;
  if (hasLevels && !capacity) {
    return vehicle.energyType === "纯电" ? "填写电池容量后即可按电量估算能耗。" : "填写油箱容量后即可按油表刻度估算油耗。";
  }
  if (fullTankCount < 2) return "请记录相邻两次的加注后、加注前刻度，或记录两个加满点。";
  return "现有记录的里程或油量不合理，暂时无法估算。";
}

export type FuelPriceStats = {
  latestUnitPrice?: number;
  averageUnitPrice: number;
  totalCost: number;
  totalVolume: number;
};

export function calculateFuelPriceStats(fuelRecords: FuelRecord[]): FuelPriceStats {
  const active = fuelRecords.filter((record) => !isDeleted(record));
  const totalCost = active.reduce((sum, record) => sum + recordCost(record), 0);
  const totalVolume = active.reduce((sum, record) => sum + record.volume, 0);
  const latest = [...active].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];

  return {
    latestUnitPrice: latest ? paidUnitPrice(latest) : undefined,
    averageUnitPrice: totalVolume > 0 ? totalCost / totalVolume : 0,
    totalCost,
    totalVolume,
  };
}
