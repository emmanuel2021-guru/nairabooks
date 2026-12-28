"use client";

/**
 * Photos and PDFs kept with a saved transaction (a goods receipt's delivery note, a bill's supplier
 * invoice), through /api/attachments. Only a saved record can carry files: the server checks the
 * record, the file type and its size, and says why when it refuses.
 */
import { useCallback, useEffect, useState } from "react";
import type { AttachmentMeta } from "@/lib/attachments-bff";

/** A file's contents as base64 (without the data: prefix), for the JSON upload. */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("The file couldn't be read."));
    reader.readAsDataURL(file);
  });
}

/** "820 KB" or "1.2 MB". */
export function sizeText(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

export interface RecordAttachments {
  readonly attachments: readonly AttachmentMeta[];
  readonly busy: boolean;
  readonly error: string | null;
  readonly attach: (file: File) => Promise<void>;
}

export function useRecordAttachments(input: {
  /** Off: nothing is fetched. */
  readonly enabled: boolean;
  /** Whether the record has been saved (files can only be added to a saved record). */
  readonly saved: boolean;
  readonly recordId: string;
  /** Changes after a save, so the list is read again. */
  readonly refreshKey?: unknown;
}): RecordAttachments {
  const { enabled, saved, recordId, refreshKey } = input;
  const [attachments, setAttachments] = useState<readonly AttachmentMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!enabled || !saved) return;
    try {
      const res = await fetch(`/api/attachments?transactionId=${encodeURIComponent(recordId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { attachments?: AttachmentMeta[] };
      setAttachments(data.attachments ?? []);
    } catch {
      // Offline: the list stays as it was.
    }
  }, [enabled, saved, recordId]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  const attach = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const dataBase64 = await readAsBase64(file);
      const res = await fetch("/api/attachments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: recordId, fileName: file.name, contentType: file.type, dataBase64 }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: unknown } | null;
        setError(typeof data?.message === "string" ? data.message : `The file wasn't attached (HTTP ${res.status}).`);
        return;
      }
      await load();
    } catch {
      setError("The file wasn't attached: the server couldn't be reached. Try again when you are back online.");
    } finally {
      setBusy(false);
    }
  };
  return { attachments, busy, error, attach };
}
