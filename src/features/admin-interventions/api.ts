import { apiClient } from '@/lib/api-client';

export type InterventionType = 'ORDER' | 'TRIP' | 'INVENTORY_TRANSACTION';
export type InterventionResult = {
  id: number;
  type: InterventionType;
  code: string;
  title: string;
  subtitle: string | null;
  status: string;
  deleted: boolean;
  updatedAt: string;
};

function unwrap<T>(response: { data: unknown }): T {
  const payload = response.data as { data?: T } | T;
  return (payload && typeof payload === 'object' && 'data' in payload
    ? (payload as { data: T }).data
    : payload) as T;
}

const root = '/api/v1/admin/interventions';

export async function searchInterventions(type: InterventionType, q: string) {
  return unwrap<InterventionResult[]>(
    await apiClient.get(`${root}/search`, { params: { type, q } })
  );
}

export async function getIntervention(type: InterventionType, id: number) {
  return unwrap<any>(await apiClient.get(`${root}/${type}/${id}`));
}

export async function getInterventionAudit(type: InterventionType, id: number) {
  return unwrap<any[]>(await apiClient.get(`${root}/${type}/${id}/audit`));
}

export async function previewIntervention(
  type: InterventionType,
  id: number,
  body: { action: string; reason: string; changes?: Record<string, unknown> }
) {
  return unwrap<any>(await apiClient.post(`${root}/${type}/${id}/preview`, body));
}

export async function updateOrderFields(id: number, body: Record<string, unknown>) {
  return unwrap<any>(await apiClient.patch(`${root}/orders/${id}/fields`, body));
}

export async function updateTripFields(id: number, body: Record<string, unknown>) {
  return unwrap<any>(await apiClient.patch(`${root}/trips/${id}/fields`, body));
}

export async function updateTransactionFields(id: number, body: Record<string, unknown>) {
  return unwrap<any>(await apiClient.patch(`${root}/inventory-transactions/${id}`, body));
}

export async function transitionStatus(type: 'ORDER' | 'TRIP', id: number, body: Record<string, unknown>) {
  return unwrap<any>(await apiClient.post(`${root}/${type === 'ORDER' ? 'orders' : 'trips'}/${id}/status-transition`, body));
}

export async function forceSetStatus(type: 'ORDER' | 'TRIP', id: number, body: Record<string, unknown>) {
  return unwrap<any>(await apiClient.post(`${root}/${type === 'ORDER' ? 'orders' : 'trips'}/${id}/status-force-set`, body));
}

export async function deleteTransaction(id: number, reason: string) {
  return unwrap<any>(await apiClient.delete(`${root}/inventory-transactions/${id}`, { data: { reason } }));
}

export async function restoreTransaction(id: number, reason: string) {
  return unwrap<any>(await apiClient.post(`${root}/inventory-transactions/${id}/restore`, { reason }));
}
