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
const EVIDENCE_DIR = path.resolve(__dirname, '../test-results/outbound-stock-refresh');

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
  quantity: number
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
          actualWeight: quantity * 6.12,
          actualVolume: quantity * 0.0422,
          totalWeight: quantity * 6.12,
          totalVolume: quantity * 0.0422
        }
      ]
    }
  });
  expect(
    response.ok(),
    `Confirm inbound quantity: ${response.status()} ${await response.text()}`
  ).toBeTruthy();
}

async function runRefreshCase(
  browser: Browser,
  request: APIRequestContext,
  initialStock: number,
  refreshedStock: number,
  shouldClamp: boolean
) {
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
            totalWeight: initialStock * 6.12,
            totalVolume: initialStock * 0.0422,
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
      loginAs(inboundPage, USER_ADMIN, FRONTEND_URL),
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

    // Keep the outbound window's lookup at 50 while the inbound window updates the confirmed receipt.
    await updateInboundQuantity(request, adminToken, tripCode!, orderId, refreshedStock);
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
    }

    await refreshButton.click();
    await expect(selectedRow).toContainText(`Tồn: ${refreshedStock}`, { timeout: 15_000 });
    const expectedOutboundQuantity = shouldClamp ? refreshedStock : initialStock;
    await expect(quantityInput).toHaveValue(String(expectedOutboundQuantity));
    const metricInputs = selectedRow.getByRole('spinbutton');
    await expect(metricInputs.nth(1)).toHaveValue(String(expectedOutboundQuantity * 6.12));
    await expect(metricInputs.nth(2)).toHaveValue(
      String(Math.round(expectedOutboundQuantity * 0.0422 * 1000) / 1000)
    );
    await outboundPage.screenshot({
      path: path.join(EVIDENCE_DIR, `stock-${initialStock}-to-${refreshedStock}.png`),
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

  test('stale 50 is clamped to refreshed stock 13 after backend rejects confirmation', async ({
    browser,
    request
  }) => {
    test.setTimeout(120_000);
    await runRefreshCase(browser, request, 50, 13, true);
  });

  test('requested 50 remains unchanged when refreshed stock is 55', async ({
    browser,
    request
  }) => {
    test.setTimeout(120_000);
    await runRefreshCase(browser, request, 50, 55, false);
  });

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
