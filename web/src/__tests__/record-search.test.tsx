import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";

import { RecordSearchField } from "@/components/admin/RecordSearchField";
import {
  exactPickerOption,
  matchPickerOptions,
  pickerText,
  type PickerOption,
} from "@/components/admin/record-search";

const ACCOUNTS: PickerOption[] = [
  { value: "1010 Zenith Bank", code: "1010", name: "Zenith Bank", detail: "Asset" },
  { value: "1210 Accounts Receivable", code: "1210", name: "Accounts Receivable", detail: "Asset" },
  { value: "6110 Diesel, Power & Utilities", code: "6110", name: "Diesel, Power & Utilities", detail: "Expense" },
];

describe("record search rules", () => {
  it("matches every typed word in the code or name, best first", () => {
    expect(matchPickerOptions(ACCOUNTS, "bank").map((o) => o.code)).toEqual(["1010"]);
    expect(matchPickerOptions(ACCOUNTS, "power diesel").map((o) => o.code)).toEqual(["6110"]);
    expect(matchPickerOptions(ACCOUNTS, "12").map((o) => o.code)).toEqual(["1210"]);
    expect(matchPickerOptions(ACCOUNTS, "")).toHaveLength(3);
  });

  it("finds the option a typed text names exactly, and the box text for a saved value", () => {
    expect(exactPickerOption(ACCOUNTS, "accounts receivable")?.code).toBe("1210");
    expect(exactPickerOption(ACCOUNTS, "1010 — Zenith Bank")?.code).toBe("1010");
    expect(exactPickerOption(ACCOUNTS, "Zenith")).toBeUndefined();
    expect(pickerText(ACCOUNTS, "1210 Accounts Receivable")).toBe("1210 Accounts Receivable");
    expect(pickerText([{ value: "cus-1", code: "CUS-1", name: "Eko Ltd", text: "Eko Ltd" }], "cus-1")).toBe("Eko Ltd");
    // An old value that isn't an option any more is still shown as saved.
    expect(pickerText(ACCOUNTS, "9999 Gone")).toBe("9999 Gone");
  });
});

function Harness({ freeText = false, onSubmit = vi.fn() }: { freeText?: boolean; onSubmit?: () => void }) {
  const [value, setValue] = React.useState("1010 Zenith Bank");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label htmlFor="acct">Bank Account</label>
      <RecordSearchField
        id="acct"
        value={value}
        options={ACCOUNTS}
        onChange={setValue}
        listLabel="Accounts"
        emptyLabel="No account"
        freeText={freeText}
      />
      <output data-testid="saved">{value}</output>
    </form>
  );
}

describe("RecordSearchField", () => {
  it("searches as you type, and Enter picks without submitting the form", () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const box = screen.getByRole("combobox", { name: "Bank Account" });
    fireEvent.change(box, { target: { value: "receiv" } });
    const list = screen.getByRole("listbox", { name: "Accounts" });
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId("saved").textContent).toBe("1210 Accounts Receivable");
    expect((box as HTMLInputElement).value).toBe("1210 Accounts Receivable");
  });

  it("puts the saved account back when the typed text isn't one, and clears on an empty box", () => {
    render(<Harness />);
    const box = screen.getByRole("combobox", { name: "Bank Account" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "nothing like this" } });
    fireEvent.blur(box);
    expect(screen.getByTestId("saved").textContent).toBe("1010 Zenith Bank");
    expect(box.value).toBe("1010 Zenith Bank");

    fireEvent.change(box, { target: { value: "" } });
    fireEvent.blur(box);
    expect(screen.getByTestId("saved").textContent).toBe("");
  });

  it("lists everything with the arrow key, the clear option first and a tick on the saved one", async () => {
    const { container } = render(<Harness />);
    const box = screen.getByRole("combobox", { name: "Bank Account" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const options = within(screen.getByRole("listbox", { name: "Accounts" })).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "No account",
      "1010 Zenith BankAsset",
      "1210 Accounts ReceivableAsset",
      "6110 Diesel, Power & UtilitiesExpense",
    ]);
    // The saved account starts highlighted.
    expect(box.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });

  it("a tap on the box closes the full list, as the chevron does", () => {
    render(<Harness />);
    const box = screen.getByRole("combobox", { name: "Bank Account" });
    const chevron = screen.getByRole("button", { name: "Show all accounts" });
    fireEvent.click(chevron);
    expect(screen.getByRole("listbox", { name: "Accounts" })).toBeTruthy();
    fireEvent.click(box);
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(chevron);
    fireEvent.click(chevron);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps typed text as the value in free-text mode", () => {
    render(<Harness freeText />);
    const box = screen.getByRole("combobox", { name: "Bank Account" });
    fireEvent.change(box, { target: { value: "A vendor not in Admin" } });
    fireEvent.blur(box);
    expect(screen.getByTestId("saved").textContent).toBe("A vendor not in Admin");
  });
});
