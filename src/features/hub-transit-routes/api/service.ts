import { apiClient } from '@/lib/api-client';
import type { ApiResponse } from '@/lib/api-error';
import type {
  HubTransitRouteConfig,
  HubTransitRoutePayload,
  UpdateHubTransitRoutePayload
} from './types';

export async function getHubTransitRoutes(): Promise<HubTransitRouteConfig[]> {
  const response = await apiClient.get<ApiResponse<HubTransitRouteConfig[]>>(
    '/api/v1/hub-transit-routes'
  );
  return response.data.data;
}

export async function createHubTransitRoute(
  payload: HubTransitRoutePayload
): Promise<HubTransitRouteConfig> {
  const response = await apiClient.post<ApiResponse<HubTransitRouteConfig>>(
    '/api/v1/hub-transit-routes',
    payload
  );
  return response.data.data;
}

export async function updateHubTransitRoute(
  id: number,
  payload: UpdateHubTransitRoutePayload
): Promise<HubTransitRouteConfig> {
  const response = await apiClient.patch<ApiResponse<HubTransitRouteConfig>>(
    `/api/v1/hub-transit-routes/${id}`,
    payload
  );
  return response.data.data;
}

export async function deleteHubTransitRoute(id: number): Promise<void> {
  await apiClient.delete(`/api/v1/hub-transit-routes/${id}`);
}
