import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openLibrary } from "./library";

// axe-core's automated WCAG 2.2 A and AA checks on each of the app's main screens. They catch what a rule can (names, roles, contrast, ARIA misuse), not everything a person would.
async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map(({ target }) => target.join(" ")),
    })),
  ).toEqual([]);
}

const LIBRARY = `@article{doe2020, author={Doe, Jane and Roe, Richard}, title={A Study of Things}, journal={Journal of Studies}, year={2020}, doi={10.1000/xyz}, keywords={phd/chapter1, reading}}

@book{smith1999, author={Smith, John}, title={The Book}, publisher={Press}, year={1999}}`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });

    test("the home screen", async ({ page }) => {
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Reference Manager" }),
      ).toBeVisible();
      await expectNoViolations(page);
    });

    test("a library, with a reference selected", async ({ page }) => {
      await openLibrary(page, LIBRARY);
      await page.getByRole("option", { name: /A Study of Things/ }).click();
      await expectNoViolations(page);
    });

    test("the Add a reference dialog", async ({ page }) => {
      await openLibrary(page, LIBRARY);
      await page.getByRole("button", { name: "Add reference" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoViolations(page);
    });

    test("Settings", async ({ page }) => {
      await openLibrary(page, LIBRARY);
      await page.getByRole("button", { name: "Settings" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoViolations(page);
    });
  });
}
