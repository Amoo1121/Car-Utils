/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspace } from "../../../app/workspace";
import { normalizeStore, type FuelRecord } from "../../../shared/carData";
import { FuelScanEditor } from "../FuelScanEditor";

vi.mock("../../../app/workspace", () => ({ useWorkspace: vi.fn() }));

const receipt = [
  "甲加油站",
  "95# 实付:145",
  "单价:8 数量:20L",
  "2026-01-04 14:10",
  "乙加油站",
  "92# 实付:75",
  "单价:8 数量:10L 应付:79.92",
  "2026-01-03 16:15",
];
function file(name: string) {
  return new File(["image"], name, { type: "image/png" });
}
function input(label: string) {
  return screen.getByLabelText(label) as HTMLInputElement;
}
function setup(records: FuelRecord[] = [], linesForReceipt = receipt) {
  const mutate = vi.fn<ReturnType<typeof useWorkspace>["mutate"]>(() => true);
  const close = vi.fn();
  const openEditor = vi.fn();
  vi.mocked(useWorkspace).mockReturnValue({
    vehicle: { id: "v", nickname: "示例车" },
    fuelRecords: records,
    allFuelRecords: records,
    mutate,
    openEditor,
  } as unknown as ReturnType<typeof useWorkspace>);
  let serial = 0;
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:photo-" + ++serial;
      static revokeObjectURL = revoke;
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, options: RequestInit) => {
      const name = (options.body as File).name;
      const lines = name === "order.png" ? linesForReceipt :
        name === "after.png" ? ["油位 78%"] : ["油位 35%", "总里程 125.5km"];
      return Response.json({ boxes: lines.map((text, i) => ({ text, x: 0.1, y: 0.05 * i, width: 0.5, height: 0.02 })) });
    }),
  );
  render(<FuelScanEditor onClose={close} />);
  return { mutate, close, revoke, openEditor };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("FuelScanEditor", () => {
  it("normalizes old receipts and backups to a single preset without changing plain 98#", async () => {
    const records = normalizeStore({ fuelRecords: ["爱跑98", "98#"].map((fuelGrade, i) => ({
      id: String(i), vehicleId: "v", userId: "u", date: "2025-12-10", fuelGrade, volume: 10, pricePerUnit: 8,
    })) }).fuelRecords;
    const preset = "爱跑98号车用汽油（VIB）";
    expect(records.map(r => r.fuelGrade)).toEqual([preset, "98#"]);
    setup(records, receipt.map(line => line.replace("95#", "爱跑98号车用汽油（ⅥB）")));
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png")] } });
    const grades = await screen.findByLabelText("油品") as HTMLSelectElement;
    expect(grades.value).toBe(preset);
    expect(grades.selectedOptions[0].textContent).toContain("预设");
    expect([...grades.options].filter(o => o.value.startsWith("爱跑98"))).toHaveLength(1);
    expect(screen.queryByLabelText("新油品名称")).toBeNull();
  });

  it("prefills unmatched brands for confirmation and reuses a previously saved custom grade", async () => {
    const lines = receipt.map(line => line.replace("95#", "示例98号车用汽油"));
    const { mutate } = setup([], lines);
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png")] } });
    const custom = await screen.findByLabelText("新油品名称") as HTMLInputElement;
    expect(custom.value).toBe("示例98号车用汽油");
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("确认保存"));
    const store = normalizeStore({ users: [{ id: "u", name: "User", email: "user@example.com" }] });
    const saved = mutate.mock.calls[0][0](store, store.users[0])!;
    cleanup();
    setup(saved.fuelRecords, lines);
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png")] } });
    const grades = await screen.findByLabelText("油品") as HTMLSelectElement;
    expect(grades.value).toBe("示例98号车用汽油");
    expect(grades.selectedOptions[0].textContent).toContain("历史");
    fireEvent.change(grades, { target: { value: "其他" } });
    fireEvent.change(input("新油品名称"), { target: { value: "爱跑98" } });
    expect(screen.getByText(/将使用已有油品：爱跑98号车用汽油/)).toBeTruthy();
  });

  it("matches the requested date, handles pasted readings, and forgets removed images before saving", async () => {
    const { mutate, revoke, close } = setup();
    fireEvent.change(input("指定订单日期（选填）"), { target: { value: "2026-01-03" } });
    fireEvent.drop(screen.getByText(/选择、拖入/), { dataTransfer: { files: [file("order.png")] } });
    await screen.findByLabelText("实付金额");
    expect(input("实付金额").value).toBe("75");
    expect(input("加油站").value).toBe("乙加油站");
    expect(input("油品").value).toBe("92#");
    const select = screen.getByRole("combobox", { name: /选择订单/ }) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: select.options[0].value } });
    expect(input("日期").value).toBe("2026-01-04");
    expect(input("油品").value).toBe("95#");
    fireEvent.paste(document, { clipboardData: { files: [file("reading.png")] } });
    await waitFor(() => expect(input("总里程").value).toBe("125.5"));
    expect(input("加油前油位").value).toBe("");
    const toggle = screen.getByRole("switch") as HTMLInputElement;
    fireEvent.click(toggle);
    expect(input("加油前油位").value).toBe("35");
    expect(input("加油后油位").value).toBe("100");
    fireEvent.change(input("加油后油位"), { target: { value: "85" } });
    expect(toggle.checked).toBe(false);
    fireEvent.click(screen.getByTitle("移除截图 2"));
    expect(input("总里程").value).toBe("");
    expect(input("加油前油位").value).toBe("");
    expect(input("加油后油位").value).toBe("85");
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("确认保存"));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledOnce();
  });
  it("matches one undated before photo to the specified earlier date when marked full", async () => {
    const { mutate } = setup();
    fireEvent.change(input("指定订单日期（选填）"), { target: { value: "2026-01-03" } });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(input("选择加油截图"), { target: { files: [file("reading.png"), file("order.png")] } });
    await screen.findByLabelText("实付金额");
    expect(input("加油站").value).toBe("乙加油站");
    expect(input("加油前油位").value).toBe("35");
    expect(input("加油后油位").value).toBe("100");
    expect(input("总里程").value).toBe("125.5");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("reuses only the list after success and never carries readings into another order", async () => {
    const { mutate, close, revoke } = setup();
    fireEvent.change(input("选择加油截图"), {
      target: { files: [file("after.png"), file("order.png"), file("reading.png")] },
    });
    const offer = await screen.findByRole("button", { name: /填入截图读数.*35%.*78%/ });
    fireEvent.click(offer);
    fireEvent.click(screen.getByRole("switch"));
    expect(input("加油后油位").value).toBe("100");
    fireEvent.click(screen.getByRole("switch"));
    expect(input("加油后油位").value).toBe("78");
    mutate.mockReturnValueOnce(false);
    fireEvent.click(screen.getByText("保存并继续"));
    expect(input("加油前油位").value).toBe("35");
    expect(input("总里程").value).toBe("125.5");
    expect(revoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("保存并继续"));
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("实付金额")).toBeNull();
    expect((screen.getByText("确认保存") as HTMLButtonElement).disabled).toBe(true);
    const select = screen.getByRole("combobox", { name: /选择订单/ }) as HTMLSelectElement;
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: select.options[2].value } });
    expect(input("日期").value).toBe("2026-01-03");
    for (const label of ["加油前油位", "加油后油位", "总里程"]) expect(input(label).value).toBe("");
    expect(input("已加满").checked).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("retains a corrected final gauge and forgets only the reading from the removed photo", async () => {
    setup();
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png"), file("reading.png")] } });
    await screen.findByLabelText("总里程");
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(input("加油后油位"), { target: { value: "90" } });
    expect(input("加油前油位").value).toBe("35");
    expect(input("已加满").checked).toBe(false);
    fireEvent.click(screen.getByTitle("移除截图 2"));
    expect(input("加油前油位").value).toBe("");
    expect(input("加油后油位").value).toBe("90");
  });

  it("moves verified receipt fields, not image data, into the full editor only with consent", async () => {
    const { openEditor, mutate, close } = setup();
    fireEvent.change(input("指定订单日期（选填）"), { target: { value: "2026-01-03" } });
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png"), file("reading.png")] } });
    await screen.findByLabelText("实付金额");
    const transfer = screen.getByText("转到完整表单");
    expect((transfer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /小票应付/ }));
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(input("加油站"), { target: { value: "确认后的站名" } });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(transfer);
    expect(openEditor).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(transfer);
    expect(mutate).not.toHaveBeenCalled();
    expect(openEditor).toHaveBeenCalledWith({ kind: "fuel", scannedDraft: {
      date: "2026-01-03", station: "确认后的站名", fuelGrade: "92#", customFuelGrade: "", volume: "10",
      paidAmount: "75", pricePerUnit: "8", originalAmount: 79.92, fuelLevelBefore: "35",
      fuelLevelAfter: "100", fullTank: true, odometer: "125.5",
    } });
  });
  it.each([
    [/小票应付/, 79.92, 4.92],
    [/按单价计算/, 80, 5],
  ] as const)("confirms a conflicting total: %s", async (label, totalCost, discountAmount) => {
    const { mutate } = setup();
    fireEvent.change(input("指定订单日期（选填）"), { target: { value: "2026-01-03" } });
    fireEvent.change(input("选择加油截图"), { target: { files: [file("order.png")] } });
    const pending = await screen.findByText("请先核对应付");
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: label }));
    fireEvent.click(screen.getByText("确认保存"));
    const store = normalizeStore({ users: [{ id: "u", name: "User", email: "user@example.com" }] });
    const next = mutate.mock.calls[0][0](store, store.users[0]);
    expect(next?.fuelRecords[0]).toMatchObject({ paidAmount: 75, totalCost, discountAmount });
  });
  it("offers confirmation before filling only missing fields on an existing order", async () => {
    const record: FuelRecord = {
      id: "f",
      userId: "u",
      vehicleId: "v",
      date: "2026-01-04",
      volume: 20,
      pricePerUnit: 8,
      paidAmount: 141,
      totalCost: 160,
      station: "甲加油站",
      note: "已核对",
      fullTank: false,
      fuelLevelBefore: 22,
    };
    const store = normalizeStore({ users: [{ id: "u", name: "User", email: "user@example.com" }], fuelRecords: [record] });
    const { mutate } = setup(store.fuelRecords);
    fireEvent.change(input("选择加油截图"), { target: { files: [file("reading.png"), file("order.png")] } });
    const fill = await screen.findByText("只补空缺");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(fill);
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(fill);
    expect(confirm).toHaveBeenCalledTimes(2);
    const next = mutate.mock.calls[0][0](store, store.users[0]);
    expect(next?.fuelRecords).toHaveLength(1);
    expect(next?.fuelRecords[0]).toMatchObject({ ...record, odometer: 125.5 });
  });
});
