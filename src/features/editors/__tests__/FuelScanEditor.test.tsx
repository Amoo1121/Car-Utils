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
function setup(records: FuelRecord[] = []) {
  const mutate = vi.fn<ReturnType<typeof useWorkspace>["mutate"]>(() => true);
  const close = vi.fn();
  vi.mocked(useWorkspace).mockReturnValue({
    vehicle: { id: "v", nickname: "示例车" },
    fuelRecords: records,
    mutate,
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
      const lines = (options.body as File).name === "order.png" ? receipt : ["油位 35%", "总里程 125.5km"];
      return Response.json({ boxes: lines.map((text, i) => ({ text, x: 0.1, y: 0.05 * i, width: 0.5, height: 0.02 })) });
    }),
  );
  render(<FuelScanEditor onClose={close} />);
  return { mutate, close, revoke };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("FuelScanEditor", () => {
  it("matches the requested date, handles pasted readings, and forgets removed images before saving", async () => {
    const { mutate, revoke, close } = setup();
    fireEvent.change(input("指定订单日期（选填）"), { target: { value: "2026-01-03" } });
    fireEvent.drop(screen.getByText(/选择、拖入/), { dataTransfer: { files: [file("order.png")] } });
    await screen.findByLabelText("实付金额");
    expect(input("实付金额").value).toBe("75");
    expect(input("加油站").value).toBe("乙加油站");
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: select.options[0].value } });
    expect(input("日期").value).toBe("2026-01-04");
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
