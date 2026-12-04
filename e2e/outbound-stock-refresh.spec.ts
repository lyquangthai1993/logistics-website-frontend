import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page
} from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { loginAs, USER_ADMIN, USER_WAREHOUSE_HCM } from './helpers/auth';
import { availableOutboundStock } from '../src/features/warehouse/lib/outbound-stock';

const FRONTEND_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';
const API_URL = process.env.API_URL ?? 'http://localhost:4001/api/v1';
const EVIDENCE_TARGET = process.env.E2E_EVIDENCE_ENV === 'cloud-dev' ? 'cloud-dev' : 'local';
const EVIDENCE_DIR = path.resolve(
  __dirname,
  `../evidence/outbound-stock-refresh-${EVIDENCE_TARGET}`
);

type RefreshCase = {
  name: string;
  initialStock: number;
  initialWeight: number;
  initialVolume: number;
  outboundQuantity: number;
  refreshedStock: number;
  refreshedWeight: number;
  refreshedVolume: number;
};

async function getToken(request: APIRequestContext, email: string, password: string) {
  const response = await request.post(`${API_URL}/auth/email/login`, {
    data: { email, password },
    timeout: 15_000
  });
  expect(response.ok(), `Login API for ${email}: ${response.status()}`).toBeTruthy();
  const json = await response.json();
  const token = json?.data?.token ?? json?.token;
  expect(token).toBeTruthy();
  return String(token);
}

async function updateInboundQuantity(
  request: APIRequestContext,
  token: string,
  tripCode: string,
  orderId: number,
  quantity: number,
  actualWeight: number,
  actualVolume: number
) {
  const response = await request.post(`${API_URL}/warehouse/inbound/confirm`, {
    headers: { Authorization: `Bearer ${token}` },
    timeout: 15_000,
    data: {
      tripCode,
      targetStatus: 'INBOUND',
      licensePlate: '51C-REFRESH-E2E',
      orders: [
        {
          id: orderId,
          actualQuantity: quantity,
          actualWeight,
          actualVolume,
          totalWeight: actualWeight,
          totalVolume: actualVolume
        }
      ]
    }
  });
  expect(
    response.ok(),
    `Confirm inbound quantity: ${response.status()} ${await response.text()}`
  ).toBeTruthy();
}

