import { Download, ListOrdered, Search, Trash2, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { buildTimeline, groupTimelineByMonth, timelineToCsv, type TimelineKind } from "../../domain/timeline/timeline";
import { energyUnit } from "../../domain/analytics/consumption";
import { today } from "../../shared/carData";
import { useWorkspace } from "../../app/workspace";
import { EmptyState } from "../../ui/EmptyState";
import { downloadFile, money, monthLabel } from "../../ui/format";
import { TimelineRow } from "./TimelineRow";
import { PeriodFilter, periodParams, readPeriod } from "../../ui/PeriodFilter";
import { filterByPeriod } from "../../domain/analytics/costAnalytics";

const kindOptions: { value: TimelineKind; label: string }[] = [
  { value: "fuel", label: "加油" },
  { value: "wash", label: "洗车" },
  { value: "expense", label: "费用" },
];

export function TimelinePage({ params }: { params: URLSearchParams }) {
  const { vehicle, fuelRecords, washRecords, expenseRecords, navigate, openEditor } = useWorkspace();
  const trash = params.get("view") === "trash";
  const kinds = (params.get("kind")?.split(",").filter(Boolean) ?? []) as TimelineKind[];
  const [query, setQuery] = useState("");
  const period = useMemo(() => readPeriod(params, "all"), [params]);
  const [limit, setLimit] = useState(60);
  const deferredQuery = useDeferredValue(query);
  const unit = vehicle ? energyUnit(vehicle) : "L";

  const kindFilter = params.get("kind");
  const entries = useMemo(() => {
    const all = buildTimeline(
      { fuelRecords, washRecords, expenseRecords },
      {
        kinds: kindFilter?.split(",") as TimelineKind[] | undefined,
        query: deferredQuery,
        deleted: trash,
        unit,
      },
    );
    return period === "all" ? all : filterByPeriod(all, period);
  }, [fuelRecords, washRecords, expenseRecords, kindFilter, deferredQuery, trash, period, unit]);
  const groups = useMemo(() => groupTimelineByMonth(entries), [entries]);
  const visible = new Set(entries.slice(0, limit));
  const filtered = Boolean(query || kinds.length || period !== "all");
  const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const deletedCount = useMemo(
    () =>
      [fuelRecords, washRecords, expenseRecords].reduce((sum, items) => sum + items.filter((item) => item.deletedAt).length, 0),
    [expenseRecords, fuelRecords, washRecords],
  );

  if (!vehicle) {
    return (
      <EmptyState icon={<ListOrdered size={36} />} title="还没有车辆">
        先在车库里添加一台车。
      </EmptyState>
    );
  }

  function toggleKind(kind: TimelineKind) {
    const next = kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind];
    navigate("timeline", undefined, { ...periodParams(period, "all"), kind: next.join(","), view: trash ? "trash" : undefined });
  }

  return (
    <div className="page-stack timeline-page">
      <header className="page-head">
        <div>
          <h1>{trash ? "回收站" : "记录"}</h1>
          <p>
            {trash
              ? "删除的记录会保留在这里，可以随时恢复"
              : `${vehicle.nickname} · ${entries.length} 条 · 合计 ${money(total, true)}`}
          </p>
        </div>
        <div className="page-head-actions">
          {!trash && entries.length > 0 && deferredQuery === query && (
            <button
              className="button button-ghost button-sm"
              title="导出 CSV"
              aria-label="导出 CSV"
              type="button"
              onClick={() =>
                downloadFile(
                  `car-utils-${vehicle.nickname}-${today()}.csv`,
                  "﻿" + timelineToCsv(entries),
                  "text/csv;charset=utf-8",
                )
              }
            >
              <Download size={15} />
              <span>导出 CSV</span>
            </button>
          )}
          <button
            aria-pressed={trash}
            title={trash ? "退出回收站" : "回收站"}
            aria-label={trash ? "退出回收站" : `回收站${deletedCount ? ` ${deletedCount}` : ""}`}
            className={trash ? "button button-soft button-sm" : "button button-ghost button-sm"}
            type="button"
            onClick={() => navigate("timeline", undefined, { ...periodParams(period, "all"), kind: kinds.join(","), view: trash ? undefined : "trash" })}
          >
            {trash ? <X size={15} /> : <Trash2 size={15} />}
            <span>{trash ? "退出回收站" : `回收站${deletedCount ? ` ${deletedCount}` : ""}`}</span>
          </button>
        </div>
      </header>

      <div className="filter-bar">
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label="搜索记录"
            placeholder="搜索加油站、耗材、备注、金额…"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <PeriodFilter value={period} onChange={(value) => navigate("timeline", undefined, {
          ...periodParams(value, "all"), kind: kinds.join(","), view: trash ? "trash" : undefined,
        })} />
        <div className="chip-group" role="group" aria-label="记录类型">
          {kindOptions.map((option) => (
            <button
              aria-pressed={kinds.includes(option.value)}
              className={kinds.includes(option.value) ? "chip active" : "chip"}
              key={option.value}
              type="button"
              onClick={() => toggleKind(option.value)}
            >
              {option.value === "fuel" && unit === "kWh" ? "充电" : option.label}
            </button>
          ))}
        </div>
        {filtered && (
          <button
            className="link-button clear-filters"
            type="button"
            onClick={() => {
              setQuery("");
              navigate("timeline", undefined, { view: trash ? "trash" : undefined });
            }}
          >
            清除筛选
          </button>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="card card-empty">
          <p>{filtered ? "没有符合条件的记录。" : trash ? "回收站是空的。" : "还没有记录。"}</p>
          {!trash && !filtered && (
            <button className="button button-primary button-sm" type="button" onClick={() => openEditor({ kind: "quick" })}>
              记一笔
            </button>
          )}
        </div>
      ) : (
        groups
          .filter((group) => visible.has(group.entries[0]))
          .map((group) => (
            <section className="month-group" key={group.month}>
              <header className="month-head">
                <h2>{monthLabel(group.month)}</h2>
                <span>
                  {group.entries.length} 条 · {money(group.total, true)}
                </span>
              </header>
              <ul className="timeline-list card">
                {group.entries
                  .filter((entry) => visible.has(entry))
                  .map((entry) => (
                    <TimelineRow entry={entry} key={`${entry.kind}-${entry.id}`} unit={unit} />
                  ))}
              </ul>
            </section>
          ))
      )}
      {entries.length > limit && (
        <button className="button button-soft" type="button" onClick={() => setLimit(limit + 60)}>
          显示更多 · 剩余 {entries.length - limit} 条
        </button>
      )}
    </div>
  );
}
