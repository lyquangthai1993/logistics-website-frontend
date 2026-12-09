import { expect, test, type APIRequestContext } from '@playwright/test';
import { USER_WAREHOUSE_HCM, USER_WAREHOUSE_HYN } from './helpers/auth';

const API_BASE_URL = process.env.API_URL ?? 'http://localhost:4001/api/v1';

async function loginAndReadToken(
  request: APIRequestContext,
  user: typeof USER_WAREHOUSE_HCM
): Promise<string> {
  const loginResponse = await request.post(`${API_BASE_URL}/auth/email/login`, {
    data: { email: user.username ?? user.email, password: user.password },
    timeout: 15000
  });
  expect(loginResponse.status()).toBe(200);
  const loginBody = await loginResponse.json();
  const loginData = loginBody?.data ?? loginBody;
  const token = loginData?.token ?? loginData?.access_token;
  expect(token).toBeTruthy();
  return token;
}

test('should prevent the receiving hub from deleting an inter-hub transfer draft', async ({
  request
}) => {
  test.setTimeout(90000);
  let hcmToken: string | null = null;
  let hynToken: string | null = null;
  let inboundDraftTripCode: string | null = null;
  let transferTripCode: string | null = null;

  try {
    hcmToken = await loginAndReadToken(request, USER_WAREHOUSE_HCM);
    expect(hcmToken).toBeTruthy();

    const hubsResponse = await request.get(`${API_BASE_URL}/hubs/active`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15000
    });
    expect(hubsResponse.status()).toBe(200);
    const hubsBody = await hubsResponse.json();
    const hubs = hubsBody?.data ?? hubsBody;
    const receivingHub = hubs.find((hub: { name: string }) => hub.name.includes('Hưng Yên'));
    expect(receivingHub?.id).toBeTruthy();

    const uniqueCode = `E2E-TRANSFER-${Date.now()}`;
    const inboundResponse = await request.post(`${API_BASE_URL}/warehouse/inbound/batch-create`, {
      headers: {
        Authorization: `Bearer ${hcmToken}`,
        'Content-Type': 'application/json'
      },
      data: {
        licensePlate: 'E2E-TRANSFER',
        driverName: 'Kiểm thử khóa xóa trip',
        receiveDate: new Date().toISOString().slice(0, 10),
        items: [
          {
            orderCode: uniqueCode,
            goodsDescription: 'Kiểm thử quyền hủy chuyến luân chuyển',
            totalQuantity: 2,
            totalWeight: 10,
            totalVolume: 0.1,
            pickupAddress: 'Andromeda Hub - HCM',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên',
            deliveryMode: 'HUB_L1',
            destinationHubId: receivingHub.id,
            initialStatus: 'DRAFT'
          }
        ]
      },
      timeout: 15000
    });
    expect(inboundResponse.status()).toBe(201);
    const inboundBody = await inboundResponse.json();
    const inboundData = inboundBody?.data ?? inboundBody;
    inboundDraftTripCode = inboundData?.tripCode ?? null;
    const orderId = inboundData?.orders?.[0]?.id ?? inboundData?.items?.[0]?.id;
    expect(inboundDraftTripCode).toBeTruthy();
    expect(orderId).toBeTruthy();

    const transferResponse = await request.post(`${API_BASE_URL}/warehouse/outbound/draft`, {
      headers: {
        Authorization: `Bearer ${hcmToken}`,
        'Content-Type': 'application/json'
      },
      data: {
        mode: 'TRANSFER',
        destinationHubId: receivingHub.id,
        licensePlate: 'E2E-TRANSFER',
        driverName: 'Kiểm thử khóa xóa trip',
        items: [
          {
            orderId,
            quantityToExport: 1,
            deliveryMode: 'HUB_L1',
            destinationHubId: receivingHub.id,
            province: 'Hưng Yên'
          }
        ]
      },
      timeout: 15000
    });
    expect(
      transferResponse.status(),
      await transferResponse.text()
    ).toBe(200);
    const transferBody = await transferResponse.json();
    transferTripCode = (transferBody?.data ?? transferBody)?.tripCode ?? null;
    expect(transferTripCode).toBeTruthy();

    hynToken = await loginAndReadToken(request, USER_WAREHOUSE_HYN);
    expect(hynToken).toBeTruthy();

    const deleteResponse = await request.delete(
      `${API_BASE_URL}/warehouse/inbound/drafts/${encodeURIComponent(transferTripCode!)}`,
      {
        headers: { Authorization: `Bearer ${hynToken}` },
        timeout: 15000
      }
    );
    expect(deleteResponse.status()).toBe(403);
    const deleteBody = await deleteResponse.json();
    expect(deleteBody.message).toBe('trip luân chuyển, không được xóa');
  } finally {
    if (hcmToken && transferTripCode) {
      await request
        .delete(
          `${API_BASE_URL}/warehouse/outbound/drafts/${encodeURIComponent(transferTripCode)}`,
          { headers: { Authorization: `Bearer ${hcmToken}` }, timeout: 10000 }
        )
        .catch(() => null);
    }
    if (hcmToken && inboundDraftTripCode) {
      await request
        .delete(
          `${API_BASE_URL}/warehouse/inbound/drafts/${encodeURIComponent(inboundDraftTripCode)}`,
          { headers: { Authorization: `Bearer ${hcmToken}` }, timeout: 10000 }
        )
        .catch(() => null);
    }
  }
});
