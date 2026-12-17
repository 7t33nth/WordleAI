import { useEffect } from "react";
import { applyDocumentMeta } from "../lib/meta";
import type { Locale } from "../types";

export function useDocumentMeta(locale: Locale): void {
  useEffect(() => {
    applyDocumentMeta(locale);
  }, [locale]);
}
