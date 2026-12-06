import { expect, test } from '@playwright/test';
import { loginAs, TEST_USERS } from './helpers/auth';

test('report trip Hub selector only lists active available Hubs and defaults to the only eligible Hub', async ({
  page
}) => {
  test.setTimeout(180_000);
  const superAdmin = TEST_USERS.find((user) => user.role === 'SUPER_ADMIN')!;
  await loginAs(page, superAdmin, process.env.PLAYWRIGHT_BASE_URL);

  const hubsResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname.endsWith('/api/v1/hubs') &&
      url.searchParams.get('isActive') === 'true' &&
      url.searchParams.get('availableReport') === 'true'
    );
  });
  await page.goto('/dashboard/admin/reports/trips', { waitUntil: 'domcontentloaded' });
  const hubsResponse = await hubsResponsePromise;
  const responseBody = await hubsResponse.json();
  const payload = responseBody.data?.data ?? responseBody.data ?? responseBody;
  const availableHubs = (Array.isArray(payload) ? payload : (payload.data ?? []))
    .filter(
      (hub: { level?: number; isActive?: boolean; availableReport?: boolean }) =>
        hub.level === 1 && hub.isActive === true && hub.availableReport === true
    )
    .toSorted((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'vi'));

  const selector = page.getByTestId('warehouse-hub-filter-select');
  await expect(selector).toBeVisible();
  if (availableHubs.length === 0) {
    await expect(selector).toContainText('Chưa bật Hub cho bộ lọc báo cáo');
    await selector.click();
    await expect(page.locator('button[data-testid^="warehouse-hub-filter-item-"]')).toHaveCount(0);
    return;
  }

  if (availableHubs.length === 1) {
    await expect(selector).toContainText(availableHubs[0].name);
  } else {
    await expect(selector).toContainText('Chọn Hub đang bật trong bộ lọc báo cáo');
  }
  await selector.click();
  const options = page.locator('button[data-testid^="warehouse-hub-filter-item-"]');
  await expect(options).toHaveCount(availableHubs.length);
  for (const hub of availableHubs) {
    await expect(page.getByTestId(`warehouse-hub-filter-item-${hub.id}`)).toBeVisible();
  }
});
