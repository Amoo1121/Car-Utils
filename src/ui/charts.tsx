import { ArrowRight } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { monthDetailRange, type MonthlyCost, type DateRange } from "../domain/analytics/costAnalytics";
import { money, monthLabel } from "./format";
import { categoryColors } from "./palette";

export function MonthlySpendingChart({ data, range, isEv, onDetail, height = 180 }: {
  data: MonthlyCost[];
  range?: DateRange;
  isEv: boolean;
  onDetail: (range: DateRange) => void;
  height?: number;
}) {
  const bars = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState("");
  const series = [
    { key: "fuel", label: isEv ? "充电" : "加油" },
    { key: "wash", label: "洗车" },
    { key: "expense", label: "其他" },
  ] as const;
  const max = Math.max(0, ...data.map((item) => item.total));
  const latest = data.reduce<MonthlyCost | undefined>((last, item) => item.total > 0 ? item : last, undefined);
  const selected = data.find((item) => item.month === active) ?? latest;
  const lastMonth = data.at(-1)?.month;
  useLayoutEffect(() => {
    const el = bars.current;
    if (el) el.scrollLeft = el.scrollWidth - el.clientWidth;
  }, [lastMonth, data.length, !!latest]);

  if (!selected || !max) return <p className="chart-empty">此期间暂无支出</p>;
  return (
    <figure className="chart stacked-bars">
      <figcaption>
        <strong>{monthLabel(selected.month)} · {money(selected.total, true)}</strong>
        <button type="button" className="link-button" onClick={() => onDetail(monthDetailRange(selected.month, range))}>
          查看明细 <ArrowRight size={14} />
        </button>
      </figcaption>
      <div className="chart-legend">
        {series.map(({ key, label }) => (
          <span key={key}>
            <i style={{ background: categoryColors[key] }} />
            {label} <strong>{money(selected[key], true)}</strong>
          </span>
        ))}
      </div>
      <div aria-label="月度支出" className="bars" role="group" ref={bars} style={{ height }}>
        {data.map((item, index) => (
          <button
            aria-label={[monthLabel(item.month), money(item.total, true),
              ...series.map(({ key, label }) => label + " " + money(item[key], true))].join("，")}
            aria-pressed={item === selected}
            className={item === selected ? "bar active" : "bar"}
            key={item.month}
            type="button"
            onFocus={() => setActive(item.month)}
            onClick={() => setActive(item.month)}
            onMouseEnter={() => setActive(item.month)}
            onKeyDown={(event) => {
              const targets: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: data.length - 1 };
              if (!Object.hasOwn(targets, event.key)) return;
              event.preventDefault();
              bars.current?.querySelectorAll("button")[targets[event.key]]?.focus();
            }}
          >
            <span className="bar-track">
              <span className="bar-stack" style={{ height: (item.total / max) * 100 + "%" }}>
                {series.map(({ key }) => item[key] > 0 && (
                  <span key={key} style={{ background: categoryColors[key], flexGrow: item[key] }} />
                ))}
              </span>
            </span>
            <small>
              {data.length > 12 ? item.month.slice(2).replace("-", "/") :
                <>{Number(item.month.slice(5))}<span>月</span></>}
            </small>
          </button>
        ))}
      </div>
    </figure>
  );
}

export type LinePoint = { label: string; value: number; detail?: string };

