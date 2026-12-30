import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { costPeriodLabels, resolvePeriod, type CostPeriod, type DateRange } from "../domain/analytics/costAnalytics";
import { today } from "../domain/store/utils";

export type Period = CostPeriod | DateRange;

export function readPeriod(params: URLSearchParams, fallback: CostPeriod): Period {
  const preset = params.get("period");
  if (preset && Object.hasOwn(costPeriodLabels, preset)) return preset as CostPeriod;
  const start = params.get("start");
  const end = params.get("end");
  const valid = (value: string | null): value is string =>
    !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value);
  return valid(start) && valid(end) ? { start, end } : fallback;
}

export function periodParams(value: Period, fallback: CostPeriod) {
  return typeof value === "string" ? { period: value === fallback ? undefined : value } : value;
}

export function PeriodFilter({ value, onChange }: { value: Period; onChange: (next: Period) => void }) {
  const [lastCustom, setLastCustom] = useState<DateRange | undefined>(typeof value === "string" ? undefined : value);
  const custom = typeof value !== "string";
  const setRange = (range: DateRange) => {
    setLastCustom(range);
    onChange(range);
  };
  return (
    <div className="period-control">
      <label>
        <CalendarDays size={15} />
        <select
          aria-label="统计周期"
          value={custom ? "custom" : value}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "custom") setRange(lastCustom ?? resolvePeriod(value === "all" ? "month" : value));
            else onChange(next as CostPeriod);
          }}
        >
          {Object.entries(costPeriodLabels).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
          <option value="custom">自定义日期</option>
        </select>
      </label>
      {custom && (
        <>
          <input
            aria-label="开始日期"
            type="date"
            value={value.start}
            max={value.end}
            onChange={({ target }) => target.value && setRange({ ...value, start: target.value })}
          />
          <span>至</span>
          <input
            aria-label="结束日期"
            type="date"
            value={value.end}
            min={value.start}
            max={today()}
            onChange={({ target }) => target.value && setRange({ ...value, end: target.value })}
          />
          {value.start > value.end && <span role="alert">开始日期不能晚于结束日期</span>}
        </>
      )}
    </div>
  );
}
