import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET, PATCH, PUT } from "@/app/api/records/[collection]/route";
import { baselineOf, diffRecordList } from "@/lib/record-merge";
import { loginWithCredentialsViaBff, registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { readDocument } from "@/lib/persistence";

function registerTenant(): { cookie: string; workspaceId: string } {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Records Owner",
      email: `records-${Date.now()}-${Math.random().toString(36).slice(2)}@records.ng`,
      password: "Records#2026",
      workspaceName: "Records Ltd",
      rcNumber: "RC 330033",
    }),
  );
  expect(res.status).toBe(201);
  return {
    cookie: res.setCookie!.split(";")[0]!,
    workspaceId: (res.body as { workspace: { id: string } }).workspace.id,
  };
}

const ctx = (collection: string) => ({ params: Promise.resolve({ collection }) });

function get(collection: string, cookie?: string) {
  return GET(
    new NextRequest(`http://localhost/api/records/${collection}`, {
      headers: cookie ? { cookie } : {},
    }),
    ctx(collection),
  );
}

function put(collection: string, body: unknown, cookie?: string) {
  return PUT(
    new NextRequest(`http://localhost/api/records/${collection}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    ctx(collection),
  );
}

function patch(collection: string, body: unknown, cookie?: string) {
  return PATCH(
    new NextRequest(`http://localhost/api/records/${collection}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    ctx(collection),
  );
}

describe("/api/records/[collection]", () => {
  it("returns null data for a collection that was never saved", async () => {
    const tenant = registerTenant();
    const res = await get("transactions", tenant.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: tenant.workspaceId,
      collection: "transactions",
      data: null,
    });
  });

  it("saves a collection to the document store under the caller's workspace", async () => {
    const tenant = registerTenant();
    const records = [{ id: "tx-1", reference: "INV-001" }];
    expect((await put("transactions", records, tenant.cookie)).status).toBe(200);

    expect(readDocument(`records:transactions:${tenant.workspaceId}`)).toEqual(records);
    const res = await get("transactions", tenant.cookie);
    expect(((await res.json()) as { data: unknown }).data).toEqual(records);
  });

  it("keeps workspaces' records apart", async () => {
    const a = registerTenant();
    const b = registerTenant();
    await put("admin-records", [{ id: "cust-a" }], a.cookie);
    const seenByB = (await (await get("admin-records", b.cookie)).json()) as { data: unknown };
    expect(seenByB.data).toBeNull();
  });

  it("validates collection names and payload shapes", async () => {
    const tenant = registerTenant();
    expect((await get("passwords", tenant.cookie)).status).toBe(404);
    expect((await put("transactions", { not: "a list" }, tenant.cookie)).status).toBe(400);
    expect((await put("company-settings", [1, 2], tenant.cookie)).status).toBe(400);
    expect((await put("transactions", "{broken", tenant.cookie)).status).toBe(400);
    expect((await put("company-settings", { companyName: "Records Ltd" }, tenant.cookie)).status).toBe(200);
  });

  it("rejects saves from read-only roles", async () => {
    const auditor = (await loginWithCredentialsViaBff(
      JSON.stringify({ email: "auditor@icanaudit.ng", password: "NairaBooks#2026" }),
    ));
    expect(auditor.status).toBe(200);
    const cookie = auditor.setCookie!.split(";")[0]!;
    expect((await get("transactions", cookie)).status).toBe(200);
    expect((await put("transactions", [], cookie)).status).toBe(403);
  });

  it("merges a change set record by record, keeping what another tab saved first", async () => {
    const tenant = registerTenant();
    const start = [{ id: "a", memo: "" }, { id: "b", memo: "" }];
    await put("transactions", start, tenant.cookie);
    const seen = baselineOf(start);

    // Tab 1 adds a credit note and edits "b"; it is saved.
    const tab1 = await patch("transactions", diffRecordList(seen, [{ id: "cn", memo: "" }, ...start.slice(0, 1), { id: "b", memo: "tab 1" }]), tenant.cookie);
    expect(tab1.status).toBe(200);
    expect(((await tab1.json()) as { conflicts: string[] }).conflicts).toEqual([]);

    // Tab 2, still on the old list, edits "a" and "b". Its "b" loses; nothing of tab 1's is wiped.
    const tab2 = await patch("transactions", diffRecordList(seen, [{ id: "a", memo: "tab 2" }, { id: "b", memo: "tab 2" }]), tenant.cookie);
    const body = (await tab2.json()) as { data: unknown; conflicts: string[] };
    expect(body.conflicts).toEqual(["b"]);
    expect(body.data).toEqual([{ id: "cn", memo: "" }, { id: "a", memo: "tab 2" }, { id: "b", memo: "tab 1" }]);
    expect(readDocument(`records:transactions:${tenant.workspaceId}`)).toEqual(body.data);
  });

  it("refuses a change set for company settings, a bad body, and a read-only role", async () => {
    const tenant = registerTenant();
    expect((await patch("company-settings", { upserts: [], deletes: [] }, tenant.cookie)).status).toBe(400);
    expect((await patch("transactions", [{ id: "a" }], tenant.cookie)).status).toBe(400);
    expect((await patch("transactions", "{broken", tenant.cookie)).status).toBe(400);
    const auditor = await loginWithCredentialsViaBff(JSON.stringify({ email: "auditor@icanaudit.ng", password: "NairaBooks#2026" }));
    const cookie = auditor.setCookie!.split(";")[0]!;
    expect((await patch("transactions", { upserts: [], deletes: [] }, cookie)).status).toBe(403);
  });
});
