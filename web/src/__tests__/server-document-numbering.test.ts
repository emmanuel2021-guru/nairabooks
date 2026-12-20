import { describe, expect, it } from "vitest";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { postStandardTransactionViaBff } from "@/lib/bff-client";
import { writeRecordCollection } from "@/lib/records-bff";

const line = (unitPriceNgn: number) => ({ description: "Item", quantity: 1, unitPriceNgn, vatApplicable: false });

function newWorkspace(): string {
  const reg = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Number Owner",
      email: `num-${Date.now()}-${Math.random().toString(36).slice(2)}@co.ng`,
      password: "Numb#2026pass",
      workspaceName: "Numbering Ltd",
      businessType: "RETAIL_ECOMMERCE",
    }),
  );
  return (reg.body as { workspace: { id: string } }).workspace.id;
}

const invoice = (id: string, reference: string, extra: Record<string, unknown> = {}) => ({
  id,
  typeId: "sales-invoicing",
  reference,
  status: "Posted",
  counterparty: "Chika",
  date: "2026-12-15",
  amountNgn: 10_000,
  lineItems: [line(10_000)],
  ...extra,
});

describe("server-issued document numbers", () => {
  it("gives two invoices started from the same preview number different numbers", async () => {
    const ws = newWorkspace();
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);
    // Two people opened the form at the same time: both previews say INV-2026-001.
    const a = await post(invoice("a", "INV-2026-001", { autoReference: true }));
    const b = await post(invoice("b", "INV-2026-001", { autoReference: true }));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect((a.body as { reference: string }).reference).toBe("INV-2026-001");
    expect((b.body as { reference: string }).reference).toBe("INV-2026-002");
  });

  it("continues after numbers already saved, and takes the year from the document date", async () => {
    const ws = newWorkspace();
    await writeRecordCollection(
      "transactions",
      ws,
      JSON.stringify([invoice("old", "INV-2026-041"), invoice("q", "QUO-2026-090", { typeId: "quotes-sales-orders" })]),
    );
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);
    expect(((await post(invoice("n1", "INV-2026-001", { autoReference: true }))).body as { reference: string }).reference).toBe("INV-2026-042");
    const nextYear = await post(invoice("n2", "INV-2026-043", { autoReference: true, date: "2027-01-04" }));
    expect((nextYear.body as { reference: string }).reference).toBe("INV-2027-001");
  });

  it("keeps a typed number, refuses one another invoice uses, and never reissues a typed number", async () => {
    const ws = newWorkspace();
    await writeRecordCollection("transactions", ws, JSON.stringify([invoice("x", "INV-2026-007")]));
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);

    const clash = await post(invoice("y", "INV-2026-007"));
    expect(clash.status).toBe(409);
    expect((clash.body as { message: string }).message).toMatch(/already used/);

    const typed = await post(invoice("z", "INV-2026-020"));
    expect((typed.body as { reference: string }).reference).toBe("INV-2026-020");
    const auto = await post(invoice("w", "INV-2026-008", { autoReference: true }));
    expect((auto.body as { reference: string }).reference).toBe("INV-2026-021");

    // Re-saving the same invoice keeps its own number.
    expect((await post(invoice("x", "INV-2026-007"))).status).toBe(201);
  });

  it("issues numbers to drafts too, and doesn't use one up on a rejected document", async () => {
    const ws = newWorkspace();
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);
    const rejected = await post(invoice("bad", "INV-2026-001", { autoReference: true, amountNgn: 0, lineItems: [line(0)] }));
    expect(rejected.status).toBe(422);
    const draft = await post(invoice("d", "INV-2026-001", { autoReference: true, status: "Draft" }));
    expect(draft.body).toMatchObject({ posted: false, reference: "INV-2026-001" });
    const next = await post(invoice("e", "INV-2026-001", { autoReference: true }));
    expect((next.body as { reference: string }).reference).toBe("INV-2026-002");
  });
});
