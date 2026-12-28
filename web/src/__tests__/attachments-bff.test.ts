/**
 * Waybill / delivery-note attachments (lib/attachments-bff.ts): small photos or PDFs on a saved
 * record, refused cleanly when they are the wrong type, too big, too many or the record isn't
 * saved, and every upload written to the audit trail.
 */
import { describe, expect, it } from "vitest";
import {
  ATTACHMENTS_PER_RECORD,
  addAttachmentViaBff,
  listAttachmentsViaBff,
  readAttachmentViaBff,
} from "@/lib/attachments-bff";
import { ROLE_PERMISSIONS, listAuditEventsViaBff, type AuthorizedActorContext } from "@/lib/auth-bff";
import { writeDocument } from "@/lib/persistence";

let n = 0;
function setup() {
  const workspaceId = `ws-attach-${Date.now().toString(36)}-${n++}`;
  writeDocument(`records:transactions:${workspaceId}`, [{ id: "grn-1", typeId: "purchases-receive-inventory" }]);
  const ctx: AuthorizedActorContext = {
    userId: "u-1",
    email: "storekeeper@example.test",
    fullName: "Store Keeper",
    workspaceId,
    role: "OWNER_MANAGING_DIRECTOR",
    permissions: ROLE_PERMISSIONS.OWNER_MANAGING_DIRECTOR,
    isAuthenticatedCookie: true,
  };
  return { ctx, workspaceId };
}

const PDF = Buffer.from("%PDF-1.4 waybill").toString("base64");
const upload = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ transactionId: "grn-1", fileName: "waybill.pdf", contentType: "application/pdf", dataBase64: `data:application/pdf;base64,${PDF}`, ...extra });

describe("attachments", () => {
  it("stores a PDF on a saved record, lists it without the file, serves the bytes and audits it", () => {
    const { ctx, workspaceId } = setup();
    const added = addAttachmentViaBff(ctx, upload());
    expect(added.status).toBe(201);
    const meta = added.body as { id: string; sizeBytes: number; uploadedBy: string };
    expect(meta).toMatchObject({ sizeBytes: 16, uploadedBy: "Store Keeper" });

    const listed = listAttachmentsViaBff(workspaceId, "grn-1");
    expect(listed.body).toEqual({ attachments: [expect.objectContaining({ id: meta.id, fileName: "waybill.pdf" })] });
    expect(JSON.stringify(listed.body)).not.toContain(PDF);

    const file = readAttachmentViaBff(workspaceId, "grn-1", meta.id);
    expect(file.status).toBe(200);
    expect(Buffer.from((file.body as { bytes: Uint8Array }).bytes).toString()).toBe("%PDF-1.4 waybill");

    expect(listAuditEventsViaBff(workspaceId).some((e) => e.action === "ATTACHMENT_ADDED" && e.entityId === "grn-1")).toBe(true);
  });

  it("refuses the wrong type, a bad file, a big file, an unsaved record and a sixth file", () => {
    const { ctx, workspaceId } = setup();
    expect(addAttachmentViaBff(ctx, "{not json").status).toBe(400);
    expect(addAttachmentViaBff(ctx, upload({ contentType: "text/html" })).status).toBe(415);
    expect(addAttachmentViaBff(ctx, upload({ dataBase64: "<script>" })).status).toBe(400);
    expect(addAttachmentViaBff(ctx, upload({ dataBase64: "A".repeat(2_100_000) })).status).toBe(413);
    const unsaved = addAttachmentViaBff(ctx, upload({ transactionId: "grn-missing" }));
    expect(unsaved).toMatchObject({ status: 404, body: { message: expect.stringMatching(/isn't saved on the server yet/) } });

    for (let i = 0; i < ATTACHMENTS_PER_RECORD; i++) expect(addAttachmentViaBff(ctx, upload()).status).toBe(201);
    expect(addAttachmentViaBff(ctx, upload()).status).toBe(409);
    expect(readAttachmentViaBff(workspaceId, "grn-1", "att-none").status).toBe(404);
    expect(listAttachmentsViaBff(workspaceId, "").status).toBe(400);
  });
});