export function LineChart({
  label,
  points,
  format,
  color = "var(--accent)",
  height = 160,
  referenceValue,
  referenceLabel,
}: {
  label: string;
  points: LinePoint[];
  format: (value: number) => string;
  color?: string;
  height?: number;
  referenceValue?: number;
  referenceLabel?: string;
}) {
  const gradientId = useId();
  const [active, setActive] = useState<{ index: number; point: LinePoint } | null>(null);
  if (points.length === 0) return <p className="chart-empty">暂无数据</p>;

  const width = 600;
  const padX = 12;
  const padY = 16;
  const values = points.map((point) => point.value);
  const min = Math.min(...values, referenceValue ?? Infinity);
  const max = Math.max(...values, referenceValue ?? -Infinity);
  const span = max - min || Math.max(Math.abs(max) * 0.1, 1);
  const lo = min - span * 0.15;
  const hi = max + span * 0.15;
  const x = (index: number) => (points.length === 1 ? width / 2 : padX + (index / (points.length - 1)) * (width - padX * 2));
  const y = (value: number) => padY + (1 - (value - lo) / (hi - lo)) * (height - padY * 2);
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const area = `${path} L${x(points.length - 1).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z`;
  const focus = active && points[active.index] === active.point ? active.index : points.length - 1;
  const point = points[focus];
  const readout = point.label + " · " + format(point.value);

  function select(position: number) {
    const index = Math.min(points.length - 1, Math.max(0, position));
    if (focus !== index) setActive({ index, point: points[index] });
  }

  function track(element: HTMLDivElement, clientX: number) {
    const rect = element.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const nearest = Math.round(((px - padX) / (width - 2 * padX)) * (points.length - 1));
    select(nearest);
  }

  return (
    <figure className="chart line-chart">
      <figcaption className="chart-readout">
        <strong>{readout}</strong>
        {referenceValue != null && referenceLabel && <span className="chart-average">{referenceLabel}</span>}
        {point.detail && <small title={point.detail}>{point.detail}</small>}
      </figcaption>
      <div
        className="chart-plot"
        role="slider"
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={focus + 1}
        aria-valuetext={[readout, point.detail].filter(Boolean).join("，")}
        tabIndex={0}
        style={{ height }}
        onPointerDown={(event) => track(event.currentTarget, event.clientX)}
        onPointerMove={(event) => track(event.currentTarget, event.clientX)}
        onKeyDown={(event) => {
          const targets: Record<string, number> = {
            ArrowLeft: focus - 1, ArrowRight: focus + 1, ArrowDown: focus - 1, ArrowUp: focus + 1,
            Home: 0, End: points.length - 1,
          };
          if (!Object.hasOwn(targets, event.key)) return;
          event.preventDefault();
          select(targets[event.key]);
        }}
      >
        <svg aria-hidden="true" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.24" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {referenceValue != null && (
            <line className="chart-reference" x1="0" x2={width} y1={y(referenceValue)} y2={y(referenceValue)} />
          )}
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={path} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          <line className="chart-guide" x1={x(focus)} x2={x(focus)} y1="0" y2={height} stroke={color} />
        </svg>
        {points.map((p, i) => (
          <span
            key={i}
            className={i === focus ? "chart-dot active" : "chart-dot"}
            style={{ top: y(p.value), left: x(i) / width * 100 + "%", background: color }}
          />
        ))}
      </div>
      <div className="chart-axis">
        <span>{points[0].label}</span>
        {points.length > 2 && <span>{points[Math.floor(points.length / 2)].label}</span>}
        {points.length > 1 && <span>{points.at(-1)!.label}</span>}
      </div>
    </figure>
  );
}

export function Sparkline({ values, color = "currentColor", width = 96, height = 28 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const path = values
    .map((value, index) => `${index === 0 ? "M" : "L"}${((index / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((value - min) / span) * (height - 4)).toFixed(1)}`)
    .join(" ");
  return (
    <svg aria-hidden="true" className="sparkline" height={height} viewBox={`0 0 ${width} ${height}`} width={width}>
      <path d={path} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

export function BarList({
  items,
  format,
}: {
  items: { label: string; value: number; color?: string; detail?: string }[];
  format: (value: number) => string;
}) {
  const max = Math.max(...items.map((item) => item.value), 1);
  if (items.length === 0) return <p className="chart-empty">暂无数据</p>;
  return (
    <ul className="bar-list">
      {items.map((item) => (
        <li key={item.label}>
          <div className="bar-list-row">
            <span>{item.label}</span>
            <strong>{format(item.value)}</strong>
          </div>
          <div className="bar-list-track">
            <span style={{ width: `${(item.value / max) * 100}%`, background: item.color ?? "var(--accent)" }} />
          </div>
          {item.detail && <small>{item.detail}</small>}
        </li>
      ))}
    </ul>
  );
}

export function Meter({ value, max, tone = "accent", label }: { value: number; max: number; tone?: "accent" | "warn" | "danger"; label: string }) {
  const ratio = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  return (
    <div aria-label={label} aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(ratio * 100)} className={`meter meter-${tone}`} role="meter">
      <span style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}
