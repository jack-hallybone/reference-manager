import { expect, test } from "@playwright/test";
import { manyReferences, openLibrary } from "./library";

const COUNT = 2000;

test("a long list draws only the rows on screen, and the keyboard still reaches every row", async ({
  page,
}) => {
  await openLibrary(page, manyReferences(COUNT));
  const options = page.getByRole("listbox").locator('[role="option"]');
  await expect(options.first()).toHaveAttribute("aria-setsize", String(COUNT));
  expect(await options.count()).toBeLessThan(100);

  // End reaches the last row, far outside the drawn window, and Home comes back.
  await page.getByTitle("Title 1", { exact: true }).click();
  await page.keyboard.press("End");
  const last = page.getByRole("option", {
    name: new RegExp(`Title ${COUNT}\\b`),
  });
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(last).toHaveAttribute("aria-posinset", String(COUNT));
  await expect(last).toBeInViewport();
  await page.keyboard.press("Home");
  const first = page.getByRole("option", { name: /Title 1\b/ });
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();

  // Typing jumps by author to a row that wasn't drawn.
  await page.keyboard.type("author01500");
  const typed = page.getByRole("option", { name: /Title 1500\b/ });
  await expect(typed).toBeFocused();
  await expect(typed).toBeInViewport();

  // Scrolling draws the rows it brings into view.
  await page.locator(".rm-list-scroll").evaluate((scroller) => {
    scroller.scrollTop = scroller.scrollHeight / 4;
  });
  await expect(options.first()).not.toHaveAttribute("aria-posinset", "1");
  await expect(
    page.getByRole("option", { name: /Title 500\b/ }),
  ).toBeInViewport();

  // A search draws its matches from the top.
  await page
    .getByRole("textbox", { name: "Search references" })
    .fill("Title 1999");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveAttribute("aria-setsize", "1");
});

test("the resize handles move with Left and Right", async ({ page }) => {
  await openLibrary(page, manyReferences(3));
  const sidebar = page.getByRole("separator", { name: "Resize sidebar" });
  const before = Number(await sidebar.getAttribute("aria-valuenow"));
  await sidebar.focus();
  await page.keyboard.press("ArrowRight");
  await expect(sidebar).toHaveAttribute("aria-valuenow", String(before + 16));

  const detail = page.getByRole("separator", { name: "Resize detail panel" });
  const detailBefore = Number(await detail.getAttribute("aria-valuenow"));
  await detail.focus();
  await page.keyboard.press("ArrowRight");
  await expect(detail).toHaveAttribute(
    "aria-valuenow",
    String(detailBefore - 16),
  );

  const column = page.getByRole("separator", { name: "Resize Title column" });
  const columnBefore = Number(await column.getAttribute("aria-valuenow"));
  await column.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(column).toHaveAttribute(
    "aria-valuenow",
    String(columnBefore - 16),
  );
});
