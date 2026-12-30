/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LineChart, MonthlySpendingChart } from "../charts";
import { periodParams, readPeriod } from "../PeriodFilter";

afterEach(cleanup);

it("keeps the selected month and opens only the portion covered by the original filter", () => {
  const onDetail = vi.fn();
  const data = [
    { month: "2026-01", fuel: 42.5, wash: 5, expense: 0, total: 47.5 },
    { month: "2026-02", fuel: 20, wash: 0, expense: 0, total: 20 },
  ];
  render(<MonthlySpendingChart data={data} isEv={false} range={{ start: "2026-01-21", end: "2026-02-17" }} onDetail={onDetail} />);
  const first = screen.getByRole("button", { name: /加油 ¥42.50，洗车 ¥5.00/ });
  fireEvent.click(first);
  fireEvent.mouseLeave(first);
  expect(first.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByText("查看明细"));
  expect(onDetail).toHaveBeenCalledWith({ start: "2026-01-21", end: "2026-01-31" });
  fireEvent.keyDown(first, { key: "ArrowRight" });
  fireEvent.click(screen.getByText("查看明细"));
  expect(onDetail).toHaveBeenLastCalledWith({ start: "2026-02-01", end: "2026-02-17" });
});

it("inspects adjacent equal readings by index and stops at the endpoints", () => {
  const points = [
    { label: "1/2", value: 10 }, { label: "1/2", value: 10 }, { label: "1/3", value: 11, detail: "示例站" },
  ];
  render(<LineChart label="油价" points={points} format={String} />);
  const plot = screen.getByRole("slider", { name: "油价" });
  expect(plot.getAttribute("aria-valuetext")).toContain("示例站");
  for (const [key, index] of [["Home", "1"], ["ArrowLeft", "1"], ["ArrowRight", "2"], ["End", "3"]] as const) {
    fireEvent.keyDown(plot, { key });
    expect(plot.getAttribute("aria-valuenow")).toBe(index);
  }
});

it("round-trips supported periods in navigation and ignores bogus URL dates", () => {
  const custom = { start: "2026-03-26", end: "2026-04-02" };
  for (const period of ["30d", "ytd", custom] as const) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(periodParams(period, "all"))) if (value) params.set(key, value);
    expect(readPeriod(params, "all")).toEqual(period);
  }
  expect(readPeriod(new URLSearchParams("period=toString"), "12m")).toBe("12m");
  expect(readPeriod(new URLSearchParams("start=2026-02-30&end=2026-03-01"), "all")).toBe("all");
});
