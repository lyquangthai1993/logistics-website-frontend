import { test, expect } from '@playwright/test';
import {
  loginAs,
  USER_ADMIN,
  USER_WAREHOUSE_HCM,
  USER_WAREHOUSE_HYN,
  USER_WAREHOUSE_DAD
} from './helpers/auth';
import type { LoginCredentials } from './helpers/auth';

const FRONTEND_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';
const API_URL = process.env.API_URL ?? 'http://localhost:4001/api/v1';

async function getToken(
  request: import('@playwright/test').APIRequestContext,
  credentials: LoginCredentials
) {
  const response = await request.post(`${API_URL}/auth/email/login`, {
    data: { email: credentials.email, password: credentials.password },
    timeout: 15_000
  });
  expect(response.ok()).toBeTruthy();
  const json = await response.json();
  return json?.data?.token ?? json?.token;
}

test('Super Admin configuration API is reflected on the route management screen', async ({
  page,
  request
}, testInfo) => {
  test.setTimeout(60_000);
  const loginResponse = await request.post(`${API_URL}/auth/email/login`, {
    data: { email: USER_ADMIN.email, password: USER_ADMIN.password },
    timeout: 15_000
  });
  expect(loginResponse.ok()).toBeTruthy();
  const loginJson = await loginResponse.json();
  const token = loginJson?.data?.token ?? loginJson?.token;
  expect(token).toBeTruthy();

  const headers = { Authorization: `Bearer ${token}` };
  const [hubsResponse, routesResponse] = await Promise.all([
    request.get(`${API_URL}/hubs?limit=100`, { headers, timeout: 15_000 }),
    request.get(`${API_URL}/hub-transit-routes`, { headers, timeout: 15_000 })
  ]);
  expect(hubsResponse.ok()).toBeTruthy();
  expect(routesResponse.ok()).toBeTruthy();
  const hubsJson = await hubsResponse.json();
  const routesJson = await routesResponse.json();
  const hubs = hubsJson?.data?.data ?? hubsJson?.data ?? [];
  const routes = routesJson?.data ?? [];
  const levelTwoHub = hubs.find(
    (hub: { isActive: boolean; level: number }) => hub.isActive && hub.level === 2
  );
  const levelOneHub = hubs.find(
    (hub: { isActive: boolean; level: number }) => hub.isActive && hub.level === 1
  );
  expect(
    levelTwoHub,
    'An active level-2 Hub is required to verify route restrictions'
  ).toBeTruthy();
  expect(
    levelOneHub,
    'An active level-1 Hub is required to verify route restrictions'
  ).toBeTruthy();
  const rejectedLevelTwoRoute = await request.post(`${API_URL}/hub-transit-routes`, {
    headers,
    data: {
      originHubId: levelOneHub!.id,
      destinationHubId: levelTwoHub!.id,
      transitDays: 1
    },
    timeout: 15_000
  });
  expect(rejectedLevelTwoRoute.status()).toBe(422);
  const activeLevelOneHubIds = new Set(
    hubs
      .filter(
        (hub: { id: number; isActive: boolean; level: number }) => hub.isActive && hub.level === 1
      )
      .map((hub: { id: number }) => hub.id)
  );
  const route = routes.find(
    (item: { originHubId: number; destinationHubId: number }) =>
      activeLevelOneHubIds.has(item.originHubId) && activeLevelOneHubIds.has(item.destinationHubId)
  );
  expect(route, 'A configured route between active level-1 Hubs is required').toBeTruthy();
  const originalRoute = { transitDays: route.transitDays, isActive: route.isActive };

  try {
    const updateResponse = await request.patch(`${API_URL}/hub-transit-routes/${route.id}`, {
      headers,
      data: { transitDays: 2, isActive: true },
      timeout: 15_000
    });
    expect(updateResponse.ok()).toBeTruthy();

    await loginAs(page, USER_ADMIN, FRONTEND_URL);
    await page.goto(`${FRONTEND_URL}/dashboard/admin/hub-transit-routes`, {
      waitUntil: 'domcontentloaded'
    });
    await expect(
      page.getByRole('heading', { name: 'Thời gian vận chuyển giữa các Hub' })
    ).toBeVisible();
    const routeRows = page.locator('table tbody tr');
    const routeRowIndex = routes.findIndex((item: { id: number }) => item.id === route.id);
    expect(routeRowIndex, 'The configured route row must be present').toBeGreaterThanOrEqual(0);
    const routeRow = routeRows.nth(routeRowIndex);
    await expect(routeRow).toContainText('2 ngày');
    await expect(routeRow).toContainText('Đang áp dụng');
    await routeRow.getByRole('button', { name: 'Sửa' }).click();
    const dialog = page.getByRole('dialog');
    const hubSelects = dialog.getByRole('combobox');
    const footer = dialog.locator('[data-slot="dialog-footer"]');
    await expect(hubSelects).toHaveCount(2);
    const [dialogBox, selectBox, footerBox] = await Promise.all([
      dialog.boundingBox(),
      hubSelects.first().boundingBox(),
      footer.boundingBox()
    ]);
    expect(dialogBox).toBeTruthy();
    expect(selectBox?.width).toBeGreaterThan(dialogBox!.width * 0.85);
    expect(footerBox).toBeTruthy();
    expect(footerBox!.x).toBeGreaterThanOrEqual(dialogBox!.x - 1);
    expect(footerBox!.x + footerBox!.width).toBeLessThanOrEqual(
      dialogBox!.x + dialogBox!.width + 1
    );
    await expect(dialog).toHaveCSS('opacity', '1');
    await page.screenshot({
      path: testInfo.outputPath('hub-transit-route-config-verified.png'),
      fullPage: true
    });
    await page.getByLabel('Số ngày vận chuyển').fill('3');
    await page.getByRole('button', { name: 'Lưu cấu hình' }).click();
    await expect(routeRow).toContainText('3 ngày');
    await routeRow.getByRole('button', { name: 'Ngừng áp dụng' }).click();
    await expect(routeRow).toContainText('Ngừng áp dụng');
  } finally {
    const restoreResponse = await request.patch(`${API_URL}/hub-transit-routes/${route.id}`, {
      headers,
      data: originalRoute,
      timeout: 15_000
    });
    expect(restoreResponse.ok()).toBeTruthy();
  }
});