async function runRefreshCase(browser: Browser, request: APIRequestContext, scenario: RefreshCase) {
  const {
    initialStock,
    initialWeight,
    initialVolume,
    outboundQuantity,
    refreshedStock,
    refreshedWeight,
    refreshedVolume
  } = scenario;
  const shouldClamp = outboundQuantity > refreshedStock;
  const warehouseToken = await getToken(
    request,
    USER_WAREHOUSE_HCM.email,
    USER_WAREHOUSE_HCM.password
  );
  const adminToken = await getToken(request, USER_ADMIN.email, USER_ADMIN.password);
  let inboundContext: BrowserContext | null = null;
  let outboundContext: BrowserContext | null = null;
  let inboundPage: Page | null = null;
  let outboundPage: Page | null = null;
  const unique = Date.now().toString().slice(-8) + String(Math.floor(Math.random() * 10));
  const orderCode = `E2E-REFRESH-${unique}`;
  let orderId: number | null = null;
  let tripCode: string | null = null;
  let inboundConfirmed = false;

  try {
    inboundContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    outboundContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    inboundPage = await inboundContext.newPage();
    outboundPage = await outboundContext.newPage();

    const inbound = await request.post(`${API_URL}/warehouse/inbound/batch-create`, {
      headers: { Authorization: `Bearer ${warehouseToken}` },
      timeout: 15_000,
      data: {
        licensePlate: `51C-${unique}`,
        driverName: 'Tài xế kiểm thử làm mới tồn',
        receiveDate: new Date().toISOString().slice(0, 10),
        items: [
          {
            orderCode,
            goodsDescription: 'Hàng kiểm thử làm mới tồn kho',
            totalQuantity: initialStock,
            totalWeight: initialWeight,
            totalVolume: initialVolume,
            pickupAddress: 'Andromeda Hub - HCM',
            deliveryAddress: 'Hà Nội',
            province: 'Hà Nội',
            initialStatus: 'INBOUND'
          }
        ]
      }
    });
    expect(inbound.ok(), `Create local test stock: ${inbound.status()}`).toBeTruthy();
    const inboundJson = await inbound.json();
    const inboundData = inboundJson?.data ?? inboundJson;
    orderId = Number(inboundData?.orders?.[0]?.id ?? inboundData?.items?.[0]?.id);
    tripCode = inboundData?.tripCode ?? null;
    expect(orderId).toBeGreaterThan(0);
    expect(tripCode).toBeTruthy();
    inboundConfirmed = true;

    await Promise.all([
      loginAs(inboundPage, USER_WAREHOUSE_HCM, FRONTEND_URL),
      loginAs(outboundPage, USER_WAREHOUSE_HCM, FRONTEND_URL)
    ]);
    await inboundPage.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
      waitUntil: 'domcontentloaded'
    });
    await outboundPage.goto(`${FRONTEND_URL}/dashboard/warehouse/outbound`, {
      waitUntil: 'domcontentloaded'
    });
    await expect(inboundPage.getByRole('heading', { name: /Nhập kho/i })).toBeVisible();
    await expect(outboundPage.getByRole('heading', { name: /Andromeda Hub/i })).toBeVisible();
    await outboundPage
      .getByRole('main')
      .getByRole('button', { name: 'Xuất kho', exact: true })
      .click();

    await outboundPage.locator('input[placeholder*="29C-123.45"]').first().fill(`51D-${unique}`);
    const row = outboundPage.locator('tbody tr').first();
    const codeInput = row.locator('td').nth(1).locator('input');
    await codeInput.fill(orderCode);
    await codeInput.press('Enter');

    const selectedRow = outboundPage.locator('tbody tr').first();
    await expect(selectedRow).toContainText(`Tồn: ${initialStock}`, { timeout: 15_000 });
    const quantityInput = selectedRow.getByRole('spinbutton').first();
    await expect(quantityInput).toHaveValue(String(initialStock));

    // Keep the outbound window's requested quantity while the inbound window updates actual receipt metrics.
    if (outboundQuantity !== initialStock) {
      await quantityInput.fill(String(outboundQuantity));
      await expect(quantityInput).toHaveValue(String(outboundQuantity));
    }
    await updateInboundQuantity(
      request,
      adminToken,
      tripCode!,
      orderId,
      refreshedStock,
      refreshedWeight,
      refreshedVolume
    );
    const refreshedLookup = await request.get(
      `${API_URL}/warehouse/orders?ids=${orderId}&flow=OUTBOUND_LOOKUP&limit=10`,
      { headers: { Authorization: `Bearer ${warehouseToken}` }, timeout: 15_000 }
    );
    expect(refreshedLookup.ok(), `Read refreshed stock: ${refreshedLookup.status()}`).toBeTruthy();
    const refreshedJson = await refreshedLookup.json();
    const refreshedPayload = refreshedJson?.meta
      ? refreshedJson
      : (refreshedJson?.data ?? refreshedJson);
    const refreshedRows = Array.isArray(refreshedPayload?.data)
      ? refreshedPayload.data
      : Array.isArray(refreshedPayload)
        ? refreshedPayload
        : [];
    expect(refreshedRows.length, 'Fresh outbound lookup returns the test waybill').toBeGreaterThan(
      0
    );
    expect(availableOutboundStock(refreshedRows[0])).toBe(refreshedStock);

    await inboundPage.goto(
      `${FRONTEND_URL}/dashboard/warehouse/orders?search=${encodeURIComponent(orderCode)}`,
      { waitUntil: 'domcontentloaded' }
    );
    const warehouseOrderRow = inboundPage.locator('tbody tr').filter({ hasText: orderCode });
    await expect(warehouseOrderRow).toHaveCount(1, { timeout: 15_000 });
    await expect(warehouseOrderRow.locator('td').nth(4)).toContainText(`${refreshedStock} /`);
    await inboundPage.screenshot({
      path: path.join(EVIDENCE_DIR, `${scenario.name}-warehouse-orders.png`),
      fullPage: true
    });

    const refreshButton = outboundPage.getByRole('button', {
      name: 'Làm mới tồn kho',
      exact: true
    });
    if (shouldClamp) {
      await outboundPage.getByRole('button', { name: 'Xác nhận xuất kho', exact: true }).click();
      await expect(outboundPage.getByText(/vượt quá tồn kho khả dụng còn lại/i)).toBeVisible({
        timeout: 10_000
      });
      await expect(outboundPage.getByText(/Bấm “Làm mới tồn kho”/i)).toBeVisible();
      await expect
        .poll(() => refreshButton.evaluate((button) => button.classList.contains('animate-pulse')))
        .toBe(true);
      await outboundPage.screenshot({
        path: path.join(EVIDENCE_DIR, `${scenario.name}-overstock-error.png`),
        fullPage: true
      });
    }

    await refreshButton.click();
    await expect(selectedRow).toContainText(`Tồn: ${refreshedStock}`, { timeout: 15_000 });
    const expectedOutboundQuantity = shouldClamp ? refreshedStock : outboundQuantity;
    const expectedWeight =
      Math.round(((refreshedWeight * expectedOutboundQuantity) / refreshedStock) * 1000) / 1000;
    const expectedVolume =
      Math.round(((refreshedVolume * expectedOutboundQuantity) / refreshedStock) * 1000) / 1000;
    await expect(quantityInput).toHaveValue(String(expectedOutboundQuantity));
    const metricInputs = selectedRow.getByRole('spinbutton');
    await expect(metricInputs.nth(1)).toHaveValue(String(expectedWeight));
    await expect(metricInputs.nth(2)).toHaveValue(String(expectedVolume));
    const refreshToast = outboundPage.getByText(
      'Đã cập nhật lại tồn kho khả dụng của các dòng hàng!'
    );
    await expect(refreshToast).toBeVisible();
    await expect(refreshToast).toBeHidden({ timeout: 10_000 });
    await outboundPage.screenshot({
      path: path.join(EVIDENCE_DIR, `${scenario.name}.png`),
      fullPage: true
    });
  } finally {
    if (inboundConfirmed && tripCode) {
      const rollback = await request.post(
        `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
          timeout: 15_000,
          data: { reason: 'Dọn dữ liệu kiểm thử outbound stock refresh local' }
        }
      );
      expect(rollback.ok(), `Rollback local test trip: ${rollback.status()}`).toBeTruthy();
    } else if (tripCode) {
      const cancelDraft = await request.delete(
        `${API_URL}/warehouse/inbound/drafts/${encodeURIComponent(tripCode)}`,
        { headers: { Authorization: `Bearer ${warehouseToken}` }, timeout: 15_000 }
      );
      expect(
        cancelDraft.ok(),
        `Cancel local test inbound draft: ${cancelDraft.status()}`
      ).toBeTruthy();
    }
    if (orderId) {
      const removeOrder = await request.delete(`${API_URL}/orders/${orderId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeOrder.ok() || removeOrder.status() === 204).toBeTruthy();
    }
    await Promise.all([inboundContext?.close(), outboundContext?.close()]);
  }
}

