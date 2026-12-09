import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loginAs, USER_ADMIN } from './helpers/auth';

test('users page accepts a page-2 URL with username sorting', async ({ page }) => {
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL!;
  await loginAs(page, USER_ADMIN, baseUrl);

  const sort = encodeURIComponent(JSON.stringify([{ id: 'username', desc: false }]));
  await page.goto(`${baseUrl}/dashboard/users?page=2&perPage=10&sort=${sort}`);

  await expect(page).toHaveURL(/page=2/);
  const rows = page.locator('table tbody tr');
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(0);
  await expect(page.getByText('Page 2 of 2')).toBeVisible();

  await page.getByRole('button', { name: 'Tên đăng nhập' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Desc' }).click();
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('sort') ?? '[]')[0]?.desc)
    .toBe(true);
  await expect(rows.first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Desc' })).toBeHidden();

  const evidenceDir = path.resolve(process.cwd(), '..', 'feedbacks', 'feedback_12_07_task_167_users_sort_query');
  fs.mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, 'screenshot_users_sort_local_verified.png') });
});
