/** Test helper for RecordSearchField: what the box shows and every option its full list offers. */
import { fireEvent, screen } from "@testing-library/react";

export function pickerOptions(label: RegExp | string): { value: string; texts: string[] } {
  const box = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.keyDown(box, { key: "ArrowDown" });
  const list = document.getElementById(box.getAttribute("aria-controls") ?? "");
  const texts = Array.from(list?.querySelectorAll('[role="option"]') ?? []).map((o) => o.textContent ?? "");
  fireEvent.keyDown(box, { key: "Escape" });
  return { value: box.value, texts };
}