test.describe.serial('Outbound stock refresh local acceptance', () => {
  test.beforeEach(async () => {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  });

  const scenarios: RefreshCase[] = [
    {
      name: 'case-01-keep-30-of-45',
      initialStock: 32,
      initialWeight: 384,
      initialVolume: 2.56,
      outboundQuantity: 30,
      refreshedStock: 45,
      refreshedWeight: 585,
      refreshedVolume: 4.05
    },
    {
      name: 'case-02-clamp-72-to-28',
      initialStock: 72,
      initialWeight: 900,
      initialVolume: 6.48,
      outboundQuantity: 72,
      refreshedStock: 28,
      refreshedWeight: 448,
      refreshedVolume: 3.36
    },
    {
      name: 'case-03-keep-20-of-37',
      initialStock: 24,
      initialWeight: 300,
      initialVolume: 1.92,
      outboundQuantity: 20,
      refreshedStock: 37,
      refreshedWeight: 481,
      refreshedVolume: 3.33
    },
    {
      name: 'case-04-clamp-50-to-41',
      initialStock: 60,
      initialWeight: 840,
      initialVolume: 5.4,
      outboundQuantity: 50,
      refreshedStock: 41,
      refreshedWeight: 697,
      refreshedVolume: 4.51
    },
    {
      name: 'case-05-keep-12-of-29',
      initialStock: 18,
      initialWeight: 270,
      initialVolume: 2.16,
      outboundQuantity: 12,
      refreshedStock: 29,
      refreshedWeight: 435,
      refreshedVolume: 3.19
    }
  ];

  for (const scenario of scenarios) {
    test(`${scenario.name}: refreshes latest stock, kg and m³ in separate inbound/outbound browser contexts`, async ({
      browser,
      request
    }) => {
      test.setTimeout(120_000);
      await runRefreshCase(browser, request, scenario);
    });
  }

  test('unknown outbound code uses one Hub-scoped lookup and does not repeat on blur', async ({
    browser
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      const uniqueCode = `E2E-UNKNOWN-${Date.now()}`;
      const warehouseLookupRequests: string[] = [];
      const genericOrderLookupRequests: string[] = [];
      page.on('request', (request) => {
        const url = request.url();
        if (url.includes('/api/v1/warehouse/orders?') && url.includes('flow=OUTBOUND_LOOKUP')) {
          warehouseLookupRequests.push(url);
        }
        if (url.includes(`/api/v1/orders/${uniqueCode}`)) {
          genericOrderLookupRequests.push(url);
        }
      });

      await loginAs(page, USER_WAREHOUSE_HCM, FRONTEND_URL);
      await page.goto(`${FRONTEND_URL}/dashboard/warehouse/outbound`, {
        waitUntil: 'domcontentloaded'
      });
      await expect(page.getByRole('heading', { name: /Andromeda Hub/i })).toBeVisible({
        timeout: 15_000
      });
      await page.getByRole('button', { name: 'Xuất kho', exact: true }).click();
      const plateInput = page.locator('input[placeholder*="29C-123.45"]').first();
      await expect(plateInput).toBeVisible({ timeout: 15_000 });
      await plateInput.fill('51D-UNKNOWN-LOOKUP');

      const codeInput = page.locator('tbody tr').first().locator('td').nth(1).locator('input');
      await codeInput.fill(uniqueCode);
      await codeInput.press('Enter');
      await expect(
        page.getByText(new RegExp(`Mã ${uniqueCode} không có tồn kho khả dụng`))
      ).toBeVisible({
        timeout: 15_000
      });
      await plateInput.focus();
      await page.waitForTimeout(250);

      expect(warehouseLookupRequests).toHaveLength(1);
      expect(genericOrderLookupRequests).toHaveLength(0);
    } finally {
      await context.close();
    }
  });
});
