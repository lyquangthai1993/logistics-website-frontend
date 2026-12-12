import { test, expect } from '@playwright/test';
import { loginAs, USER_ADMIN } from './helpers/auth';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';

test('cronjob scan range preview shows dates without implying a run time', async ({ page }) => {
  await loginAs(page, USER_ADMIN, BASE_URL);
  await page.goto(`${BASE_URL}/dashboard/admin/cronjobs/WAREHOUSE_STORAGE_FEE_DAILY_ROLLUP`, {
    waitUntil: 'domcontentloaded'
  });

  const fromDate = page.getByTestId('rerun-target-date');
  const toDate = page.getByTestId('rerun-to-date');
  await expect(fromDate).not.toHaveValue('');

  const preview = page.getByTestId('rerun-window-preview');
  await expect(preview).toBeVisible();
  await fromDate.fill('2026-11-01');
  await toDate.fill('2026-11-03');

  await expect(preview).toContainText('3 ngày');
  await expect(preview).toContainText('ngày 31/10/2026 → ngày 03/11/2026');
  await expect(preview).not.toContainText('18:00');
  await expect(preview).not.toContainText('6:00 PM');
});
