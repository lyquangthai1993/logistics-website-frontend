import { test, expect } from '@playwright/test';
import { loginAs, USER_ADMIN } from './helpers/auth';

test.describe('Inter-hub transfer trip labels', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, USER_ADMIN);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('outbound labels real inter-hub trips and opens their details', async ({ page }) => {
    await verifyTransferLabel(page, '/dashboard/warehouse/outbound', 'Xuất kho', 'outbound');
  });

  test('inbound labels real inter-hub trips and opens their details', async ({ page }) => {
    await verifyTransferLabel(page, '/dashboard/warehouse/inbound', 'Nhập kho', 'inbound');
  });
});

async function verifyTransferLabel(
  page: import('@playwright/test').Page,
  route: string,
  heading: string,
  evidenceName: string
) {
  await page.goto(route);

  const table = page.locator('div.hidden.md\\:block table');
  await expect(page.locator('h1')).toContainText(heading);
  await expect(table).toBeVisible();
  await expect(table.locator('tbody tr').first()).toBeVisible();

  const badge = table.getByText('Trung chuyển', { exact: true }).first();
  await expect(badge).toBeVisible({ timeout: 20_000 });
  await expect(badge).toHaveClass(/text-\[9px\]/);

  const transferRow = badge.locator('xpath=ancestor::tr');
  await expect(transferRow).toContainText('Trung chuyển');
  if (route.endsWith('/inbound')) {
    await expect(transferRow).not.toContainText('→');
  }
  await transferRow.locator('td').nth(1).locator('button').first().click();
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible();

  await page.screenshot({
    path: `test-results/trip-transfer-label-${evidenceName}.png`,
    fullPage: true
  });
}
