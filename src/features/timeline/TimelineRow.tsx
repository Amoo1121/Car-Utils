import { Droplets, Fuel, Receipt, RotateCcw, Zap } from "lucide-react";
import { fuelQuantityLabel, type TimelineEntry } from "../../domain/timeline/timeline";
import { useWorkspace } from "../../app/workspace";
import { dateLabel, km, money } from "../../ui/format";

export function TimelineRow({ entry, unit = "L" }: { entry: TimelineEntry; unit?: "L" | "kWh" }) {
  const { openEditor, restore } = useWorkspace();
  const icon =
    entry.kind === "fuel" ? unit === "kWh" ? <Zap size={18} /> : <Fuel size={18} /> : entry.kind === "wash" ? <Droplets size={18} /> : <Receipt size={18} />;
  const { title, subtitle } = entry;

  const content = (
    <>
      <span className={`timeline-icon tone-${entry.kind}`} aria-hidden="true">
        {icon}
      </span>
      <span className="timeline-copy">
        {entry.kind === "fuel" ? (
          <>
            <strong title={title}>
              {entry.record.fuelGrade ? (
                <><span className="timeline-kind">{unit === "kWh" ? "充电" : "加油"} · </span>{entry.record.fuelGrade}</>
              ) : title}
            </strong>
            <small className="timeline-fuel" title={subtitle}>
              {entry.record.station.trim() && <span className="timeline-station">{entry.record.station.trim()}</span>}
              <span>{fuelQuantityLabel(entry.record, unit)}</span>
            </small>
          </>
        ) : (
          <>
            <strong title={title}>{title}</strong>
            <small title={subtitle}>{subtitle}</small>
          </>
        )}
      </span>
      <span className="timeline-meta">
        <strong>{money(entry.amount, true)}</strong>
        <small>
          {dateLabel(entry.date)}
          {entry.odometer ? <span className="timeline-distance">{km(entry.odometer)}</span> : null}
        </small>
      </span>
    </>
  );

  if (entry.deleted) {
    return (
      <li className="timeline-row deleted">
        <div className="timeline-row-inner">{content}</div>
        <button className="button button-soft button-sm" type="button" onClick={() => restore(entry.kind, entry.id)}>
          <RotateCcw size={14} />
          恢复
        </button>
      </li>
    );
  }

  return (
    <li className="timeline-row">
      <button className="timeline-row-inner" type="button" onClick={() => openEditor({ kind: entry.kind, recordId: entry.id })}>
        {content}
      </button>
    </li>
  );
}
