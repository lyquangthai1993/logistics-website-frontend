import { expect, test } from '@playwright/test';

const originHub = { id: 1, code: 'HCM', name: 'Andromeda Hub', city: 'Hồ Chí Minh', level: 1 };
const destinations = [
  {
    deliveryMode: 'HUB_L1',
    hub: { id: 2, code: 'HN', name: 'Hub Hà Nội', city: 'Hà Nội', level: 1 }
  },
  {
    deliveryMode: 'XE_BO',
    hub: { id: 3, code: 'XB-HN', name: 'Trạm Xe Bo Hà Nội', city: 'Hà Nội', level: 2 }
  }
] as const;

for (const { deliveryMode, hub } of destinations) {
  test(`stock refresh preserves ${deliveryMode} in the outbound draft request`, async ({
    baseURL,
    context,
    page
  }) => {
    const origin = new URL(baseURL ?? 'http://localhost:4000');
    test.skip(
      !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname),
      'Local fixtures only'
    );

    // Synthetic warehouse session and intercepted APIs. No draft is written to a backend.
    const user = {
      id: 100,
      name: 'E2E Warehouse HCM',
      email: 'warehouse-hcm@example.test',
      role: 'WAREHOUSE_MANAGER',
      hubId: originHub.id,
      hub: originHub
    };
    const claims = Buffer.from(
      JSON.stringify({ role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString('base64url');
    const token = `e2e.${claims}.fixture`;
    await context.addCookies([{ name: 'access_token', value: token, url: origin.origin }]);
    await page.addInitScript(
      ({ state, appOrigin }) => {
        if (window.location.origin === appOrigin) {
          localStorage.setItem('auth-storage', JSON.stringify({ state, version: 0 }));
        }
      },
      { state: { user, accessToken: token, isAuthenticated: true }, appOrigin: origin.origin }
    );

    const order = {
      id: 42,
      orderCode: 'E2E-REFRESH-ROUTING',
      status: 'INBOUND',
      hubStatus: 'INBOUND',
      goodsDescription: 'Kiện kiểm thử',
      pickupAddress: 'Hồ Chí Minh',
      deliveryAddress: 'Địa chỉ giao khách gốc',
      province: 'Hà Nội',
      destinationHubId: null,
      totalQuantity: 12,
      hubStock: 12,
      totalWeight: 120,
      totalVolume: 1.2
    };
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/hubs/active') {
        return route.fulfill({ json: { data: [originHub, ...destinations.map((d) => d.hub)] } });
      }
      if (
        url.pathname === '/api/v1/warehouse/orders' &&
        url.searchParams.get('flow') === 'OUTBOUND_LOOKUP'
      ) {
        const refreshed = url.searchParams.get('ids') === String(order.id);
        return route.fulfill({
          json: {
            data: [
              refreshed
                ? { ...order, totalQuantity: 10, hubStock: 10, totalWeight: 150, totalVolume: 2 }
                : order
            ]
          }
        });
      }
      if (
        url.pathname === '/api/v1/warehouse/outbound/draft' &&
        route.request().method() === 'POST'
      ) {
        return route.fulfill({ json: { data: { tripCode: 'SD-E2E-FIXTURE' } } });
      }
      return route.fulfill({ json: { data: [] } });
    });

    await page.goto('/dashboard/warehouse/outbound');
    await expect(page.getByRole('heading', { name: /Andromeda Hub/i })).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Xuất kho', exact: true }).click();
    await page
      .getByPlaceholder(/29C-123\.45/)
      .first()
      .fill('51D-TR-01');

    const row = page.locator('tbody tr').first();
    const code = row.locator('td').nth(1).locator('input');
    await code.fill(order.orderCode);
    await code.press('Enter');
    await expect(row).toContainText('Tồn: 12');
    await row.getByRole('button', { name: 'Thay đổi địa chỉ (Điều chuyển)' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: new RegExp(hub.name) })
      .click();
    await expect(row).toContainText(hub.name);

    await page.getByRole('button', { name: 'Làm mới tồn kho', exact: true }).click();
    await expect(row).toContainText('Tồn: 10');
    const metrics = row.getByRole('spinbutton');
    await expect(metrics.nth(0)).toHaveValue('10');
    await expect(metrics.nth(1)).toHaveValue('150');
    await expect(metrics.nth(2)).toHaveValue('2');

    const [request] = await Promise.all([
      page.waitForRequest(
        (req) =>
          new URL(req.url()).pathname === '/api/v1/warehouse/outbound/draft' &&
          req.method() === 'POST'
      ),
      page.getByRole('button', { name: 'Lưu nháp (Chờ xử lý)', exact: true }).click()
    ]);
    expect(request.postDataJSON()).toMatchObject({
      mode: 'TRANSFER',
      destinationHubId: hub.id,
      items: [
        {
          orderId: order.id,
          deliveryMode,
          destinationHubId: hub.id,
          deliveryAddress: hub.name,
          quantityToExport: 10,
          weightToExport: 150,
          volumeToExport: 2
        }
      ]
    });
  });
}
