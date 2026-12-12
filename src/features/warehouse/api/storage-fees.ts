import { apiClient } from '@/lib/api-client';
import type { ApiResponse } from '@/lib/api-error';

export type StorageFeeReportRow = {
  orderId: number;
  orderCode: string;
  goodsDescription: string | null;
  lotKey: string;
  inboundDate: string;
  inboundInvoiceCode: string | null;
  receivedWeightKg: string;
  exportedWeightKg: string;
  remainingWeightKg: string;
  receivedQuantity: string;
  storedDays: number;
  selectedStoredDays: number;
  billableDays: number;
  selectedBillableDays: number;
  rateSummary: string;
  freeDaysSummary: string;
  feeVnd: number;
  qualityStatus: 'OK' | 'NEEDS_RECONCILIATION';
  warning: string | null;
};

export type StorageFeeReport = {
  hub: { id: number; code: string; name: string };
  period: { fromDate: string; toDate: string };
  summary: {
    totalFeeVnd: number;
    currentStockKg: string;
    lotCount: number;
    warningCount: number;
  };
  rows: StorageFeeReportRow[];
  dailyCharges: Array<{
    orderId: number;
    orderCode: string;
    lotKey: string;
    inboundDate: string;
    chargeDate: string;
    weightKg: string;
    feePerTonDay: string;
    freeDays: number;
    lotAgeDays: number;
    exactFeeVnd: string;
  }>;
  outboundAllocations: Array<{
    orderId: number;
    orderCode: string;
    lotKey: string;
    inboundDate: string;
    outboundTransactionId: number;
    outboundDate: string;
    outboundType: 'OUTBOUND' | 'TRANSFER' | 'ADJUSTMENT';
    invoiceCode: string | null;
    tripCode: string | null;
    allocatedWeightKg: string;
  }>;
  warnings: Array<{ orderId: number; orderCode: string; message: string }>;
  pagination: { page: number; limit: number; total: number; pageCount: number } | null;
  calculatedAt: string;
  dataMode: string;
};

export type StorageFeeReportQuery = {
  hubId?: string;
  fromDate: string;
  toDate: string;
  search?: string;
  page?: number;
  limit?: number;
};

function unwrap<T>(response: { data: ApiResponse<T> | T }): T {
  const body: any = response.data;
  return body?.data ?? body;
}

export async function getStorageFeeReport(query: StorageFeeReportQuery, all = false) {
  const response = await apiClient.get<ApiResponse<StorageFeeReport>>(
    `/api/v1/warehouse/storage-fees/${all ? 'export' : 'report'}`,
    { params: query }
  );
  return unwrap(response);
}

export type StorageFeeConfiguration = {
  hub: { id: number; code: string; name: string };
  activated: boolean;
  activation: null | {
    activationDate: string;
    openingOrderCount: number;
    openingQuantity: string;
    openingWeightKg: string;
    activatedAt: string;
    activatedByUserId: number | null;
    exceptionCount?: number;
    exceptions?: Array<{ orderId: number; orderCode: string; message: string }>;
  };
  versions: Array<{
    id: number;
    feePerTonDay: string;
    freeDays: number;
    fromDate: string;
    toDate: string | null;
    effectiveFrom?: string;
    changedByUserId: number | null;
    changedByName: string | null;
    source: string;
    createdAt: string;
  }>;
};

export async function getStorageFeeConfiguration(hubId: string) {
  const response = await apiClient.get<ApiResponse<StorageFeeConfiguration>>(
    '/api/v1/warehouse/storage-fees/config',
    { params: { hubId } }
  );
  return unwrap(response);
}

export async function saveStorageFeeConfiguration(
  hubId: string,
  value: {
    feePerTonDay: string;
    freeDays: number;
    fromDate: string;
    toDate: string | null;
  }
) {
  const response = await apiClient.post<ApiResponse<StorageFeeConfiguration['versions'][number]>>(
    `/api/v1/warehouse/storage-fees/config/${hubId}`,
    value
  );
  return unwrap(response);
}

export async function updateStorageFeeConfigurationPeriod(
  hubId: string,
  configId: number,
  toDate: string | null
) {
  const response = await apiClient.patch<
    ApiResponse<{ id: number; hubId: number; fromDate: string; toDate: string | null }>
  >(`/api/v1/warehouse/storage-fees/config/${hubId}/${configId}/period`, { toDate });
  return unwrap(response);
}

export async function activateStorageFeeHub(hubId: string) {
  const response = await apiClient.post<ApiResponse<StorageFeeConfiguration['activation']>>(
    `/api/v1/warehouse/storage-fees/hubs/${hubId}/activate`
  );
  return unwrap(response);
}

export async function getActiveHubs() {
  const response =
    await apiClient.get<ApiResponse<Array<{ id: number; code: string; name: string }>>>(
      '/api/v1/hubs/active'
    );
  const payload = unwrap(response) as any;
  return Array.isArray(payload) ? payload : (payload?.data ?? []);
}
