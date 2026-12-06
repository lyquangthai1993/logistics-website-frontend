import { test, expect } from '@playwright/test';
import { TEST_USERS, loginAs } from './helpers/auth';

const normalizedApiV1 = process.env.API_URL || 'http://localhost:4001/api/v1';

async function getAuthToken(email: string, password = 'secret'): Promise<string> {
  const res = await fetch(`${normalizedApiV1}/auth/email/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await res.json();
  return data?.data?.token ?? data?.token ?? '';
}

test.describe('[Feedback 09/11] Super Admin Reports Cutoff 06:00 & Warehouse Orders Quick Totals', () => {
  test('1. Backend API: Cutoff window runs from 06:00 D-1 to 05:59 D', async () => {
    const superAdmin = TEST_USERS.find((u) => u.role === 'SUPER_ADMIN')!;
    const adminToken = await getAuthToken(superAdmin.email, superAdmin.password);
    expect(adminToken.length).toBeGreaterThan(10);

    const res = await fetch(
      `${normalizedApiV1}/admin/reports/operational?fromDate=2026-11-01&toDate=2026-11-03&direction=INBOUND`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
        signal: AbortSignal.timeout(15000)
      }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const data = body.data ?? body;

    expect(data.filter.cutoffRule).toContain('06:00');
    expect(data.filter.cutoffRule).toContain('05:59');

    const dayNov02 = data.dailySeries.find((d: any) => d.reportDate === '2026-11-02');
    expect(dayNov02).toBeDefined();
    expect(dayNov02.windowLabel).toBe('06:00 02/11/2026 → 05:59 03/11/2026');
  });

  test('2. Super Admin Reports UI: keep sync and lock report scope to HCM', async ({ page }) => {
    await page.route('**/api/v1/hubs?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            { id: 1, code: 'HUB-HCM-01', name: 'Andromeda Hub - HCM', city: 'TP. Hồ Chí Minh', level: 1 },
            { id: 2, code: 'HUB-HYN-02', name: 'Polaris Hub - Hưng Yên', city: 'Hưng Yên', level: 1 },
            { id: 3, code: 'HUB-DAD-01', name: 'Magellan Hub - Đà Nẵng', city: 'Đà Nẵng', level: 1 }
          ]
        })
      })
    );
    const superAdmin = TEST_USERS.find((u) => u.role === 'SUPER_ADMIN')!;
    await loginAs(page, superAdmin, process.env.PLAYWRIGHT_BASE_URL);

    await page.goto('/dashboard/admin/reports');
    await page.waitForLoadState('domcontentloaded');

    // 1. Banner quy chuẩn chốt sổ không còn hiển thị trên trang báo cáo.
    await expect(page.getByTestId('cron-cutoff-rule-banner')).toHaveCount(0);

    // 2. Kiểm tra slot drilldown-table & Widget mã TRIP đã được loại bỏ
    await expect(page.getByTestId('tab-confirmed-trips')).toHaveCount(0);

    // 3. Kiểm tra bộ chọn tiêu chí Nhập / Xuất
    await expect(page.getByTestId('report-sync-cron-btn')).toBeVisible();
    await expect(page.getByTestId('report-goto-daily-trips-btn')).toHaveCount(0);
    await expect(page.getByTestId('report-goto-cronjobs-btn')).toHaveCount(0);
    await expect(page.getByTestId('report-export-excel-btn')).toBeVisible();
    await expect(page.getByTestId('report-direction-toggle')).toBeVisible();
    await expect(page.getByTestId('direction-inbound-btn')).toBeVisible();
    await expect(page.getByTestId('direction-outbound-btn')).toBeVisible();
    await expect(page.getByTestId('direction-inbound-btn')).toHaveClass(/bg-blue-600/);
    await page.getByTestId('direction-outbound-btn').click();
    await expect(page.getByTestId('direction-outbound-btn')).toHaveClass(/bg-emerald-600/);
    await page.getByTestId('direction-inbound-btn').click();

    const hubSelector = page.getByTestId('warehouse-hub-filter-select');
    await expect(hubSelector).toContainText('Andromeda Hub - HCM', { timeout: 15000 });
    await hubSelector.click();
    await expect(page.getByTestId('warehouse-hub-filter-item-all')).toHaveCount(0);
    await expect(
      page.locator('button[data-testid^="warehouse-hub-filter-item-"][disabled]')
    ).toHaveCount(1);
    await expect(
      page.locator('button[data-testid^="warehouse-hub-filter-item-"]:not([disabled])')
    ).toHaveCount(2);
    await expect(
      page
        .locator('button[data-testid^="warehouse-hub-filter-item-"]')
        .filter({ hasText: 'Andromeda Hub - HCM' })
    ).toBeEnabled();
    await expect(
      page
        .locator('button[data-testid^="warehouse-hub-filter-item-"]')
        .filter({ hasText: 'Polaris Hub - Hưng Yên' })
    ).toBeEnabled();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('kpi-total-trips')).toHaveText(/^\d[\d.,]*$/);
    await expect(page.getByText(/Xe nhập kho/i).first()).toBeVisible();
    await expect(page.getByText(/Xe xuất kho/i).first()).toBeVisible();
    const tripOverviewCard = page.getByTestId('trip-overview-card');
    const productionKpiCard = page.getByTestId('kpi-card-cbm');
    await expect(tripOverviewCard).toBeVisible();
    await expect(productionKpiCard).toBeVisible();

    // The responsive summary layout may place these cards side-by-side or stacked.
    // Assert the invariant that matters: both cards occupy the summary area without
    // overlapping, instead of requiring one specific row order.
    const tripBox = await tripOverviewCard.boundingBox();
    const productionKpiBox = await productionKpiCard.boundingBox();
    expect(tripBox).not.toBeNull();
    expect(productionKpiBox).not.toBeNull();
    const cardsDoNotOverlap =
      tripBox!.x + tripBox!.width <= productionKpiBox!.x ||
      productionKpiBox!.x + productionKpiBox!.width <= tripBox!.x ||
      tripBox!.y + tripBox!.height <= productionKpiBox!.y ||
      productionKpiBox!.y + productionKpiBox!.height <= tripBox!.y;
    expect(cardsDoNotOverlap).toBe(true);

    // 4. Kiểm tra dòng TỔNG SẢN LƯỢNG / TRUNG BÌNH trùng lặp bên dưới biểu đồ cột đã được gỡ bỏ
    await expect(page.getByTestId('slide-2-summary-footer')).toHaveCount(0);

    // 5. Kiểm tra bấm vào 2 thẻ KPI (CBM và Số Tấn) để chuyển đổi biểu đồ tương ứng
    const cbmCard = page.getByTestId('kpi-card-cbm');
    const tonsCard = page.getByTestId('kpi-card-tons');
    const metricLabel = page.getByTestId('slide-2-chart-metric-label');

    await expect(cbmCard).toBeVisible();
    await expect(tonsCard).toBeVisible();
    await expect(metricLabel).toHaveText('CBM');
    await expect(cbmCard).toHaveAttribute('aria-pressed', 'true');

    // Bấm vào thẻ Tổng sản lượng tấn (Số Tấn) -> Biểu đồ chuyển sang SỐ TẤN
    await tonsCard.click();
    await expect(metricLabel).toHaveText('SỐ TẤN');
    await expect(tonsCard).toHaveAttribute('aria-pressed', 'true');
    await expect(cbmCard).toHaveAttribute('aria-pressed', 'false');

    // Chụp ảnh bằng chứng biểu đồ theo Số Tấn
    await page.screenshot({
      path: 'test-results/admin-reports-tons-chart-selected.png',
      fullPage: false
    });

    // Bấm lại vào thẻ Tổng sản lượng khối (CBM) -> Biểu đồ chuyển về CBM
    await cbmCard.click();
    await expect(metricLabel).toHaveText('CBM');
    await expect(cbmCard).toHaveAttribute('aria-pressed', 'true');

    // Chụp ảnh bằng chứng
    await page.screenshot({
      path: 'test-results/admin-reports-cutoff-and-separated-buttons.png',
      fullPage: false
    });
  });

  test('3. Warehouse Orders UI: 3 Quick Metric boxes (Số lượng, Số kg, CBM) & Hub Filter for Super Admin', async ({
    page
  }) => {
    const superAdmin = TEST_USERS.find((u) => u.role === 'SUPER_ADMIN')!;
    await loginAs(page, superAdmin, process.env.PLAYWRIGHT_BASE_URL);

    await page.goto('/dashboard/warehouse/orders');
    await page.waitForLoadState('domcontentloaded');

    // 1. Kiểm tra Hub Filter xuất hiện ngay ở Page Header
    const headerHubFilter = page.getByTestId('admin-header-hub-filter');
    await expect(headerHubFilter).toBeVisible({ timeout: 15000 });

    // 2. Kiểm tra 3 ô tính tổng (Số lượng, Số kg, CBM)
    const metricsBoxes = page.getByTestId('admin-orders-metrics-boxes');
    await expect(metricsBoxes).toBeVisible({ timeout: 15000 });

    const qtyBox = page.getByTestId('admin-metric-quantity');
    const weightBox = page.getByTestId('admin-metric-weight');
    const volumeBox = page.getByTestId('admin-metric-volume');

    await expect(qtyBox).toBeVisible();
    await expect(weightBox).toBeVisible();
    await expect(volumeBox).toBeVisible();

    // 3. Chuyển sang tab LƯU KHO và chờ số liệu tổng tải xong
    const storedTab = page.getByTestId('warehouse-tab-inbound');
    await storedTab.click();
    await expect(qtyBox).toHaveText(/^\d/, { timeout: 15000 });
    await expect(weightBox).toHaveText(/^\d/, { timeout: 15000 });
    await expect(volumeBox).toHaveText(/^\d/, { timeout: 15000 });

    // Đảm bảo chỉ hiển thị con số tổng gọn gàng, không lặp lại chữ tiêu đề cột
    const qtyText = (await qtyBox.innerText()).trim();
    const weightText = (await weightBox.innerText()).trim();
    const volumeText = (await volumeBox.innerText()).trim();

    expect(qtyText).not.toContain('SỐ LƯỢNG');
    expect(weightText).not.toContain('SỐ KG');
    expect(volumeText).not.toContain('SỐ KHỐI');

    // Chụp ảnh bằng chứng nghiệm thu
    await page.screenshot({
      path: 'test-results/warehouse-orders-admin-quick-totals-and-hub-select.png',
      fullPage: false
    });
  });

  test('4. RBAC Safety: Warehouse Manager sees scoped totals but not the admin Hub selector', async ({
    page
  }) => {
    const managerUser = TEST_USERS.find((u) => u.role === 'WAREHOUSE_MANAGER')!;
    await loginAs(page, managerUser, process.env.PLAYWRIGHT_BASE_URL);

    await page.goto('/dashboard/warehouse/orders');
    await page.waitForLoadState('domcontentloaded');

    // Tổng snapshot là quyền đọc được cấp cho thủ kho; bộ chọn Hub vẫn chỉ dành cho Super Admin.
    await expect(page.getByTestId('admin-orders-metrics-boxes')).toHaveCount(1);
    await expect(page.getByTestId('admin-header-hub-filter')).toHaveCount(0);
  });
});
