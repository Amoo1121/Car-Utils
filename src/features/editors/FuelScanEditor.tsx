import { ScanLine } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../../app/workspace";
import {
  applyReadings, collectOrders, missingReadings, orderKey, possibleDuplicates, scanDraft, type ReadingPicks,
} from "../../domain/fuel/fuelScreenshot";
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
import { FuelScanReadings } from "../fuel/FuelScanReadings";
import { FuelStationField } from "../fuel/FuelStationField";
import { ChipGroup, NumberField, SelectField, TextField, Toggle } from "../../ui/fields";
import { km, money } from "../../ui/format";
import { Sheet } from "../../ui/Sheet";

export function FuelScanEditor({ onClose }: { onClose: () => void }) {
  const { vehicle, fuelRecords, allFuelRecords, openEditor, mutate } = useWorkspace();
  const gallery = useFuelScreenshots();
  const { photos, busy } = gallery;
  const scans = useMemo(() => photos.flatMap((p) => (p.scan ? [p.scan] : [])), [photos]);
  const orders = useMemo(() => collectOrders(scans), [scans]);
  // null = recommend an order, "" = wait for an explicit selection after saving.
  const [selected, setSelected] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState("");
  const [full, setFull] = useState(false);
  const [edits, setEdits] = useState<Partial<FuelRecordDraft>>({});
  const [picks, setPicks] = useState<ReadingPicks>({});
  const [touched, setTouched] = useState(false);
  const orderSelect = useRef<HTMLSelectElement>(null);
  const formId = useId();
  const preferred = dateFilter ? orders.find((item) => item.date === dateFilter) : orders[0];
  const order = selected === null ? preferred : orders.find((item) => orderKey(item) === selected);
  const targetDate = edits.date ?? dateFilter;
  const review = scanDraft(scans, order, preferred, full, targetDate);
  const draft = applyReadings(review, picks, edits, full);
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
  const hasEdits = Object.keys(edits).length > 0 || Object.keys(picks).length > 0;
  const useful = Boolean(orders.length || review.odometers.length || review.levels.length);
  const ready = !busy && useful && (!orders.length || Boolean(order));
  if (!vehicle) return null;
  const vehicleId = vehicle.id;

  function releaseFull() {
    // A single untimed photo was assigned to "before" by the full-tank switch.
    // Correcting the final level must not silently drop that original reading.
    if (full && review.levels.length === 1 && review.draft.fuelLevelBefore && !picks.fuelLevelBefore) {
      setPicks((current) => ({ ...current, fuelLevelBefore: review.levels[0].source }));
    }
    setFull(false);
  }

  function edit(values: Partial<FuelRecordDraft>) {
    if (order) setSelected(orderKey(order));
    if ("fuelLevelAfter" in values) releaseFull();
    if ("date" in values && values.date !== draft.date) setPicks({});
    setEdits((current) => ({ ...current, ...values }));
  }

  function pickReadings(next: ReadingPicks) {
    if (order) setSelected(orderKey(order));
    if (next.fuelLevelAfter) releaseFull();
    setPicks((current) => ({ ...current, ...next }));
    setEdits((current) => {
      const remaining = { ...current };
      if (next.fuelLevelBefore) delete remaining.fuelLevelBefore;
      if (next.fuelLevelAfter) delete remaining.fuelLevelAfter;
      if (next.odometer) delete remaining.odometer;
      return remaining;
    });
  }

  function resetOrder(key: string | null) {
    setSelected(key);
    setDateFilter("");
    setEdits({});
    setPicks({});
    setTouched(false);
    setFull(false);
  }

  function switchOrder(key: string) {
    if (order && orderKey(order) === key) {
      setSelected(key);
      return true;
    }
    if ((hasEdits || (order && full)) && !window.confirm("切换订单会重置本次手动修改，确定切换？")) return false;
    resetOrder(key);
    if (!order && full) setFull(true);
    return true;
  }

  function setFilled(checked: boolean) {
    if (checked) {
      setFull(true);
      return;
    }
    const original = scanDraft(scans, order, preferred, false, targetDate);
    if (applyReadings(original, picks, edits, false).fullTank) edit({ fuelLevelAfter: "" });
    else releaseFull();
  }

  function manual(recordId?: string) {
    if (!recordId && ready) {
      if (needsChoice || !window.confirm("把当前填写的内容带入完整表单？原图和未选中的订单将被释放。")) return;
      openEditor({ kind: "fuel", scannedDraft: reuse ? { ...draft, fuelGrade: reuse } : draft });
      return;
    }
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

  const canContinue = orders.length > 1 && photos.some(({ scan }) =>
    scan && !scan.levels.length && !scan.odometers.length &&
    scan.orders.some((item) => !order || orderKey(item) !== orderKey(order)),
  );

  function save(keepOrders: boolean) {
    if (!ready || needsChoice) return;
    setTouched(true);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() =>
        document.getElementById(formId)?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus(),
      );
      return;
    }
    const checks = [...warnings];
    if (review.levels.length && !draft.fuelLevelBefore && !draft.fuelLevelAfter)
      checks.push("截图里的油位尚未填入。");
    if (review.odometers.length && !draft.odometer) checks.push("截图里的总里程尚未填入。");
    if (checks.length && !window.confirm(checks.join("\n") + "\n仍按当前数据保存吗？")) return;
    if (duplicates.length && !window.confirm("已存在相似的加油记录，确定再新增一笔吗？")) return;
    const input = buildFuelRecord(vehicleId, reuse ? { ...draft, fuelGrade: reuse } : draft);
    if (!mutate((store, user) => addFuelRecordToStore(store, user, input), "已记录加油 " + money(paid, true))) return;
    if (!keepOrders) return onClose();
    // Reuse only pure order lists. Never carry another trip's readings into a new draft.
    photos.forEach((photo) => {
      const scan = photo.scan;
      if (!scan?.orders.length || scan.levels.length || scan.odometers.length) gallery.remove(photo);
    });
    resetOrder("");
    requestAnimationFrame(() => {
      orderSelect.current?.focus({ preventScroll: true });
      orderSelect.current?.closest(".sheet-body")?.scrollTo?.({ top: 0 });
    });
  }

  const error = (key: keyof FuelRecordDraft) => (touched ? errors[key] : undefined);
  function swapReadings() {
    const source = (key: "fuelLevelBefore" | "fuelLevelAfter") =>
      key in edits ? undefined : review.levels.find((level) => level.value === draft[key])?.source;
    const before = source("fuelLevelAfter");
    const after = source("fuelLevelBefore");
    const changes = { ...edits };
    if (before) delete changes.fuelLevelBefore;
    else changes.fuelLevelBefore = draft.fuelLevelAfter;
    if (after) delete changes.fuelLevelAfter;
    else changes.fuelLevelAfter = draft.fuelLevelBefore;
    if (order) setSelected(orderKey(order));
    setPicks({ ...picks, fuelLevelBefore: before, fuelLevelAfter: after });
    setEdits(changes);
    setFull(false);
  }

  return (
    <Sheet
      open
      size="lg"
      title="截图记账"
      subtitle={[vehicle.nickname, ready && draft.date ? draft.date : "加油", ready && draft.paidAmount && money(paid, true)].filter(Boolean).join(" · ")}
      icon={<ScanLine size={21} />}
      dirty={hasEdits || full || (photos.length > 0 && (selected !== "" || busy || review.levels.length > 0 || review.odometers.length > 0))}
      onClose={onClose}
      footer={
        <>
          {ready && canContinue && !duplicates.length ? (
            <button className="button button-ghost" type="button" disabled={needsChoice} onClick={() => save(true)}>
              保存并继续
            </button>
          ) : (
            <button className="button button-ghost" type="button" disabled={ready && needsChoice} onClick={() => manual()}>
              {ready ? "完整表单" : "手动填写"}
            </button>
          )}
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
        onSubmit={(event) => { event.preventDefault(); save(false); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <FuelScreenshots
          gallery={gallery}
          order={order}
          onSelect={switchOrder}
          onRemove={(photo) => {
            if ((order && photo.scan?.orders.includes(order)) || photos.length === 1 || (!order && photo.scan?.orders.length)) {
              if (hasEdits && !window.confirm("移除截图会清空当前订单修改，确认移除？")) return;
              resetOrder(null);
            } else if (photo.scan) {
              const removed = [...photo.scan.levels, ...photo.scan.odometers];
              setPicks((current) => Object.fromEntries(Object.entries(current).filter(([, reading]) => !removed.includes(reading))));
            }
            gallery.remove(photo);
          }}
        />
        {orders.length > 0 ? (
          <div className="field">
            <div className="scan-order-label">
              <label className="field-label" htmlFor={formId + "-order"}>
                选择订单 · 共 {orders.length} 笔
              </label>
              {orders.length > 1 && selected === null && order && !dateFilter && (
                <small>{scans.some((scan) => scan.vehicleDate === order.date) ? "匹配车机日期" : "请核对日期"}</small>
              )}
            </div>
            <select ref={orderSelect} id={formId + "-order"} value={order ? orderKey(order) : ""} onChange={(e) => switchOrder(e.target.value)}>
              {!order && (
                <option value="" disabled>
                  {dateFilter ? dateFilter + " 未匹配到订单" : "请选择下一笔订单"}
                </option>
              )}
              {orders.map((item) => {
                const known = item !== order && possibleDuplicates({ ...review.draft, ...item }, fuelRecords, vehicleId).length > 0;
                return (
                  <option key={orderKey(item)} value={orderKey(item)}>
                    {item.date || "日期待核对"} {item.time.slice(0, 5)} · {item.volume || "?"} L ·{" "}
                    {item.paidAmount ? money(Number(item.paidAmount), true) : "实付待核对"}
                    {known ? " · 疑似已记录" : item !== order && item === preferred ? " · 推荐" : ""}
                  </option>
                );
              })}
            </select>
            {!order && !busy ? (
              <small className="field-hint">{dateFilter ? "请补充该日期的截图，或选择另一笔订单。" : "已保留订单列表。请为下一笔添加对应的车辆截图。"}</small>
            ) : (
              order && (!order.volume || !order.paidAmount || !order.pricePerUnit) &&
                <small className="field-hint">选中的订单信息不完整，请补全下方金额和数量。</small>
            )}
          </div>
        ) : (
          !ready && <TextField label="指定订单日期（选填）" type="date" value={dateFilter} onChange={setDateFilter} />
        )}
        {!ready && <Toggle label="已加满" checked={draft.fullTank} onChange={setFilled} />}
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
            <FuelScanReadings
              key={order ? orderKey(order) : "no-order"}
              review={review}
              draft={draft}
              error={error}
              onEdit={edit}
              onPick={pickReadings}
              onFill={setFilled}
              onSwap={swapReadings}
            />
            <div className="scan-details">
              <FuelStationField
                fuelRecords={allFuelRecords}
                vehicleId={vehicleId}
                value={draft.station}
                onChange={(station) => edit({ station })}
              />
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
            {warnings.map((warning) => (
              <p role="alert" className="inline-warning" key={warning}>
                {warning}
              </p>
            ))}
            {canContinue && !duplicates.length && (
              <button type="button" className="link-button scan-manual" disabled={needsChoice} onClick={() => manual()}>
                转到完整表单
              </button>
            )}
          </>
        )}
      </form>
    </Sheet>
  );
}
