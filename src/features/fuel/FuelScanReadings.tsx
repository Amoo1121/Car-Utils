import { ArrowLeftRight, ChevronDown, Gauge } from "lucide-react";
import { useState } from "react";
import { suggestReadings, type ReadingPicks, type ScanReview } from "../../domain/fuel/fuelScreenshot";
import type { FuelRecordDraft } from "../../domain/fuel/fuelService";
import { NumberField, Toggle } from "../../ui/fields";
import { km } from "../../ui/format";

type Props = {
  review: ScanReview;
  draft: FuelRecordDraft;
  onFill: (checked: boolean) => void;
  onPick: (picks: ReadingPicks) => void;
  onEdit: (values: Partial<FuelRecordDraft>) => void;
  onSwap: () => void;
  error: (key: keyof FuelRecordDraft) => string | undefined;
};

export function FuelScanReadings({ review, draft, onFill, onPick, onEdit, onSwap, error }: Props) {
  const [expanded, setExpanded] = useState(false);
  const picks = suggestReadings(review, draft);
  const offer = [
    picks.fuelLevelBefore && (picks.fuelLevelBefore.value + "% → " + (picks.fuelLevelAfter?.value ?? "100") + "%"),
    picks.odometer && km(Number(picks.odometer.value)),
  ].filter(Boolean).join(" · ");
  const { levels, odometers } = review;
  const hasChoices = levels.length > 0 || odometers.length > 1 || (odometers.length > 0 && !review.draft.odometer);
  const unassigned = !offer && (
    levels.some((l) => l.value !== draft.fuelLevelBefore && l.value !== draft.fuelLevelAfter) ||
    (odometers.length > 0 && !draft.odometer)
  );
  const show = expanded || unassigned;
  return (
    <section className="scan-readings" aria-label="车辆读数">
      <div className="scan-readings-head">
        <strong><Gauge size={16} /> 车辆读数</strong>
        <Toggle label="已加满" checked={draft.fullTank} onChange={onFill} />
      </div>
      {review.conflictingDay && (
        <p className="inline-warning" role="alert">车机更新日期与订单不一致，请核对读数所属日期。</p>
      )}
      {offer && (
        <button className="button button-soft scan-offer" type="button" onClick={() => onPick(picks)}>
          填入截图读数 · {offer}
        </button>
      )}
      <div className="scan-pricing">
        <NumberField label="加油前油位" value={draft.fuelLevelBefore} placeholder="选填" suffix="%"
          max={100} error={error("fuelLevelBefore")} onChange={(fuelLevelBefore) => onEdit({ fuelLevelBefore })} />
        <NumberField label="加油后油位" value={draft.fuelLevelAfter} placeholder="选填" suffix="%"
          max={100} error={error("fuelLevelAfter")} onChange={(fuelLevelAfter) => onEdit({ fuelLevelAfter })} />
        <NumberField label="总里程" value={draft.odometer} placeholder="选填" suffix="km"
          error={error("odometer")} onChange={(odometer) => onEdit({ odometer })} />
      </div>
      {hasChoices && (
        <div className="scan-reading-tools">
          {!unassigned && (
            <button className="link-button" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? "收起读数" : "选择截图读数"} <ChevronDown size={14} />
            </button>
          )}
          {unassigned && <span>选择读数的用途</span>}
          {levels.length > 0 && !draft.fullTank && (draft.fuelLevelBefore || draft.fuelLevelAfter) && (
            <button className="link-button" type="button" onClick={onSwap}>
              <ArrowLeftRight size={14} /> 对调前后油位
            </button>
          )}
        </div>
      )}
      {hasChoices && show && (
        <div className="scan-reading-list">
          {levels.map((level, index) => (
            <div className="scan-reading" key={index}>
              <span>
                <strong>{level.value}%</strong>
                {level.date && <small>{level.date} {level.time}</small>}
              </span>
              <button type="button" className="chip" aria-pressed={draft.fuelLevelBefore === level.value}
                onClick={() => onPick({ fuelLevelBefore: level.source })}>设为加油前</button>
              <button type="button" className="chip" aria-pressed={draft.fuelLevelAfter === level.value}
                onClick={() => onPick({ fuelLevelAfter: level.source })}>设为加油后</button>
            </div>
          ))}
          {odometers.map((reading) => (
            <button type="button" className="chip" key={reading.value} aria-pressed={draft.odometer === reading.value}
              onClick={() => onPick({ odometer: reading })}>使用截图里程 {km(Number(reading.value))}</button>
          ))}
        </div>
      )}
    </section>
  );
}
