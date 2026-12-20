/**
 * Enter moves through a document editor like a paper form: next box, Shift+Enter back, a new
 * line after a filled-in last line, and text areas, buttons and tick boxes keep their own keys.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { enterFields, handleEnterKey, isEnterToMove, nextField } from "@/components/transactions/enter-navigation";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

function page(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}
const enter = (extra: Record<string, unknown> = {}) => ({ key: "Enter", ...extra });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("which key presses move", () => {
  it("Enter in a box or dropdown moves; not in a text area, a tick box or a button", () => {
    const root = page(`
      <input id="a" /><select id="s"><option>x</option></select><textarea id="t"></textarea>
      <input id="c" type="checkbox" /><button id="b">Go</button><input id="off" data-enter="off" />`);
    const $ = (id: string) => root.querySelector(`#${id}`);
    expect(isEnterToMove(enter(), $("a"))).toBe(true);
    expect(isEnterToMove(enter(), $("s"))).toBe(true);
    expect(isEnterToMove(enter(), $("t"))).toBe(false);
    expect(isEnterToMove(enter(), $("c"))).toBe(false);
    expect(isEnterToMove(enter(), $("b"))).toBe(false);
    expect(isEnterToMove(enter(), $("off"))).toBe(false);
  });

  it("Ctrl/Alt/Cmd+Enter, other keys, typing a word on a phone, or a key already handled don't move", () => {
    const box = page(`<input id="a" />`).querySelector("#a");
    expect(isEnterToMove(enter({ ctrlKey: true }), box)).toBe(false);
    expect(isEnterToMove(enter({ metaKey: true }), box)).toBe(false);
    expect(isEnterToMove(enter({ altKey: true }), box)).toBe(false);
    expect(isEnterToMove(enter({ isComposing: true }), box)).toBe(false);
    expect(isEnterToMove(enter({ defaultPrevented: true }), box)).toBe(false);
    expect(isEnterToMove({ key: "Tab" }, box)).toBe(false);
    expect(isEnterToMove(enter({ shiftKey: true }), box)).toBe(true);
  });
});

describe("where Enter lands", () => {
  it("skips disabled, read-only, hidden and tick-box fields, in page order", () => {
    const root = page(`
      <input id="one" /><input id="dis" disabled /><input id="ro" readonly /><input type="checkbox" />
      <div hidden><input id="hid" /></div><div aria-hidden="true"><input id="ah" /></div>
      <input id="skip" tabindex="-1" /><select id="two"><option>x</option></select><textarea id="three"></textarea>`);
    expect(enterFields(root).map((e) => e.id)).toEqual(["one", "two", "three"]);
    const fields = enterFields(root);
    expect(nextField(fields, fields[0]!)?.id).toBe("two");
    expect(nextField(fields, fields[1]!, true)?.id).toBe("one");
    expect(nextField(fields, fields[2]!)).toBeNull();
  });

  it("moves to the next box and selects what is in it, so typing replaces a 0", () => {
    const root = page(`<input id="a" value="Room hire" /><input id="b" value="0" />`);
    const a = root.querySelector<HTMLInputElement>("#a")!;
    const b = root.querySelector<HTMLInputElement>("#b")!;
    a.focus();
    expect(handleEnterKey(enter(), a, root)).toBe(true);
    expect(document.activeElement).toBe(b);
    expect([b.selectionStart, b.selectionEnd]).toEqual([0, 1]);
    expect(handleEnterKey(enter({ shiftKey: true }), b, root)).toBe(true);
    expect(document.activeElement).toBe(a);
    // At the last box Enter does nothing (and the page's own Enter is left alone).
    expect(handleEnterKey(enter(), b, root)).toBe(false);
  });
});

describe("line tables", () => {
  function table(rows: { blank: boolean }[]) {
    const root = page(`
      <div data-enter-lines>
        <button data-enter-add type="button">Add line</button>
        <table><tbody>${rows
          .map(
            (r, i) =>
              `<tr data-enter-row ${r.blank ? "data-enter-blank" : ""}><td><input id="d${i}" /></td><td><input id="p${i}" /></td><td><input type="checkbox" /></td></tr>`,
          )
          .join("")}</tbody></table>
      </div>
      <textarea id="memo"></textarea>`);
    const add = root.querySelector<HTMLButtonElement>("[data-enter-add]")!;
    const onAdd = vi.fn(() => {
      const tr = document.createElement("tr");
      tr.setAttribute("data-enter-row", "");
      tr.setAttribute("data-enter-blank", "");
      tr.innerHTML = `<td><input id="dNew" /></td><td><input id="pNew" /></td>`;
      root.querySelector("tbody")!.appendChild(tr);
    });
    add.addEventListener("click", onAdd);
    return { root, onAdd };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("Enter on the last box of a filled-in last line adds a line and goes to it", () => {
    const { root, onAdd } = table([{ blank: false }]);
    const last = root.querySelector<HTMLInputElement>("#p0")!;
    last.focus();
    expect(handleEnterKey(enter(), last, root)).toBe(true);
    expect(onAdd).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(document.activeElement?.id).toBe("dNew");
  });

  it("an empty last line moves on past the table instead of adding another", () => {
    const { root, onAdd } = table([{ blank: false }, { blank: true }]);
    const last = root.querySelector<HTMLInputElement>("#p1")!;
    expect(handleEnterKey(enter(), last, root)).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe("memo");
  });

  it("a box that isn't the last on its line, or a line that isn't the last, just moves on", () => {
    const { root, onAdd } = table([{ blank: false }, { blank: false }]);
    handleEnterKey(enter(), root.querySelector("#d1"), root);
    expect(document.activeElement?.id).toBe("p1");
    handleEnterKey(enter(), root.querySelector("#p0"), root);
    expect(document.activeElement?.id).toBe("d1");
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe("in the sales invoice editor", () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  beforeEach(() => {
    resetTransactionsStore();
    resetAdminStore();
    vi.stubGlobal("fetch", fetchMock);
    upsertAdminRecord({
      id: "cus-enter",
      module: "customers",
      name: "Enter Key Hotel",
      code: "CUS-970",
      category: "Standard",
      primaryMetricLabel: "Balance",
      primaryMetricValue: "₦0.00 DR",
      contactOrNote: "",
      isActive: true,
      details: {},
    } as AdminRecord);
  });
  afterEach(() => vi.unstubAllGlobals());

  const press = (el: Element, init: Record<string, unknown> = {}) => fireEvent.keyDown(el, { key: "Enter", ...init });
  const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id;

  it("fills a line from the keyboard and Enter on the price starts the next line", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const description = screen.getByLabelText("Line 1 Description");
    description.focus();
    fireEvent.change(description, { target: { value: "Room hire" } });
    press(description);
    expect(focused()).toBe("Line 1 Quantity");
    press(document.activeElement!);
    expect(focused()).toBe("Line 1 Unit Price (NGN)");
    fireEvent.change(document.activeElement!, { target: { value: "25000" } });
    press(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    await waitFor(() => expect(focused()).toBe("Line 2 Description"));
    // Shift+Enter goes back to the line before.
    press(document.activeElement!, { shiftKey: true });
    expect(focused()).toBe("Line 1 Unit Price (NGN)");
    // A new empty line isn't followed by another one.
    const line2Price = screen.getByLabelText("Line 2 Unit Price (NGN)");
    line2Price.focus();
    press(line2Price);
    expect(screen.queryByLabelText("Line 3 Description")).toBeNull();
  });

  it("Enter in the customer search takes the match and moves on", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const customer = document.getElementById("tx-counterparty") as HTMLInputElement;
    customer.focus();
    fireEvent.change(customer, { target: { value: "enter key" } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    act(() => {
      press(customer);
    });
    expect(customer.value).toBe("Enter Key Hotel");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).not.toBe(customer);
  });
});
