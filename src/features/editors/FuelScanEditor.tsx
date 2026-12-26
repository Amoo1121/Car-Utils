import { ArrowLeftRight, ScanLine } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { useWorkspace } from "../../app/workspace";
import { collectOrders, missingReadings, orderKey, possibleDuplicates, scanDraft } from "../../domain/fuel/fuelScreenshot";
import { fuelDiscount, listedTotal } from "../../domain/fuel/fuelDraft";
import {
  addFuelRecordToStore,
  buildFuelRecord,
  updateFuelRecordInStore,
  validateFuelDraft,
  type FuelRecordDraft,
} from "../../domain/fuel/fuelService";
import { previousOdometer } from "../../domain/vehicle/odometer";
import { fuelGrades, recordCost, type FuelRecord } from "../../shared/carData";
import { gradeOptionsFor, matchGrade } from "../../domain/fuel/fuelGrades";
import { FuelScreenshots, useFuelScreenshots } from "../fuel/FuelScreenshots";
import { ChipGroup, NumberField, SelectField, TextField, Toggle } from "../../ui/fields";
import { km, money } from "../../ui/format";
import { Sheet } from "../../ui/Sheet";

export function FuelScanEditor({ onClose }: { onClose: () => void }) {
  const { vehicle, fuelRecords, openEditor, mutate } = useWorkspace();
  const gallery = useFuelScreenshots();
  const { photos, busy } = gallery;
  const scans = useMemo(() => photos.flatMap((p) => (p.scan ? [p.scan] : [])), [photos]);
  const orders = useMemo(() => collectOrders(scans), [scans]);
  const [selected, setSelected] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [full, setFull] = useState(false);
  const [edits, setEdits] = useState<Partial<FuelRecordDraft>>({});
  const [touched, setTouched] = useState(false);
  const formId = useId();
  const preferred = dateFilter ? orders.find((item) => item.date === dateFilter) : orders[0];
  const order = selected ? orders.find((item) => orderKey(item) === selected) : preferred;
  const targetDate = edits.date ?? dateFilter;
  const review = scanDraft(scans, order, preferred, full, targetDate);
  const draft = { ...review.draft, ...edits };
  const grades = useMemo(() => gradeOptionsFor(fuelRecords, vehicle?.energyType), [fuelRecords, vehicle?.energyType]);
  const matched = matchGrade(draft.fuelGrade, grades);
  const choices = matched && matched !== "其他" && !grades.includes(matched) ? [...grades, matched] : grades;
  const custom = draft.fuelGrade === "其他" || Boolean(draft.fuelGrade && !matched);
  if (custom && draft.fuelGrade !== "其他") {
    draft.customFuelGrade = draft.fuelGrade;
    draft.fuelGrade = "其他";
  } else if (matched) {
    draft.fuelGrade = matched;
  }
  const reuse = custom ? matchGrade(draft.customFuelGrade, grades) : "";
  draft.fullTank = Number(draft.fuelLevelAfter) === 100;
  const hasEdits = Object.keys(edits).length > 0;
  const useful = Boolean(orders.length || review.odometers.length || review.levels.length);
  const ready = !busy && useful && (!orders.length || Boolean(order));
  if (!vehicle) return null;
  const vehicleId = vehicle.id;

  function edit(values: Partial<FuelRecordDraft>) {
    if (order) setSelected(orderKey(order));
    setEdits((current) => ({ ...current, ...values }));
  }

  function switchOrder(key: string) {
    if (hasEdits && !window.confirm("切换订单会重置本次手动修改，确定切换？")) return;
    setSelected(key);
    setDateFilter("");
    setEdits({});
    setTouched(false);
    setFull(false);
  }

  function setFilled(checked: boolean) {
    setFull(checked);
    const original = scanDraft(scans, order, preferred, false, targetDate).draft;
    setEdits(({ fuelLevelAfter: _after, ...current }) =>
      checked || !original.fullTank ? current : { ...current, fuelLevelAfter: "" },
    );
  }

  function manual(recordId?: string) {
    if (photos.length && !window.confirm("离开截图识别并打开手动编辑？当前截图和未保存内容将被释放。")) return;
    openEditor({ kind: "fuel", recordId });
  }

  const errors = validateFuelDraft(draft);
  if (custom && !draft.customFuelGrade.trim()) errors.customFuelGrade = "请输入油品名称或选择已有油品";
  if (!draft.paidAmount.trim()) errors.paidAmount = "请核对实付金额";
  if (draft.odometer && (!Number.isFinite(Number(draft.odometer)) || Number(draft.odometer) < 0)) errors.odometer = "里程无效";
  const duplicates = possibleDuplicates(draft, fuelRecords, vehicleId);
  const total = listedTotal(draft);
  const paid = Number(draft.paidAmount);
  const volume = Number(draft.volume);
  const calculated = volume * Number(draft.pricePerUnit);
  const receipt = order?.originalAmount;
  // A one-cent difference is common when the receipt truncates the displayed values.
  const mismatch =
    receipt != null &&
    calculated > 0 &&
    Math.abs(receipt - calculated) > 0.011 &&
    Number(order?.volume) === volume &&
    Number(order?.pricePerUnit) === Number(draft.pricePerUnit);
  const needsChoice = mismatch && !("originalAmount" in edits);
  const before = Number(draft.fuelLevelBefore);
  const last = previousOdometer(vehicle, fuelRecords, draft.date);
  const warnings: string[] = [];
  if (!needsChoice && total && paid - total > 0.01) warnings.push("实付高于应付，请核对金额。");
  if (vehicle.tankSize && volume > vehicle.tankSize * (1.05 - before / 100))
    warnings.push("加油量超过预计油箱余量，请核对油位和升数。");
  if (draft.odometer && last && Number(draft.odometer) < last) warnings.push("总里程低于已有读数 " + km(last) + "。");

  function backfill(record: FuelRecord) {
    const changes = missingReadings(record, draft);
    const fields = [
      changes.odometer != null && "总里程 " + changes.odometer + " km",
      changes.fuelLevelBefore != null && "加油前 " + changes.fuelLevelBefore + "%",
      changes.fuelLevelAfter != null && "加油后 " + changes.fuelLevelAfter + "%",
    ].filter(Boolean);
    if (!fields.length || !window.confirm("仅补充 " + record.date + " " + record.station + " 的空缺项？\n" + fields.join(" · ")))
      return;
    const ok = mutate((store, user) => {
      const current = store.fuelRecords.find((r) => r.id === record.id && r.userId === user.id && !r.deletedAt);
      if (!current || current.updatedAt !== record.updatedAt) return null;
      return updateFuelRecordInStore(store, user, record.id, { ...current, ...changes });
    }, "已补充原记录，未新增订单");
    if (ok) onClose();
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!ready || needsChoice) return;
    setTouched(true);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() =>
        document.getElementById(formId)?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus(),
      );
      return;
    }
    if (warnings.length && !window.confirm(warnings.join("\n") + "\n仍按当前数据保存吗？")) return;
    if (duplicates.length && !window.confirm("已存在相似的加油记录，确定再新增一笔吗？")) return;
    const input = buildFuelRecord(vehicleId, reuse ? { ...draft, fuelGrade: reuse } : draft);
    if (mutate((store, user) => addFuelRecordToStore(store, user, input), "已记录加油 " + money(paid, true))) onClose();
  }

  const error = (key: keyof FuelRecordDraft) => (touched ? errors[key] : undefined);
  const hasReadings = Boolean(review.levels.length || review.odometers.length);
  const showChoices = review.levels.some(
    (l) =>
      !l.role ||
      (l.role === "after" && l.value !== draft.fuelLevelAfter) ||
      (l.role === "before" && l.value !== draft.fuelLevelBefore),
  );
  return (
    <Sheet
      open
      size="lg"
      title="截图记账"
      subtitle={vehicle.nickname + " · 加油"}
      icon={<ScanLine size={21} />}
      dirty={photos.length > 0 || hasEdits}
      onClose={onClose}
      footer={
        <>
          <button className="button button-ghost" type="button" onClick={() => manual()}>
            手动填写
          </button>
          <button className="button button-primary" type="submit" form={formId} disabled={!ready || needsChoice}>
            {busy ? "识别中…" : needsChoice ? "请先核对应付" : duplicates.length && ready ? "仍然新增" : "确认保存"}
          </button>
        </>
      }
    >
      <form
        className="editor-form scan-form"
        id={formId}
        noValidate
        onSubmit={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <FuelScreenshots
          gallery={gallery}
          order={order}
          onRemove={(photo) => {
            if ((order && photo.scan?.orders.includes(order)) || photos.length === 1) {
              if (hasEdits && !window.confirm("移除截图会清空当前订单修改，确认移除？")) return;
              setSelected("");
              setEdits({});
              setFull(false);
              setTouched(false);
            }
            gallery.remove(photo);
          }}
        />
        {orders.length > 0 ? (
          <div className="field">
            <label className="field-label" htmlFor={formId + "-order"}>
              选择订单 · 共 {orders.length} 笔
            </label>
            <select id={formId + "-order"} value={order ? orderKey(order) : ""} onChange={(e) => switchOrder(e.target.value)}>
              {!order && (
                <option value="" disabled>
                  {dateFilter ? dateFilter + " 未匹配到订单" : "请选择订单"}
                </option>
              )}
              {orders.map((item) => {
                const known = item !== order && possibleDuplicates({ ...review.draft, ...item }, fuelRecords, vehicleId).length > 0;
                return (
                  <option key={orderKey(item)} value={orderKey(item)}>
                    {item.date || "日期待核对"} {item.time} · {item.volume || "?"} L ·{" "}
                    {item.paidAmount ? money(Number(item.paidAmount), true) : "实付待核对"}
                    {known ? " · 疑似已记录" : item !== order && item === preferred ? " · 推荐" : ""}
                  </option>
                );
              })}
            </select>
            {!order && !busy ? (
              <small className="field-hint">请补充该日期的截图，或在上方选择另一笔订单。</small>
            ) : (
              scans.some((scan) => scan.partial) && <small className="field-hint">截图中有不完整的订单，请核对选中这一笔。</small>
            )}
          </div>
        ) : (
          !ready && <TextField label="指定订单日期（选填）" type="date" value={dateFilter} onChange={setDateFilter} />
        )}
        <Toggle label="已加满" checked={draft.fullTank} onChange={setFilled} />
        {!busy && photos.some((p) => p.scan && !p.scan.orders.length && !p.scan.levels.length && !p.scan.odometers.length) && (
          <p className="inline-warning">有截图未识别到订单、里程或油位，请检查原图或更换截图。</p>
        )}
        {ready && (
          <>
            {duplicates.map((item) => (
              <div className="scan-duplicate" role="alert" key={item.id}>
                <span>
                  疑似已记录 · {item.station} {item.volume} L · {money(recordCost(item), true)}
                </span>
                <button className="link-button" type="button" onClick={() => manual(item.id)}>
                  编辑原记录
                </button>
                {Object.keys(missingReadings(item, draft)).length > 0 && (
                  <button
                    type="button"
                    className="link-button"
                    disabled={Boolean(errors.odometer || errors.fuelLevelBefore || errors.fuelLevelAfter)}
                    onClick={() => backfill(item)}
                  >
                    只补空缺
                  </button>
                )}
              </div>
            ))}
            <section className="scan-receipt" aria-label="订单核对">
              <div className="scan-pricing">
                <NumberField
                  label="实付金额"
                  value={draft.paidAmount}
                  prefix="¥"
                  error={error("paidAmount")}
                  placeholder="待核对"
                  onChange={(paidAmount) => edit({ paidAmount })}
                />
                <NumberField
                  label="加油量"
                  value={draft.volume}
                  suffix="L"
                  error={error("volume")}
                  placeholder="待核对"
                  onChange={(volume) => edit({ volume, originalAmount: undefined })}
                />
                <NumberField
                  label="挂牌单价"
                  value={draft.pricePerUnit}
                  prefix="¥"
                  error={error("pricePerUnit")}
                  placeholder="待核对"
                  onChange={(pricePerUnit) => edit({ pricePerUnit, originalAmount: undefined })}
                />
              </div>
              {mismatch && (
                <>
                  <span className="inline-warning">小票应付与升数 × 单价不一致，请选择应付金额。</span>
                  <ChipGroup
                    label="核对应付金额"
                    value={needsChoice ? "" : draft.originalAmount != null ? "receipt" : "calculated"}
                    options={[
                      { value: "receipt", label: "小票应付 " + money(receipt, true) },
                      { value: "calculated", label: "按单价计算 " + money(calculated, true) },
                    ]}
                    onChange={(choice) => edit({ originalAmount: choice === "receipt" ? receipt : undefined })}
                  />
                </>
              )}
              {!needsChoice && total > 0 && volume > 0 && (
                <p className="editor-calc">
                  应付 {money(total, true)}
                  {draft.paidAmount && (
                    <>
                      {" "}
                      · 实付单价 {money(paid / volume, true)}/L{" "}
                      <span className="positive"> · 优惠 {money(Number(fuelDiscount(draft)), true)}</span>
                    </>
                  )}
                  {!draft.paidAmount && (
                    <button type="button" className="link-button" onClick={() => edit({ paidAmount: total.toFixed(2) })}>
                      按应付记录
                    </button>
                  )}
                </p>
              )}
            </section>
            <div className="scan-details">
              <TextField label="加油站" placeholder="选填" value={draft.station} onChange={(station) => edit({ station })} />
              <TextField
                label="日期"
                type="date"
                error={error("date")}
                hint={!order?.date && !dateFilter && !edits.date ? "默认今天，请核对" : undefined}
                value={draft.date}
                onChange={(date) => edit({ date })}
              />
              <SelectField
                fieldClassName="scan-grade"
                label="油品"
                value={draft.fuelGrade}
                options={[
                  { value: "", label: "未指定（选填）" },
                  ...choices.map(value => ({ value, label: value + (fuelGrades.includes(value) ? " · 预设" : " · 历史") })),
                  { value: "其他", label: "＋ 新增油品" },
                ]}
                onChange={(fuelGrade) => edit({ fuelGrade, customFuelGrade: "" })}
              />
              {custom && <TextField
                fieldClassName="scan-grade"
                label="新油品名称"
                value={draft.customFuelGrade}
                error={error("customFuelGrade")}
                hint={reuse ? "将使用已有油品：" + reuse : "保存后可在这辆车的油品列表中选用"}
                onChange={(customFuelGrade) => edit({ fuelGrade: "其他", customFuelGrade })}
              />}
            </div>
            <div className="scan-pricing">
              <NumberField
                label="加油前油位"
                value={draft.fuelLevelBefore}
                placeholder="选填"
                suffix="%"
                max={100}
                error={error("fuelLevelBefore")}
                onChange={(fuelLevelBefore) => edit({ fuelLevelBefore })}
              />
              <NumberField
                label="加油后油位"
                value={draft.fuelLevelAfter}
                placeholder="选填"
                suffix="%"
                max={100}
                error={error("fuelLevelAfter")}
                onChange={(fuelLevelAfter) => {
                  setFull(false);
                  edit({ fuelLevelAfter });
                }}
              />
              <NumberField
                label="总里程"
                value={draft.odometer}
                placeholder="选填"
                suffix="km"
                error={error("odometer")}
                onChange={(odometer) => edit({ odometer })}
              />
            </div>
            {hasReadings && (
              <div className="scan-readings">
                {review.levels.map((level, i) => (
                  <div key={i}>
                    <span>
                      {[level.date, level.time].filter(Boolean).join(" ") || "油位截图"} · <strong>{level.value}%</strong>
                    </span>
                    {showChoices ? (
                      <>
                        <button type="button" className="link-button" onClick={() => edit({ fuelLevelBefore: level.value })}>
                          设为加油前
                        </button>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => {
                            setFull(false);
                            edit({ fuelLevelAfter: level.value });
                          }}
                        >
                          设为加油后
                        </button>
                      </>
                    ) : (
                      <small>{level.role === "after" ? "加油后" : "加油前"}</small>
                    )}
                  </div>
                ))}
                {review.levels.length >= 2 && (
                  <button
                    className="link-button"
                    type="button"
                    onClick={() => {
                      setFull(false);
                      edit({ fuelLevelAfter: draft.fuelLevelBefore, fuelLevelBefore: draft.fuelLevelAfter });
                    }}
                  >
                    <ArrowLeftRight size={14} /> 对调前后油位
                  </button>
                )}
                {!review.draft.odometer &&
                  review.odometers.map((value) => (
                    <button type="button" key={value} className="link-button" onClick={() => edit({ odometer: value })}>
                      使用截图里程 {km(Number(value))}
                    </button>
                  ))}
              </div>
            )}
            {warnings.map((warning) => (
              <p role="alert" className="inline-warning" key={warning}>
                {warning}
              </p>
            ))}
          </>
        )}
      </form>
    </Sheet>
  );
}
