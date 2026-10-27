// The one place the fallback product name is written; vite.config.ts imports resolveProductName from here too, rather than repeating it.
import pkg from "../../package.json" with { type: "json" };

/** package.json's `productName`, or the fallback when it is missing, blank or not a string. */
export function resolveProductName(declared: unknown): string {
  return typeof declared === "string" && declared.trim()
    ? declared
    : "Reference Manager";
}

export const PRODUCT_NAME: string = resolveProductName(pkg.productName);
