import { safeDisplay } from "./bibcore";

/** An untrusted error's message, safe to render: unlike bibcore's own errors, a thrown DOMException isn't guaranteed to already be a plain sentence. */
export function describeError(error: unknown): string {
  return safeDisplay(error instanceof Error ? error.message : String(error));
}
