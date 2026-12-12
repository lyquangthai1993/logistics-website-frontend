import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { loginAs, USER_ADMIN } from './helpers/auth';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';
const OVERLAP_MESSAGE = 'Khoảng ngày bị trùng với một cấu hình khác của Hub.';

type Configuration = {
  versions: Array<{ fromDate: string; toDate: string | null }>;
};

test('Super Admin không thể tạo đơn giá có khoảng ngày chồng lấn', async ({ page }) => {
  await loginAs(page, USER_ADMIN, BASE_URL);
  await page.goto(`${BASE_URL}/dashboard/admin/storage-fees`);

  const hubSelect = page.getByLabel('Hub', { exact: true });
  await expect(hubSelect).toBeVisible();
  await expect
    .poll(() => hubSelect.locator('option').count(), { timeout: 15_000 })
    .toBeGreaterThan(1);
  const hubOptions = await hubSelect
    .locator('option')
    .evaluateAll((options) =>
      options
        .map((option) => (option as HTMLOptionElement).value)
        .filter((value) => value.length > 0)
    );
  expect(hubOptions.length).toBeGreaterThan(0);

  let existingRange: { fromDate: string; toDate: string | null } | undefined;
  for (const hubId of hubOptions) {
    const configResponsePromise = page.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          url.pathname.endsWith('/warehouse/storage-fees/config') &&
          url.searchParams.get('hubId') === hubId &&
          response.request().method() === 'GET'
        );
      },
      { timeout: 15_000 }
    );
    await hubSelect.selectOption(hubId);
    const configResponse = await configResponsePromise;
    expect(configResponse.ok()).toBeTruthy();
    const payload = (await configResponse.json()) as { data: Configuration };
    existingRange = payload.data.versions[0];
    if (existingRange) break;
  }
  expect(existingRange, 'Cần có cấu hình đơn giá thật để kiểm tra chồng lấn').toBeDefined();

  await expect(page.getByLabel('Từ ngày')).toBeVisible();
  await page.getByLabel('Đơn giá (VND/tấn/ngày)').fill('8500');
  await page.getByLabel('Số ngày miễn phí').fill('2');
  await page.getByLabel('Từ ngày').fill(existingRange!.fromDate);
  await page.getByLabel(/Đến ngày/).fill(existingRange!.fromDate);

  page.once('dialog', (dialog) => void dialog.accept());
  const conflictResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/warehouse/storage-fees/config') &&
      response.request().method() === 'POST' &&
      response.status() === 409,
    { timeout: 15_000 }
  );
  await page.getByRole('button', { name: 'Lưu khoảng đơn giá' }).click();
  const conflictResponse = await conflictResponsePromise;
  const conflictPayload = (await conflictResponse.json()) as { message: string };

  expect(conflictPayload.message).toContain(OVERLAP_MESSAGE);
  await expect(page.getByText(OVERLAP_MESSAGE)).toBeVisible();

  const evidenceDir = process.env.E2E_EVIDENCE_DIR || path.join(process.cwd(), 'evidence');
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({
    path: path.join(evidenceDir, 'storage-fee-interval-overlap.png'),
    fullPage: true
  });
});
