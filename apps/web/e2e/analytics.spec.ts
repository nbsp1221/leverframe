import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('dashboard traces usage through filters, run details and browser history', async ({
  page,
}) => {
  await page.goto('/en/reviews');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Tokens processed/ })).toContainText('92.18K');
  await page.getByRole('button', { name: 'Daily data table' }).click();
  const row = page.getByRole('row').filter({ hasText: '92,180' });
  await expect(row).toContainText('12,071');
  await expect(row).toContainText('78,720');
  await page.getByRole('combobox', { name: 'Period' }).selectOption('7');
  await expect(page).toHaveURL(/days=7/);
  await expect(page.getByRole('row')).toHaveCount(8);
  await page.getByRole('combobox', { name: 'Repository' }).selectOption('e2e/example');
  await row.getByRole('button').click();
  await expect(page.getByRole('heading', { name: 'Runs', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Repository' })).toHaveValue('e2e/example');
  await expect(page.getByText('Failed checkout')).toHaveCount(0);
  const button = page.getByRole('button', { name: /Real E2E review/ });
  await button.click();
  await expect(page).toHaveURL(/panel=/);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('92,180');
  await expect(dialog).toContainText('Reasoning within output');
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.goForward();
  await expect(dialog).toBeVisible();
  await page.reload();
  await dialog.getByRole('link', { name: /View result and logs/ }).click();
  await expect(page).toHaveURL(/\/reviews\/1\?/);
  await expect(page.getByRole('heading', { name: 'Real E2E review' })).toBeVisible();
  await expect(page.getByRole('complementary').getByText(/92,180 tokens/i)).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Helpful' })).toHaveCount(0);
});

test('failures and follow-up evidence are reachable from the overview', async ({ page }) => {
  await page.goto('/en/reviews');
  await page.getByRole('button', { name: /Failed checkout/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Fixture checkout failed');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /Awaiting follow-up/ }).click();
  await page.getByRole('button', { name: /Real E2E review/ }).click();
  await dialog.getByText('E2E finding', { exact: false }).click();
  await expect(dialog).toContainText('Stored E2E evidence');
  await expect(dialog.getByRole('link', { name: /First reported/ })).toHaveAttribute(
    'href',
    /reviews\/1/,
  );
});

test('review analytics supports accessible, responsive navigation', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (info.project.name === 'mobile') {
    await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  }
  await page.goto('/ko/reviews');
  await expect(page.getByRole('heading', { name: '운영 개요' })).toBeVisible();
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  for (const name of ['PR 기록', '실행 내역', '운영 개요']) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  expect(errors).toEqual([]);
});

test('unmetered history, empty periods and the all-time search stay distinct', async ({ page }) => {
  await page.goto('/en/reviews?repo=e2e%2Fother');
  await expect(page.getByRole('button', { name: /Tokens processed/ })).toContainText('—');
  await expect(page.getByRole('heading', { name: /Review volume/ })).toBeVisible();
  await page.getByRole('button', { name: 'Tokens', exact: true }).click();
  await expect(page.getByText('No token usage was recorded in this period.')).toBeVisible();
  await page.getByLabel('Through', { exact: true }).fill('2001-01-01');
  await expect(page.getByText('No runs match this period and filters.')).toBeVisible();
  await page.getByRole('link', { name: 'Search all time' }).click();
  await expect(page.getByRole('heading', { name: 'Search all time' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Real E2E review/ })).toBeVisible();
});
