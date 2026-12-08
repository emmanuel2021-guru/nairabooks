import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { resetAdminStore } from "@/components/admin/admin-store";

describe("New customer: Bill-To Contact follows the customer name", () => {
  it("fills from the name, keeps a manual contact, and follows again once cleared", () => {
    resetAdminStore();
    render(<AdminRecordEditorWorkspace mode="create" moduleId="customers" />);
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));

    const name = () => screen.getByLabelText(/Customer Name/i) as HTMLInputElement;
    const contact = () => screen.getByPlaceholderText("e.g. Tunde Bakare") as HTMLInputElement;

    fireEvent.change(name(), { target: { value: "Chika Foods" } });
    expect(contact().value).toBe("Chika Foods");

    fireEvent.change(contact(), { target: { value: "Ada Obi" } });
    fireEvent.change(name(), { target: { value: "Chika Foods & Sons" } });
    expect(contact().value).toBe("Ada Obi");

    fireEvent.change(contact(), { target: { value: "" } });
    fireEvent.change(name(), { target: { value: "Chika Foods Ltd" } });
    expect(contact().value).toBe("Chika Foods Ltd");
  });
});
