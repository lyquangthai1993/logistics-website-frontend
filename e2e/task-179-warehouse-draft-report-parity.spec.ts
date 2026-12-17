import { expect, test } from '@playwright/test';
import path from 'node:path';
import { clearSession, loginAs, USER_ADMIN, USER_WAREHOUSE_HCM } from './helpers/auth';
import type { RegionalReportApiResponse } from '../src/features/admin-reports/components/super-admin-regional-dispatch-table';

test.use({ viewport: { width: 1920, height: 1080 } });

const API_BASE_URL = (process.env.API_URL ?? 'http://localhost:4001/api/v1').replace(/\/+$/, '');

test('regional report draft bucket matches the HCM warehouse DRAFT status', async ({ page }) => {
  test.setTimeout(180_000);
  await loginAs(page, USER_ADMIN);

  const adminToken = await page.evaluate(() => localStorage.getItem('access_token'));
  expect(adminToken, 'The admin session must provide its access token').toBeTruthy();
  const syncResponse = await page.request.post(
    `${API_BASE_URL}/admin/reports/regional-dispatch/sync`,
    {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {},
      timeout: 15_000
    }
  );
  expect(syncResponse.status()).toBe(200);

  const initialReportResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.status() === 200 && url.pathname.endsWith('/admin/reports/regional-dispatch');
  });
  await page.goto('/dashboard/admin/reports', { waitUntil: 'domcontentloaded' });
  await initialReportResponse;

  const reportResponse = await initialReportResponse;
  const rawReport = (await reportResponse.json()) as
    | RegionalReportApiResponse
    | { data: RegionalReportApiResponse };
  const report = 'hubReports' in rawReport ? rawReport : rawReport.data;
  const hubReport = report.hubReports.find((item) => item.hub.name === 'Andromeda Hub - HCM');
  if (!hubReport) throw new Error('The report must be scoped to Andromeda Hub - HCM');
  expect(hubReport.hasSnapshot).toBe(true);
  expect(hubReport.calculatedAt).toBeTruthy();

  // The production screenshot identified these pending transfer orders at active Polaris HYN (Hub 99).
  // They must not be presented as warehouse inbound rows; legitimate inbound cases are covered below at HCM.
  const transferCodes = ['NMT2612-0250', 'NMT2612-0247', 'NMT2612-0254', 'NMT2612-0249'];
  for (const transferCode of transferCodes) {
    const sourceResponse = await page.request.get(
      `${API_BASE_URL}/warehouse/orders?status=ALL&search=${encodeURIComponent(transferCode)}&groupBy=orderCode&isExport=true&limit=1000`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
    );
    expect(sourceResponse.status(), `Source lookup for ${transferCode} should succeed`).toBe(200);
    const rawSourceRows = (await sourceResponse.json()) as {
      data?: Array<{ orderCode?: string | null }> | { data?: Array<{ orderCode?: string | null }> };
    };
    const sourceRows = Array.isArray(rawSourceRows.data)
      ? rawSourceRows.data
      : (rawSourceRows.data?.data ?? []);
    expect(
      sourceRows.map((row) => row.orderCode),
      `Transfer code ${transferCode} must exist in the real local dataset`
    ).toContain(transferCode);
  }
  for (const status of ['ALL', 'PENDING_INBOUND']) {
    const transferResponse = await page.request.get(
      `${API_BASE_URL}/warehouse/orders?hubId=99&status=${status}&groupBy=orderCode&isExport=true&limit=1000`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
    );
    expect(transferResponse.status(), `HYN ${status} query should succeed`).toBe(200);
    const rawTransferRows = (await transferResponse.json()) as {
      data?: Array<{ orderCode?: string | null }> | { data?: Array<{ orderCode?: string | null }> };
    };
    const transferRows = Array.isArray(rawTransferRows.data)
      ? rawTransferRows.data
      : (rawTransferRows.data?.data ?? []);
    const returnedCodes = transferRows.map((row) => row.orderCode).filter(Boolean);
    for (const transferCode of transferCodes) {
      expect(
        returnedCodes,
        `Transfer code ${transferCode} must be excluded from HYN ${status}`
      ).not.toContain(transferCode);
    }
  }

  // Locally created inbound draft trips at HYN keep their orders in the Draft tab,
  // even when the source order is attached to a pending inter-hub transfer.
  const managerDraftCodes = ['DTT2612-0073', 'LTL2612-0190', 'LTL2612-0188', 'LTL2612-0189'];
  const managerDraftResponse = await page.request.get(
    `${API_BASE_URL}/warehouse/orders?hubId=99&status=DRAFT&groupBy=orderCode&isExport=true&limit=1000`,
    { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
  );
  expect(managerDraftResponse.status(), 'HYN DRAFT query should succeed').toBe(200);
  const rawManagerDraftRows = (await managerDraftResponse.json()) as {
    data?: Array<{ orderCode?: string | null }> | { data?: Array<{ orderCode?: string | null }> };
  };
  const managerDraftRows = Array.isArray(rawManagerDraftRows.data)
    ? rawManagerDraftRows.data
    : (rawManagerDraftRows.data?.data ?? []);
  const returnedManagerDraftCodes = managerDraftRows
    .map((row) => row.orderCode)
    .filter((code): code is string => Boolean(code));
  for (const draftCode of managerDraftCodes) {
    expect(
      returnedManagerDraftCodes,
      `Warehouse-created inbound draft ${draftCode} must appear in HYN DRAFT`
    ).toContain(draftCode);
  }

  const regions = hubReport.regions;
  if (!regions) throw new Error('The HCM snapshot must include regional metrics');
  const regionalDraftCodes = [
    ...new Set(Object.values(regions).flatMap((region) => region.draftOrderCodes ?? []))
  ].toSorted();
  const regionalDraftCount = Object.values(regions).reduce(
    (count, region) => count + region.draftOrderCount,
    0
  );
  expect(regionalDraftCount).toBe(regionalDraftCodes.length);
  const regionalOnhandCodes = [
    ...new Set(Object.values(regions).flatMap((region) => region.onhandOrderCodes ?? []))
  ];
  expect(
    regionalOnhandCodes.length,
    'The report evidence must contain real HCM inventory'
  ).toBeGreaterThan(0);
  await page.screenshot({
    path: path.resolve(
      __dirname,
      '../../feedbacks/feedback_12_16_warehouse_expected_inbound_status/screenshot_01_local_verified.png'
    ),
    fullPage: true
  });

  const statusControls = page.getByRole('group', { name: 'Trạng thái đơn hàng' });
  await statusControls.getByRole('button', { name: 'Đơn nháp', exact: true }).click();
  await expect(
    statusControls.getByRole('button', { name: 'Đơn nháp', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    statusControls.getByRole('button', { name: 'Dự kiến nhập kho', exact: true })
  ).toHaveCount(0);
  await expect(page.getByTestId(`regional-hub-${hubReport.hub.id}`)).toBeVisible();
  await expect(page.getByTestId('regional-weight-chart').first()).toBeVisible();
  await clearSession(page);
  await loginAs(page, USER_WAREHOUSE_HCM);
  await expect(page.getByRole('heading', { name: /Tổng Hợp Đơn Hàng Tại Kho/ })).toBeVisible();
  const warehouseDraftListResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname.endsWith('/warehouse/orders') &&
      url.searchParams.get('status') === 'DRAFT'
    );
  });
  await page.getByTestId('warehouse-tab-draft').click();
  await warehouseDraftListResponse;
  await expect(page.getByText('Đang tải dữ liệu đơn hàng...', { exact: true })).toBeHidden();

  const token = await page.evaluate(() => localStorage.getItem('access_token'));
  expect(token, 'The HCM warehouse session must provide its access token').toBeTruthy();

  const draftResponse = await page.request.get(
    `${API_BASE_URL}/warehouse/orders?status=DRAFT&groupBy=orderCode&isExport=true&limit=1000`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 }
  );
  expect(draftResponse.status()).toBe(200);
  const rawDraftOrders = (await draftResponse.json()) as {
    data?:
      | Array<{ orderCode?: string | null }>
      | {
          data?: Array<{ orderCode?: string | null }>;
        };
  };
  const warehouseDraftOrders = Array.isArray(rawDraftOrders.data)
    ? rawDraftOrders.data
    : (rawDraftOrders.data?.data ?? []);
  const warehouseDraftCodes = [
    ...new Set(
      warehouseDraftOrders
        .map((order) => order.orderCode)
        .filter((code): code is string => Boolean(code))
    )
  ].toSorted();
  const uiWarehouseDraftCodes = await page
    .locator('table tbody tr.group span.font-mono.font-bold')
    .allTextContents();
  const warehouseDraftPageResponse = await page.request.get(
    `${API_BASE_URL}/warehouse/orders?status=DRAFT&groupBy=orderCode&page=1&limit=15`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 }
  );
  expect(warehouseDraftPageResponse.status()).toBe(200);
  const rawWarehouseDraftPage = (await warehouseDraftPageResponse.json()) as {
    data?:
      | Array<{ orderCode?: string | null }>
      | {
          data?: Array<{ orderCode?: string | null }>;
        };
  };
  const warehouseDraftPage = Array.isArray(rawWarehouseDraftPage.data)
    ? rawWarehouseDraftPage.data
    : (rawWarehouseDraftPage.data?.data ?? []);
  const warehouseDraftPageCodes = warehouseDraftPage
    .map((order) => order.orderCode)
    .filter((code): code is string => Boolean(code));
  expect(uiWarehouseDraftCodes.toSorted()).toEqual(warehouseDraftPageCodes.toSorted());
  expect(warehouseDraftPageCodes.every((code) => warehouseDraftCodes.includes(code))).toBe(true);
  if (warehouseDraftCodes.length === 0) {
    await expect(page.getByText('Không tìm thấy đơn hàng nào', { exact: true })).toBeVisible();
  } else {
    await expect(page.locator('table tbody tr.group')).toHaveCount(warehouseDraftPageCodes.length);
  }
  const pendingInboundResponse = await page.request.get(
    `${API_BASE_URL}/warehouse/orders?status=PENDING_INBOUND&groupBy=orderCode&isExport=true&limit=1000`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 }
  );
  expect(pendingInboundResponse.status()).toBe(200);
  const rawPendingInbound = (await pendingInboundResponse.json()) as typeof rawDraftOrders;
  const pendingInboundOrders = Array.isArray(rawPendingInbound.data)
    ? rawPendingInbound.data
    : (rawPendingInbound.data?.data ?? []);
  const pendingInboundCodes = pendingInboundOrders
    .map((order) => order.orderCode)
    .filter((code): code is string => Boolean(code));
  // This snapshot can legitimately have no warehouse PENDING_INBOUND rows: pending inbound
  // trips created locally are DRAFT, and unconfirmed transfer stops are excluded above.
  expect(pendingInboundCodes.some((code) => warehouseDraftCodes.includes(code))).toBe(false);
  expect(pendingInboundCodes.some((code) => regionalDraftCodes.includes(code))).toBe(false);

  expect(warehouseDraftCodes).toEqual(regionalDraftCodes);
});
