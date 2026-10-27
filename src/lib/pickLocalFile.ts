/** The OS file picker as a promise, resolving null on cancel. No `accept` filter unless one is given — a linked file may be any type, and it is never rendered on this origin (see App's downloadFile). */
export async function pickLocalFile(accept?: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (accept) input.accept = accept;
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), {
      once: true,
    });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}
