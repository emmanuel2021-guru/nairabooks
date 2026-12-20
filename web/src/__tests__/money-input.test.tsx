import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { groupMoneyText, MoneyInput } from "@/components/transactions/MoneyInput";

describe("MoneyInput", () => {
  it("groups thousands and keeps typed decimals", () => {
    expect(groupMoneyText("50000")).toBe("50,000");
    expect(groupMoneyText("1234567.5")).toBe("1,234,567.5");
    expect(groupMoneyText("0.25")).toBe("0.25");
    expect(groupMoneyText("007")).toBe("7");
  });

  it("shows separators while typing and reports the plain number", () => {
    const onValueChange = vi.fn();
    render(<MoneyInput aria-label="Amount" value={0} onValueChange={onValueChange} />);
    const box = screen.getByLabelText("Amount") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "50000" } });
    expect(box.value).toBe("50,000");
    expect(onValueChange).toHaveBeenLastCalledWith(50000);
    fireEvent.change(box, { target: { value: "50,000x.5" } });
    expect(box.value).toBe("50,000.5");
    expect(onValueChange).toHaveBeenLastCalledWith(50000.5);
  });

  it("follows a value set from outside", () => {
    const { rerender } = render(<MoneyInput aria-label="Amount" value={1000} onValueChange={() => {}} />);
    rerender(<MoneyInput aria-label="Amount" value={2500000} onValueChange={() => {}} />);
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("2,500,000");
  });
});
