import { calculateConsumption } from "./consumption";
import type { FuelRecord, Vehicle } from "../store/types";
import { compactDate, isDeleted, paidUnitPrice, recordCost, stationName } from "../store/utils";

export type ChartPoint = {
  label: string;
  value: number;
  detail?: string;
};

export type FuelOverviewStats = {
  fuelCost: number;
  fuelVolume: number;
  distance: number;
  avgConsumption: number;
  firstOdometer?: number;
  latestOdometer?: number;
  odometerRecordCount: number;
};

export type StationSummary = {
  station: string;
  recordCount: number;
  avgUnitPrice: number;
  totalVolume: number;
};

export type StationPerformance = StationSummary & {
  grade: string;
  intervals: number;
  avgKmPerLiter: number;
  avgConsumption: number;
  relativeToAverage: number;
};

export type FuelInsights = {
  pricePoints: ChartPoint[];
  costPoints: ChartPoint[];
  stationSummaries: StationSummary[];
  stationPerformances: StationPerformance[];
  canCompareStations: boolean;
  hasTankSize: boolean;
  validIntervalCount: number;
  overallKmPerLiter: number;
};

export function calculateFuelOverview(fuelRecords: FuelRecord[], vehicle?: Vehicle): FuelOverviewStats {
  const activeRecords = fuelRecords.filter((record) => !isDeleted(record) && (!vehicle || record.vehicleId === vehicle.id));
  const fuelCost = activeRecords.reduce((sum, record) => sum + recordCost(record), 0);
  const fuelVolume = activeRecords.reduce((sum, record) => sum + record.volume, 0);
  const recordsWithOdometer = activeRecords.filter((record) => typeof record.odometer === "number");
  const sortedFuel = [...recordsWithOdometer].sort((a, b) => a.odometer! - b.odometer!);
  const firstOdometer = sortedFuel[0]?.odometer;
  const latestOdometer = sortedFuel.at(-1)?.odometer;
  const distance =
    sortedFuel.length >= 2 ? sortedFuel[sortedFuel.length - 1].odometer! - sortedFuel[0].odometer! : 0;

  const avgConsumption = vehicle ? calculateConsumption(vehicle, activeRecords).average : 0;

  return {
    fuelCost,
    fuelVolume,
    distance,
    avgConsumption,
    firstOdometer,
    latestOdometer,
    odometerRecordCount: sortedFuel.length,
  };
}

export function calculateFuelInsights(vehicle: Vehicle, fuelRecords: FuelRecord[], consumption = calculateConsumption(vehicle, fuelRecords), trendLimit = 12): FuelInsights {
  const ordered = fuelRecords
    .filter((record) => !isDeleted(record) && record.vehicleId === vehicle.id)
    .sort((a, b) => a.date.localeCompare(b.date));
  const recent = ordered.slice(-trendLimit);
  const pricePoints = recent.map((record) => ({
    label: compactDate(record.date),
    value: paidUnitPrice(record),
    detail: record.station || undefined,
  }));
  const costPoints = recent.map((record) => ({
    label: compactDate(record.date),
    value: recordCost(record),
  }));

  const stationSummaryMap = new Map<string, { count: number; paidTotal: number; volume: number }>();
  const qualitySummaryMap = new Map<string, { count: number; paidTotal: number; volume: number }>();
  ordered.forEach((record) => {
    const station = stationName(record);
    const grade = record.fuelGrade || "未记录油品";
    const qualityKey = JSON.stringify([station, grade]);
    const current = stationSummaryMap.get(station) ?? { count: 0, paidTotal: 0, volume: 0 };
    current.count += 1;
    current.paidTotal += recordCost(record);
    current.volume += record.volume;
    stationSummaryMap.set(station, current);

    const currentQuality = qualitySummaryMap.get(qualityKey) ?? { count: 0, paidTotal: 0, volume: 0 };
    currentQuality.count += 1;
    currentQuality.paidTotal += recordCost(record);
    currentQuality.volume += record.volume;
    qualitySummaryMap.set(qualityKey, currentQuality);
  });

  const stationSummaries: StationSummary[] = [...stationSummaryMap.entries()]
    .map(([station, summary]) => ({
      station,
      recordCount: summary.count,
      avgUnitPrice: summary.paidTotal / (summary.volume || 1),
      totalVolume: summary.volume,
    }))
    .sort((a, b) => b.recordCount - a.recordCount || a.avgUnitPrice - b.avgUnitPrice);

  const tankSize =
    vehicle.energyType !== "纯电" && vehicle.tankSize && vehicle.tankSize > 0 ? vehicle.tankSize : undefined;
  const performanceMap = new Map<string, { intervals: number; distanceTotal: number; consumedTotal: number }>();
  for (const interval of consumption.intervals) {
    if (!interval.station || !interval.fuelGrade || consumption.unit !== "L") continue;
    const key = JSON.stringify([interval.station, interval.fuelGrade]);
    const stats = performanceMap.get(key) ?? { intervals: 0, distanceTotal: 0, consumedTotal: 0 };
    stats.intervals++;
    stats.distanceTotal += interval.distance;
    stats.consumedTotal += interval.consumed;
    performanceMap.set(key, stats);
  }

  const overallDistance = [...performanceMap.values()].reduce((sum, performance) => sum + performance.distanceTotal, 0);
  const overallConsumed = [...performanceMap.values()].reduce((sum, performance) => sum + performance.consumedTotal, 0);
  const overallKmPerLiter = overallConsumed > 0 ? overallDistance / overallConsumed : 0;
  const stationPerformances: StationPerformance[] = [...performanceMap.entries()]
    .map(([qualityKey, performance]) => {
      const [station, grade] = JSON.parse(qualityKey) as [string, string];
      const summary = qualitySummaryMap.get(qualityKey);
      const avgKmPerLiter = performance.distanceTotal / performance.consumedTotal;
      const avgConsumption = (performance.consumedTotal / performance.distanceTotal) * 100;
      return {
        station,
        grade,
        intervals: performance.intervals,
        avgKmPerLiter,
        avgConsumption,
        relativeToAverage: overallKmPerLiter > 0 ? (avgKmPerLiter / overallKmPerLiter - 1) * 100 : 0,
        recordCount: summary?.count ?? 0,
        avgUnitPrice: summary ? summary.paidTotal / (summary.volume || 1) : 0,
        totalVolume: summary?.volume ?? 0,
      };
    })
    .filter((item) => item.intervals >= 2)
    .sort((a, b) => b.avgKmPerLiter - a.avgKmPerLiter);

  return {
    pricePoints,
    costPoints,
    stationSummaries,
    stationPerformances,
    canCompareStations: new Set(stationPerformances.map((item) => item.station)).size >= 2,
    hasTankSize: Boolean(tankSize),
    validIntervalCount: [...performanceMap.values()].reduce((sum, item) => sum + item.intervals, 0),
    overallKmPerLiter,
  };
}
