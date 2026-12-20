"use client";

import { useSyncExternalStore } from "react";

/**
 * A second breadcrumb level for the workspace top bar ("Reports › Income Statement").
 * A page sets it while a sub-view is open and clears it on the way out; the top bar renders
 * the page label as a back button while a crumb is set.
 */
export interface PageCrumb {
  readonly label: string;
  readonly onBack: () => void;
}

let current: PageCrumb | null = null;
const listeners = new Set<() => void>();

export function setPageCrumb(crumb: PageCrumb | null): void {
  current = crumb;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePageCrumb(): PageCrumb | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
