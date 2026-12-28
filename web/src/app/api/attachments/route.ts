import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { addAttachmentViaBff, listAttachmentsViaBff, readAttachmentViaBff } from "@/lib/attachments-bff";

export const dynamic = "force-dynamic";

/**
 * GET ?transactionId=<id>: the record's attachments (names and sizes).
 * GET ?transactionId=<id>&id=<attachment id>: the file itself.
 */
async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status });
  const params = request.nextUrl.searchParams;
  const transactionId = params.get("transactionId")?.trim() ?? "";
  const attachmentId = params.get("id")?.trim();
  if (attachmentId) {
    const file = readAttachmentViaBff(auth.ctx.workspaceId, transactionId, attachmentId);
    if (file.status !== 200 || !("bytes" in file.body)) return NextResponse.json(file.body, { status: file.status });
    const safeName = file.body.fileName.replace(/[^\w.\- ]+/g, "_");
    return new NextResponse(Buffer.from(file.body.bytes), {
      status: 200,
      headers: {
        "Content-Type": file.body.contentType,
        "Content-Disposition": `inline; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const list = listAttachmentsViaBff(auth.ctx.workspaceId, transactionId);
  return NextResponse.json(list.body, { status: list.status });
}

/** Attach a file: `{ "transactionId", "fileName", "contentType", "dataBase64" }`. */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status });
  const result = addAttachmentViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = withPersistence(handleGET);
export const POST = withPersistence(handlePOST);
