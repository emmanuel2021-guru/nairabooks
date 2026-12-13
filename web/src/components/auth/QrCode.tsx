"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";

/** A scannable QR code for an otpauth:// setup link (drawn in the browser; nothing leaves the page). */
export function QrCode({ value, label, size = 176 }: { readonly value: string; readonly label: string; readonly size?: number }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  return (
    <div
      className="inline-flex items-center justify-center rounded-xl border border-borderSubtle bg-white p-2"
      style={{ width: size + 18, height: size + 18 }}
    >
      {src ? (
        <img src={src} width={size} height={size} alt={label} />
      ) : (
        <span className="text-xs text-mutedInk">Drawing QR code…</span>
      )}
    </div>
  );
}
