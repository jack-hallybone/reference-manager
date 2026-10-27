import { safeDisplay } from "./bib-core";

/** An untrusted error's message, safe to render: unlike bib-core's own errors, a thrown DOMException isn't guaranteed to already be a plain sentence. */
export function describeError(error: unknown): string {
  return safeDisplay(error instanceof Error ? error.message : String(error));
}