test('HCM dispatch on Dec 2 shows each Hub ETA from its route config', async ({
  page,
  request
}, testInfo) => {
  test.setTimeout(90_000);
  const [hcmToken, hynToken, dadToken, adminToken] = await Promise.all([
    getToken(request, USER_WAREHOUSE_HCM),
    getToken(request, USER_WAREHOUSE_HYN),
    getToken(request, USER_WAREHOUSE_DAD),
    getToken(request, USER_ADMIN)
  ]);
  const adminHeaders = { Authorization: `Bearer ${adminToken}` };
  const hcmHeaders = { Authorization: `Bearer ${hcmToken}` };
  const hynHeaders = { Authorization: `Bearer ${hynToken}` };
  const dadHeaders = { Authorization: `Bearer ${dadToken}` };
  const hubsResponse = await request.get(`${API_URL}/hubs?limit=100`, {
    headers: adminHeaders,
    timeout: 15_000
  });
  expect(hubsResponse.ok()).toBeTruthy();
  const hubsJson = await hubsResponse.json();
  const hubs = hubsJson?.data?.data ?? hubsJson?.data ?? [];
  const origin = hubs.find((hub: { name: string }) => hub.name === 'Andromeda Hub - HCM');
  const hyn = hubs.find((hub: { name: string }) => hub.name === 'Polaris Hub - Hưng Yên');
  const dad = hubs.find((hub: { name: string }) => hub.name === 'Magellan Hub - Đà Nẵng');
  expect(origin).toBeTruthy();
  expect(hyn).toBeTruthy();
  expect(dad).toBeTruthy();

  const routesResponse = await request.get(`${API_URL}/hub-transit-routes`, {
    headers: adminHeaders,
    timeout: 15_000
  });
  expect(routesResponse.ok()).toBeTruthy();
  const routesJson = await routesResponse.json();
  const existingRoutes = routesJson?.data ?? [];
  const configureRoute = async (destinationHubId: number, transitDays: number) => {
    const existing = existingRoutes.find(
      (route: { originHubId: number; destinationHubId: number }) =>
        route.originHubId === origin.id && route.destinationHubId === destinationHubId
    );
    const response = existing
      ? await request.patch(`${API_URL}/hub-transit-routes/${existing.id}`, {
          headers: adminHeaders,
          data: { transitDays, isActive: true },
          timeout: 15_000
        })
      : await request.post(`${API_URL}/hub-transit-routes`, {
          headers: adminHeaders,
          data: { originHubId: origin.id, destinationHubId, transitDays },
          timeout: 15_000
        });
    expect(response.ok()).toBeTruthy();
    const json = await response.json();
    return { id: (json?.data ?? json).id, existing };
  };
  const routeConfigs = [await configureRoute(dad.id, 1), await configureRoute(hyn.id, 2)];

  const unique = Date.now().toString().slice(-8);
  let orderIds: number[] = [];
  let tripCode: string | null = null;
  let confirmed = false;
  try {
    const intake = await request.post(`${API_URL}/warehouse/inbound/batch-create`, {
      headers: hcmHeaders,
      timeout: 15_000,
      data: {
        licensePlate: `51C-${unique}`,
        driverName: 'Tài xế kiểm thử ETA',
        receiveDate: '2026-12-02',
        items: [
          {
            orderCode: `E2E-HUB-ETA-HYN-${unique}`,
            goodsDescription: 'Kiện kiểm thử ngày đến Hub',
            totalQuantity: 1,
            totalWeight: 1,
            totalVolume: 0.1,
            pickupAddress: 'Andromeda Hub - HCM',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên',
            initialStatus: 'INBOUND'
          },
          {
            orderCode: `E2E-HUB-ETA-DAD-${unique}`,
            goodsDescription: 'Kiện kiểm thử ngày đến Đà Nẵng',
            totalQuantity: 1,
            totalWeight: 1,
            totalVolume: 0.1,
            pickupAddress: 'Andromeda Hub - HCM',
            deliveryAddress: 'Magellan Hub - Đà Nẵng',
            province: 'Đà Nẵng',
            initialStatus: 'INBOUND'
          }
        ]
      }
    });
    expect(intake.ok()).toBeTruthy();
    const intakeJson = await intake.json();
    const intakeData = intakeJson?.data ?? intakeJson;
    const intakeOrders = intakeData?.orders ?? intakeData?.items ?? [];
    orderIds = intakeOrders.map((item: { id: number }) => Number(item.id));
    expect(orderIds).toHaveLength(2);

    const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
      headers: hcmHeaders,
      timeout: 15_000,
      data: {
        orderIds,
        items: [
          {
            orderId: orderIds[0],
            quantityToExport: 1,
            destinationHubId: hyn.id,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên'
          },
          {
            orderId: orderIds[1],
            quantityToExport: 1,
            destinationHubId: dad.id,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Magellan Hub - Đà Nẵng',
            province: 'Đà Nẵng'
          }
        ],
        mode: 'CUSTOMER',
        licensePlate: `51H-ETA-${unique}`,
        driverName: 'Tài xế kiểm thử ETA'
      }
    });
    expect(draft.ok()).toBeTruthy();
    const draftJson = await draft.json();
    tripCode = (draftJson?.data ?? draftJson)?.tripCode ?? null;
    expect(tripCode).toMatch(/^SD\d+$/);

    const confirm = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
      headers: hcmHeaders,
      timeout: 15_000,
      data: {
        draftTripCode: tripCode,
        mode: 'CUSTOMER',
        dispatchDate: '2026-12-02',
        licensePlate: `51H-ETA-${unique}`,
        driverName: 'Tài xế kiểm thử ETA',
        items: [
          {
            orderId: orderIds[0],
            quantityToExport: 1,
            destinationHubId: hyn.id,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên'
          },
          {
            orderId: orderIds[1],
            quantityToExport: 1,
            destinationHubId: dad.id,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Magellan Hub - Đà Nẵng',
            province: 'Đà Nẵng'
          }
        ]
      }
    });
    expect(confirm.ok(), `Confirm HCM dispatch returned ${confirm.status()}`).toBeTruthy();
    confirmed = true;

    const inbound = await request.get(
      `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
      { headers: hynHeaders, timeout: 15_000 }
    );
    expect(inbound.ok()).toBeTruthy();
    const inboundJson = await inbound.json();
    const inboundRows = inboundJson?.data ?? inboundJson;
    const trip = (Array.isArray(inboundRows) ? inboundRows : []).find(
      (row: { tripCode: string }) => row.tripCode === tripCode
    );
    expect(trip, 'Hub Hưng Yên must receive a real pending transfer row').toBeTruthy();
    expect(trip.estimatedArrivalDate).toBe('2026-12-04');
    const dadInbound = await request.get(
      `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
      { headers: dadHeaders, timeout: 15_000 }
    );
    expect(dadInbound.ok()).toBeTruthy();
    const dadJson = await dadInbound.json();
    const dadRows = dadJson?.data ?? dadJson;
    const dadTrip = (Array.isArray(dadRows) ? dadRows : []).find(
      (row: { tripCode: string }) => row.tripCode === tripCode
    );
    expect(dadTrip, 'Hub Đà Nẵng must receive the same real pending transfer row').toBeTruthy();
    expect(dadTrip.estimatedArrivalDate).toBe('2026-12-03');

    const updateDurationAfterDispatch = await request.patch(
      `${API_URL}/hub-transit-routes/${routeConfigs[1].id}`,
      { headers: adminHeaders, data: { transitDays: 4 }, timeout: 15_000 }
    );
    expect(updateDurationAfterDispatch.ok()).toBeTruthy();
    const afterConfigEdit = await request.get(
      `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
      { headers: hynHeaders, timeout: 15_000 }
    );
    expect(afterConfigEdit.ok()).toBeTruthy();
    const afterConfigJson = await afterConfigEdit.json();
    const afterConfigRows = afterConfigJson?.data ?? afterConfigJson;
    const snapshottedTrip = (Array.isArray(afterConfigRows) ? afterConfigRows : []).find(
      (row: { tripCode: string }) => row.tripCode === tripCode
    );
    expect(snapshottedTrip.estimatedArrivalDate).toBe('2026-12-04');

    await loginAs(page, USER_WAREHOUSE_HYN, FRONTEND_URL);
    await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
      waitUntil: 'domcontentloaded'
    });
    const search = page.getByPlaceholder('Tìm mã chuyến, xe, tài xế, mã đơn...');
    await expect(search).toBeVisible();
    await search.fill(tripCode!);
    await search.press('Enter');
    const row = page.locator('table tbody tr').filter({ hasText: tripCode! });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    await expect(row).toContainText('04/12/2026');
    await page.screenshot({
      path: testInfo.outputPath('hcm-hyn-eta-2026-12-04-verified.png'),
      fullPage: true
    });
  } finally {
    if (tripCode && confirmed) {
      const rollback = await request.post(
        `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`,
        {
          headers: adminHeaders,
          timeout: 15_000,
          data: { reason: 'Dọn dữ liệu E2E ETA tuyến HCM - Hưng Yên' }
        }
      );
      expect(rollback.ok()).toBeTruthy();
    } else if (tripCode) {
      const removeDraft = await request.delete(
        `${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(tripCode)}`,
        { headers: hcmHeaders, timeout: 15_000 }
      );
      expect(removeDraft.ok()).toBeTruthy();
    }
    for (const orderId of orderIds) {
      const removeOrder = await request.delete(`${API_URL}/orders/${orderId}`, {
        headers: adminHeaders,
        timeout: 15_000
      });
      expect(removeOrder.status() === 204 || removeOrder.ok()).toBeTruthy();
    }
    for (const route of routeConfigs) {
      const cleanupRoute = await request.patch(`${API_URL}/hub-transit-routes/${route.id}`, {
        headers: adminHeaders,
        data: route.existing
          ? { transitDays: route.existing.transitDays, isActive: route.existing.isActive }
          : { isActive: false },
        timeout: 15_000
      });
      expect(cleanupRoute.ok()).toBeTruthy();
    }
  }
});
