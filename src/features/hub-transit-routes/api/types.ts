export interface HubTransitRouteHub {
  id: number;
  code: string;
  name: string;
  city: string;
}

export interface HubTransitRouteConfig {
  id: number;
  originHubId: number;
  destinationHubId: number;
  transitDays: number;
  isActive: boolean;
  originHub: HubTransitRouteHub;
  destinationHub: HubTransitRouteHub;
  createdAt: string;
  updatedAt: string;
}

export interface HubTransitRoutePayload {
  originHubId: number;
  destinationHubId: number;
  transitDays: number;
}

export interface UpdateHubTransitRoutePayload extends Partial<HubTransitRoutePayload> {
  isActive?: boolean;
}
