import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { employeePay, isValidRsaPin, validateEmployeeDetails } from "@/components/admin/employee-rules";

const validDetails = {
  department: "Finance & Accounting",
  hireDate: "2026-01-05",
  basicSalary: "400000",
  housingAllowance: "200000",
  transportAllowance: "100000",
  otherAllowances: "50000",
};

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("employee pay and statutory rules", () => {
  it("bases pension on basic + housing + transport and NHF on basic", () => {
    const pay = employeePay(validDetails);
    expect(pay.pensionable).toBe(700000);
    expect(pay.gross).toBe(750000);
    expect(pay.employeePension).toBe(56000);
    expect(pay.employerPension).toBe(70000);
    expect(pay.nhf).toBe(10000);
  });

  it("requires basic salary, hire date and department, and rejects bad amounts and IDs", () => {
    expect(validateEmployeeDetails(validDetails)).toEqual([]);
    const errors = validateEmployeeDetails({
      basicSalary: "-5000",
      housingAllowance: "abc",
      taxId: "12AB",
      rsaPin: "PEN123",
      salaryAccountNumber: "12345",
    });
    expect(errors.join(" ")).toMatch(/Basic salary must be/);
    expect(errors.join(" ")).toMatch(/Housing allowance must be/);
    expect(errors.join(" ")).toMatch(/Enter the monthly basic salary/);
    expect(errors.join(" ")).toMatch(/hire date/);
    expect(errors.join(" ")).toMatch(/department/);
    expect(errors.join(" ")).toMatch(/not a valid Tax ID/);
    expect(errors.join(" ")).toMatch(/RSA PIN/);
    expect(errors.join(" ")).toMatch(/exactly 10 digits/);
    expect(isValidRsaPin("PEN100482910422")).toBe(true);
  });
});

describe("new employee form", () => {
  it("saves department and gross pay from the fields the user fills in", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="employees" />);

    // No hidden defaults: department starts unpicked, hire date and pay start empty.
    expect((screen.getByLabelText(/^Department \/ Team$/) as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText(/^Hire Date$/) as HTMLInputElement).value).toBe("");

    fireEvent.change(screen.getByLabelText(/Employee Name/), { target: { value: "Tola Adeyemi" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Employee/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/basic salary/);
    expect(loadAdminRecords().some((r) => r.name === "Tola Adeyemi")).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Department \/ Team$/), { target: { value: "Finance & Accounting" } });
    fireEvent.change(screen.getByLabelText(/^Hire Date$/), { target: { value: "2026-01-05" } });
    fireEvent.change(screen.getByLabelText(/^Basic Salary/), { target: { value: "400000" } });
    fireEvent.change(screen.getByLabelText(/^Housing Allowance/), { target: { value: "200000" } });
    fireEvent.change(screen.getByLabelText(/^Transport Allowance/), { target: { value: "100000" } });
    fireEvent.change(screen.getByLabelText(/^Other Allowances/), { target: { value: "50000" } });

    // The header shows the derived values, not separate inputs.
    expect(screen.getByLabelText(/^Department$/).textContent).toBe("Finance & Accounting");
    expect(screen.getByLabelText(/^Monthly Gross$/).textContent).toBe("₦750,000.00");

    fireEvent.click(screen.getByRole("button", { name: /Create Employee/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Tola Adeyemi");
    expect(saved?.category).toBe("Finance & Accounting");
    expect(saved?.primaryMetricValue).toBe("₦750,000.00");
    expect(saved?.details?.monthlyGross).toBe("750000");
  });

  it("blocks a second employee with the same name", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="employees" />);
    fireEvent.change(screen.getByLabelText(/Employee Name/), { target: { value: "Chinedu Okafor" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Employee/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/"Chinedu Okafor" already exists/);
  });

  it("offers only active employees flagged as sales reps on the customer form", () => {
    const emp = (id: string, code: string, name: string, rep: boolean, active = true): AdminRecord => ({
      id,
      module: "employees",
      name,
      code,
      category: "Sales & Retail",
      primaryMetricLabel: "Monthly Gross",
      primaryMetricValue: "₦0.00",
      contactOrNote: "",
      isActive: active,
      details: { isSalesRep: String(rep) },
    });
    upsertAdminRecord(emp("e-rep", "EMP-501", "Rep Person", true));
    upsertAdminRecord(emp("e-clerk", "EMP-502", "Clerk Person", false));
    upsertAdminRecord(emp("e-gone", "EMP-503", "Former Rep", true, false));

    render(<AdminRecordEditorWorkspace mode="create" moduleId="customers" />);
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Sales Info/i }));
    const picker = screen.getByLabelText(/Assigned Sales Rep/) as HTMLSelectElement;
    const options = Array.from(picker.options).map((o) => o.value);
    expect(options).toContain("EMP-501 · Rep Person");
    expect(options.some((o) => /Clerk Person|Former Rep/.test(o))).toBe(false);
  });
});
