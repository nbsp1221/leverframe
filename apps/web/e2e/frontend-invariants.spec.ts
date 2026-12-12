import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

for (const route of ['reviews?view=archive', 'reviews/1', 'reviews/2', 'reviews/9999']) {
  test('responsive and accessible review surface ' + route, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (/hydration|MISSING_MESSAGE/i.test(message.text())) {
        errors.push(message.text());
      }
    });
    await page.goto('/en/' + route);
    if (route === 'reviews/1') {
      await page.getByRole('button', { name: 'View evidence' }).click();
    }
    await expect(page.getByRole('heading').first()).toBeVisible();
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });
}
