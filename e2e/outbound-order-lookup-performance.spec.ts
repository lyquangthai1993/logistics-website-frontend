import { expect, test } from "@playwright/test";
import { USER_WAREHOUSE_HYN } from "./helpers/auth";

const API_BASE = process.env.API_URL || "http://localhost:4001/api/v1";

test("outbound lookup resolves exact order codes and batches the request", async ({
  request,
}) => {
  const login = await request.post(`${API_BASE}/auth/email/login`, {
    data: {
      email: USER_WAREHOUSE_HYN.email,
      password: USER_WAREHOUSE_HYN.password,
    },
  });
  expect(login.status()).toBe(200);
  const loginBody = await login.json();
  const token = loginBody.data?.token || loginBody.token;
  expect(token).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };

  // Obtain a real order code from this hub, whether or not it currently has outbound stock.
  const candidatesResponse = await request.get(
    `${API_BASE}/warehouse/orders?page=1&limit=20`,
    { headers },
  );
  expect(candidatesResponse.status()).toBe(200);
  const candidatesBody = await candidatesResponse.json();
  const candidatesPayload = candidatesBody.data ?? candidatesBody;
  const candidate = candidatesPayload.data?.[0] ?? candidatesPayload[0];
  expect(
    candidate?.orderCode,
    "Expected an order visible to the Hưng Yên hub",
  ).toBeTruthy();

  const code = String(candidate.orderCode).trim().toUpperCase();
  const timings: number[] = [];
  let result: any;
  for (let index = 0; index < 5; index++) {
    const startedAt = performance.now();
    const response = await request.get(
      `${API_BASE}/warehouse/orders?flow=OUTBOUND_LOOKUP&lookupCodes=${encodeURIComponent(`${code},NO_MATCH_${index}`)}`,
      { headers },
    );
    timings.push(Math.round(performance.now() - startedAt));
    expect(response.status()).toBe(200);
    const body = await response.json();
    const payload = body.data ?? body;
    const orders = payload.data ?? payload;
    expect(Array.isArray(orders)).toBe(true);
    const returnedCodes = orders.map((order: any) =>
      String(order.orderCode).trim().toUpperCase(),
    );
    expect(returnedCodes.length).toBeLessThanOrEqual(1);
    expect(
      returnedCodes.every((returnedCode: string) => returnedCode === code),
    ).toBe(true);
    result = orders[0] ?? null;
  }

  const sorted = [...timings].sort((a, b) => a - b);
  console.log(
    `[outbound lookup] ${code}; batch size=2; response ms=${timings.join(",")}; p50=${sorted[2]}`,
  );
  if (result) {
    expect(result.id).toBeTruthy();
    expect(Number.isFinite(Number(result.remainingQuantity))).toBe(true);
  }
});
