import {
  ArrowRight,
  BellRing,
  CalendarClock,
  Gauge,
  Route,
  Wallet,
  Car,
  Droplets,
  Fuel,
  Plus,
  Receipt,
  ScanLine,
  ChevronRight,
  Settings2,
  Wrench,
  Zap,
} from "lucide-react";
import { useMemo } from "react";
import { calculateConsumption, calculateFuelPriceStats } from "../../domain/analytics/consumption";
import { monthlyCosts, summarizeCosts } from "../../domain/analytics/costAnalytics";
import { buildReminders, type Reminder } from "../../domain/reminders/reminders";
import { buildTimeline } from "../../domain/timeline/timeline";
import { estimateOdometer } from "../../domain/vehicle/odometer";
import { filterActive } from "../../shared/carData";
import { useWorkspace } from "../../app/workspace";
import { MonthlySpendingChart } from "../../ui/charts";
import { EmptyState } from "../../ui/EmptyState";
import { money, num } from "../../ui/format";
import { TimelineRow } from "../timeline/TimelineRow";

export function HomePage() {
  const workspace = useWorkspace();
  const { vehicle, fuelRecords, washRecords, expenseRecords, allFuelRecords, openEditor, navigate, session, allVehicles } =
    workspace;

  const data = useMemo(() => {
    if (!vehicle) return null;
    const fuel = filterActive(fuelRecords);
    const wash = filterActive(washRecords);
    const expense = filterActive(expenseRecords);
    const records = { fuelRecords: fuel, washRecords: wash, expenseRecords: expense };
    return {
      odometer: estimateOdometer(vehicle, [...allFuelRecords, ...washRecords, ...expenseRecords]),
      consumption: calculateConsumption(vehicle, fuel),
      price: calculateFuelPriceStats(fuel),
      month: summarizeCosts(vehicle, records, "30d"),
      year: summarizeCosts(vehicle, records, "12m"),
      months: monthlyCosts(records, 6),
      reminders: buildReminders({ vehicle, fuelRecords: fuel, washRecords: wash, expenseRecords: expense }),
      recent: buildTimeline(records, { unit: vehicle.energyType === "纯电" ? "kWh" : "L" }).slice(0, 7),
      total: fuel.length + wash.length + expense.length,
    };
  }, [allFuelRecords, expenseRecords, fuelRecords, vehicle, washRecords]);

  if (!vehicle || !data) {
    return (
      <EmptyState
        action={
          <button className="button button-primary" type="button" onClick={() => openEditor({ kind: "vehicle" })}>
            <Plus size={18} />
            添加我的车
          </button>
        }
        icon={<Car size={36} />}
        secondary={
          allVehicles.length > 0 ? undefined : (
            <button className="button button-ghost" type="button" onClick={() => navigate("settings", "data")}>
              从备份导入
            </button>
          )
        }
        title={`欢迎，${session.authUser?.displayName ?? ""}`}
      >
        添加车辆后，加油、洗车、保养和各种费用都会按车独立记录，自动算出油耗、每公里成本，并在保险、年检、保养到期前提醒你。
      </EmptyState>
    );
  }

  const isEv = vehicle.energyType === "纯电";
  const unit = data.consumption.unit;
  return (
    <div className="page-stack dashboard">
      <header className="page-head">
        <div>
          <h1>用车概览</h1>
          <p>
            {[vehicle.nickname, vehicle.year && vehicle.year + " 款", vehicle.energyType].filter(Boolean).join(" · ")}
            <button
              aria-label="编辑车辆"
              title="编辑车辆"
              className="icon-button vehicle-edit"
              type="button"
              onClick={() => openEditor({ kind: "vehicle", vehicleId: vehicle.id })}
            >
              <Settings2 size={15} />
            </button>
          </p>
        </div>
        <section className="quick-row" aria-label="快速记录">
          {!isEv && (
            <button className="quick-chip quick-scan" type="button" onClick={() => openEditor({ kind: "fuelScan" })}>
              <ScanLine size={20} />
              <span>截图记账</span>
            </button>
          )}
          <button className="quick-chip tone-fuel" type="button" onClick={() => openEditor({ kind: "fuel" })}>
            {isEv ? <Zap size={20} /> : <Fuel size={20} />}
            <span>{isEv ? "充电" : "加油"}</span>
          </button>
          <button className="quick-chip tone-wash" type="button" onClick={() => openEditor({ kind: "wash" })}>
            <Droplets size={20} />
            <span>洗车</span>
          </button>
          <button
            className="quick-chip tone-expense"
            type="button"
            onClick={() => openEditor({ kind: "expense", category: "maintenance" })}
          >
            <Wrench size={20} />
            <span>保养</span>
          </button>
          <button className="quick-chip tone-expense" type="button" onClick={() => openEditor({ kind: "expense" })}>
            <Receipt size={20} />
            <span>费用</span>
          </button>
        </section>
      </header>

      <dl className="metrics">
        <div>
          <dt>
            <button type="button" onClick={() => navigate("timeline", undefined, { period: "30d" })}>
              <Wallet size={16} />近 30 天支出 <ChevronRight size={14} />
            </button>
          </dt>
          <dd>{money(data.month.total, true)}</dd>
          <small>{data.month.recordCount} 笔记录</small>
        </div>
        <div>
          <dt>
            <button type="button" onClick={() => navigate("timeline")}>
              <Gauge size={16} />总里程 <ChevronRight size={14} />
            </button>
          </dt>
          <dd>
            {data.odometer.latest ? num(data.odometer.latest, 1) : "—"} <small>km</small>
          </dd>
          <small>
            {data.odometer.dailyDistance ? "日均 " + num(data.odometer.dailyDistance, 1) + " km" : "以最高里程读数为准"}
          </small>
        </div>
        <div>
          <dt>
            <button type="button" onClick={() => navigate("insights", undefined, { period: "all" })}>
              {isEv ? <Zap size={16} /> : <Fuel size={16} />}平均{isEv ? "电耗" : "油耗"} <ChevronRight size={14} />
            </button>
          </dt>
          <dd>
            {data.consumption.average ? num(data.consumption.average, 2) : "—"} <small>{unit}/100km</small>
          </dd>
          <small>{data.consumption.intervals.length ? "全部 · " + data.consumption.intervals.length + " 个区间" : "暂无有效区间"}</small>
        </div>
        <div>
          <dt>
            <button type="button" onClick={() => navigate("insights")}>
              <Route size={16} />每公里成本 <ChevronRight size={14} />
            </button>
          </dt>
          <dd>
            {data.year.distance ? money(data.year.costPerKm, true) : "—"} <small>/km</small>
          </dd>
          <small>近 12 个月 · 含全部费用</small>
        </div>
      </dl>
      {data.consumption.hint && data.price.totalVolume > 0 && <p className="card-description">{data.consumption.hint}</p>}

      <div className="home-grid">
        <section className={"card home-reminders" + (!data.reminders.length ? " no-reminders" : "")}>
          <header className="card-head">
            <h2>
              <BellRing size={17} />
              提醒
            </h2>
            {data.reminders.length > 0 && <span className="badge">{data.reminders.length}</span>}
          </header>
          {data.reminders.length === 0 ? (
            <div className="card-empty">
              <CalendarClock size={22} />
              <p>暂无待办</p>
              <button
                className="button button-soft button-sm"
                type="button"
                onClick={() => openEditor({ kind: "expense", category: "insurance" })}
              >
                添加保险 / 年检
              </button>
            </div>
          ) : (
            <ul className="reminder-list">
              {data.reminders.map((reminder) => (
                <ReminderItem key={reminder.id} reminder={reminder} />
              ))}
            </ul>
          )}
        </section>

        <section className="card home-spending">
          <header className="card-head">
            <h2>近 6 个月支出</h2>
            <button className="link-button" type="button" onClick={() => navigate("insights")}>
              查看洞察 <ArrowRight size={14} />
            </button>
          </header>
          <MonthlySpendingChart
            data={data.months}
            isEv={isEv}
            height={136}
            onDetail={(range) => navigate("timeline", undefined, range)}
          />
          {data.price.latestUnitPrice != null && (
            <div className="price-foot">
              <span>最近实付{isEv ? "电价" : "油价"}</span>
              <strong>
                {money(data.price.latestUnitPrice, true)}/{unit}
              </strong>
            </div>
          )}
        </section>

        <section className="card home-recent">
          <header className="card-head">
            <h2>最近记录</h2>
            {data.total > 0 && (
              <button className="link-button" type="button" onClick={() => navigate("timeline")}>
                全部 {data.total} 条 <ArrowRight size={14} />
              </button>
            )}
          </header>
          {data.recent.length === 0 ? (
            <div className="card-empty">
              <p>还没有用车记录</p>
            </div>
          ) : (
            <ul className="timeline-list">
              {data.recent.map((entry) => (
                <TimelineRow entry={entry} key={entry.kind + entry.id} unit={unit} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function ReminderItem({ reminder }: { reminder: Reminder }) {
  const { openEditor, vehicle } = useWorkspace();
  const action =
    reminder.kind === "expense"
      ? { label: "已完成", run: () => openEditor({ kind: "expense", renewFromId: reminder.sourceId }) }
      : reminder.kind === "wash"
        ? { label: "去记录", run: () => openEditor({ kind: "wash" }) }
        : { label: "去填写", run: () => vehicle && openEditor({ kind: "vehicle", vehicleId: vehicle.id }) };
  return (
    <li className={`reminder severity-${reminder.severity}`}>
      <span className="reminder-dot" aria-hidden="true" />
      <div className="reminder-copy">
        <strong>{reminder.title}</strong>
        <small>{reminder.detail}</small>
      </div>
      <button className="button button-soft button-sm" type="button" onClick={action.run}>
        {action.label}
      </button>
    </li>
  );
}
