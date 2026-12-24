import { BarChart3, Gauge, Info, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { calculateConsumption } from "../../domain/analytics/consumption";
import { filterByPeriod, monthlyCosts, resolvePeriod, summarizeCosts } from "../../domain/analytics/costAnalytics";
import { calculateFuelInsights } from "../../domain/analytics/fuelAnalytics";
import { compactDate, filterActive } from "../../shared/carData";
import { useWorkspace } from "../../app/workspace";
import { BarList, LineChart, StackedBars } from "../../ui/charts";
import { EmptyState } from "../../ui/EmptyState";
import { PeriodFilter, type Period } from "../../ui/PeriodFilter";
import { km, money, num, shortMonth } from "../../ui/format";
import { categoryColors } from "../../ui/palette";

const confidenceLabels = { none: "暂无数据", low: "样本较少", medium: "较可靠", high: "可靠" } as const;

export function InsightsPage() {
  const { vehicle, fuelRecords, washRecords, expenseRecords, openEditor } = useWorkspace();
  const [period, setPeriod] = useState<Period>("12m");

  const data = useMemo(() => {
    if (!vehicle) return null;
    const fuel = filterActive(fuelRecords);
    const wash = filterActive(washRecords);
    const expense = filterActive(expenseRecords);
    const records = { fuelRecords: fuel, washRecords: wash, expenseRecords: expense };
    const summary = summarizeCosts(vehicle, records, period);
    const range = resolvePeriod(period);
    const periodFuel = filterByPeriod(fuel, range);
    const periodWash = filterByPeriod(wash, range);
    const filtered = { fuelRecords: periodFuel, washRecords: periodWash, expenseRecords: filterByPeriod(expense, range) };
    const consumption = calculateConsumption(vehicle, periodFuel);
    const dates = [...periodFuel, ...periodWash, ...filtered.expenseRecords].map((item) => item.date);
    const start = range.start || dates.sort()[0] || range.end;
    const span = monthIndex(range.end) - monthIndex(start) + 1;
    return {
      summary,
      consumption,
      months: monthlyCosts(filtered, Math.min(span, 36), range.end),
      truncated: span > 36,
      stations: calculateFuelInsights(vehicle, periodFuel, consumption, 24),
      wash: {
        count: periodWash.length,
        average: periodWash.length ? periodWash.reduce((sum, record) => sum + record.cost, 0) / periodWash.length : 0,
        interval: averageInterval(periodWash.map((record) => record.date)),
      },
    };
  }, [expenseRecords, fuelRecords, period, vehicle, washRecords]);

  if (!vehicle || !data) {
    return (
      <EmptyState icon={<BarChart3 size={36} />} title="还没有车辆">
        添加车辆并记录几笔后，这里会显示油耗、成本和趋势。
      </EmptyState>
    );
  }

  const { summary, consumption } = data;
  const unit = consumption.unit;
  const isEv = unit === "kWh";

  return (
    <div className="page-stack">
      <header className="page-head">
        <div>
          <h1>洞察</h1>
          <p>{vehicle.nickname} · 按所选期间的记录统计</p>
        </div>
        <PeriodFilter value={period} onChange={setPeriod} />
      </header>

      <section className="kpi-grid">
        <Kpi label="总支出" value={money(summary.total, true)} detail={`${summary.recordCount} 笔`} />
        <Kpi
          label="行驶里程"
          value={km(summary.distance)}
          detail={summary.distance ? "含期初前最近一次读数至期末读数" : "记录里程后可统计"}
        />
        <Kpi
          label="每公里成本"
          value={summary.costPerKm ? `${money(summary.costPerKm, true)}` : "—"}
          detail="含加油、洗车与全部费用"
        />
        <Kpi
          label={isEv ? "平均电耗" : "平均油耗"}
          value={consumption.average ? `${num(consumption.average, 2)}` : "—"}
          unit={consumption.average ? `${unit}/100km` : undefined}
          detail={
            consumption.average
              ? `${confidenceLabels[consumption.confidence]} · ${consumption.intervals.length} 个区间`
              : (consumption.hint ?? "")
          }
        />
      </section>

      <section className="card">
        <header className="card-head">
          <h2>月度支出{data.truncated && " · 仅展示末 36 个月"}</h2>
          <span className="card-sub">
            {isEv ? "充电" : "加油"} {money(summary.fuel, true)} · 洗车 {money(summary.wash, true)} · 其他{" "}
            {money(summary.expense, true)}
          </span>
        </header>
        <StackedBars
          data={data.months.map((month) => ({
            ...month,
            label: data.months.length > 12 ? month.month.slice(2).replace("-", "/") : shortMonth(month.month),
          }))}
          format={(value) => money(value, true)}
          labelFor={(item) => item.label}
          series={[
            { key: "fuel", label: isEv ? "充电" : "加油", color: categoryColors.fuel },
            { key: "wash", label: "洗车", color: categoryColors.wash },
            { key: "expense", label: "其他费用", color: categoryColors.expense },
          ]}
        />
      </section>

      <div className="two-col">
        <section className="card">
          <header className="card-head">
            <h2>
              <Gauge size={17} />
              {isEv ? "电耗" : "油耗"}趋势
            </h2>
            {consumption.recent > 0 && (
              <span className="card-sub">
                最近 {num(consumption.recent, 1)} {unit}/100km
              </span>
            )}
          </header>
          {consumption.intervals.length > 0 ? (
            <>
              <LineChart
                color={categoryColors.fuel}
                format={(value) => `${num(value, 2)} ${unit}/100km`}
                points={consumption.intervals.slice(-20).map((interval) => ({
                  label: compactDate(interval.toDate),
                  value: interval.per100km,
                  detail: `${km(interval.distance)}${interval.method === "full_tank" ? " · 满箱法" : " · 油表法"}`,
                }))}
                referenceLabel={`均值 ${num(consumption.average, 1)}`}
                referenceValue={consumption.average}
              />
              <dl className="mini-stats">
                {consumption.intervals.length > 1 && consumption.best && (
                  <div>
                    <dt>最省</dt>
                    <dd>
                      {num(consumption.best.per100km, 1)} · {consumption.best.toDate}
                    </dd>
                  </div>
                )}
                {consumption.intervals.length > 1 && consumption.worst && (
                  <div>
                    <dt>最费</dt>
                    <dd>
                      {num(consumption.worst.per100km, 1)} · {consumption.worst.toDate}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>统计里程</dt>
                  <dd>{km(consumption.totalDistance)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <div className="card-empty">
              <Info size={20} />
              <p>{consumption.hint}</p>
              {consumption.hint?.includes("容量") && (
                <button
                  className="button button-soft button-sm"
                  type="button"
                  onClick={() => openEditor({ kind: "vehicle", vehicleId: vehicle.id })}
                >
                  填写容量
                </button>
              )}
            </div>
          )}
        </section>

        <section className="card">
          <header className="card-head">
            <h2>{isEv ? "电价" : "油价"}走势</h2>
            <span className="card-sub">实付单价</span>
          </header>
          <LineChart color="var(--accent)" format={(value) => `${money(value, true)}/${unit}`} points={data.stations.pricePoints} />
        </section>
      </div>

      <div className="two-col">
        <section className="card">
          <header className="card-head">
            <h2>
              <Trophy size={17} />
              {isEv ? "充电站" : "加油站"}
            </h2>
            <span className="card-sub">按次数</span>
          </header>
          <BarList
            format={(value) => `${value} 次`}
            items={data.stations.stationSummaries.slice(0, 6).map((station) => ({
              label: station.station,
              value: station.recordCount,
              color: categoryColors.fuel,
              detail: `均价 ${money(station.avgUnitPrice, true)}/${unit} · 共 ${num(station.totalVolume, 0)} ${unit}`,
            }))}
          />
          {data.stations.canCompareStations && (
            <div className="station-compare">
              <h3>每升行驶里程相对均值</h3>
              <ul>
                {data.stations.stationPerformances.slice(0, 4).map((item) => (
                  <li key={`${item.station}-${item.grade}`}>
                    <span>
                      {item.station} · {item.grade} · {item.intervals} 段
                    </span>
                    <strong className={item.relativeToAverage >= 0 ? "positive" : "warn"}>
                      {item.relativeToAverage >= 0 ? "+" : ""}
                      {num(item.relativeToAverage, 1)}%
                    </strong>
                  </li>
                ))}
              </ul>
              <p className="card-sub">受路况、驾驶习惯和混油影响，不能据此判定油品质量。</p>
            </div>
          )}
        </section>

        <section className="card">
          <header className="card-head">
            <h2>费用构成</h2>
          </header>
          <BarList
            format={(value) => money(value)}
            items={[
              ...(summary.fuel > 0 ? [{ label: isEv ? "充电" : "加油", value: summary.fuel, color: categoryColors.fuel }] : []),
              ...(summary.wash > 0
                ? [
                    {
                      label: "洗车",
                      value: summary.wash,
                      color: categoryColors.wash,
                      detail: data.wash.count
                        ? `${data.wash.count} 次 · 平均 ${money(data.wash.average)}${data.wash.interval ? ` · 约每 ${num(data.wash.interval, 0)} 天` : ""}`
                        : undefined,
                    },
                  ]
                : []),
              ...summary.byExpenseCategory.map((item) => ({
                label: item.label,
                value: item.amount,
                color: categoryColors.expense,
                detail: `${item.count} 笔`,
              })),
            ].sort((a, b) => b.value - a.value)}
          />
        </section>
      </div>
    </div>
  );
}

function Kpi({ label, value, unit, detail }: { label: string; value: string; unit?: string; detail?: string }) {
  return (
    <div className="kpi">
      <span>{label}</span>
      <strong>
        {value}
        {unit && <small> {unit}</small>}
      </strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

function averageInterval(dates: string[]) {
  const sorted = [...dates].sort();
  if (sorted.length < 2) return 0;
  const first = new Date(sorted[0]).getTime();
  const last = new Date(sorted.at(-1)!).getTime();
  return (last - first) / 86_400_000 / (sorted.length - 1);
}

function monthIndex(date: string) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
}
