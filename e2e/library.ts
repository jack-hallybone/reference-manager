import { expect, type Page } from "@playwright/test";

/** Opens the app on a library folder holding `bib` as its library.bib. The folder lives in the origin-private file system, a real FileSystemDirectoryHandle that Chromium grants without a prompt, and the OS folder picker is swapped for one that hands it back, since a test can't drive the OS's own dialog. Each test has a fresh browser context, so a fresh, empty file system. */
export async function openLibrary(page: Page, bib: string) {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("library", {
        create: true,
      });
  });
  await page.goto("/");
  await page.evaluate(async (text) => {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("library", { create: true });
    const file = await folder.getFileHandle("library.bib", { create: true });
    const writable = await file.createWritable();
    await writable.write(text);
    await writable.close();
  }, bib);
  await page.getByRole("button", { name: "Choose folder…" }).click();
  await page.getByRole("button", { name: "Add library" }).click();
  await expect(page.getByRole("listbox", { name: "References" })).toBeVisible();
}

/** `count` plain references, numbered from 1 so they sort by author in that order. */
export function manyReferences(count: number): string {
  return Array.from(
    { length: count },
    (_, i) =>
      `@article{ref${i + 1}, author={Author${String(i + 1).padStart(5, "0")}, Ann}, title={Title ${i + 1}}, year={2000}}`,
  ).join("\n\n");
}
