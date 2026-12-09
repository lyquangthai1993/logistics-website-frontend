import { queryOptions } from '@tanstack/react-query';
import { getHubTransitRoutes } from './service';

export const hubTransitRouteKeys = {
  all: ['hub-transit-routes'] as const
};

export const hubTransitRoutesQueryOptions = () =>
  queryOptions({
    queryKey: hubTransitRouteKeys.all,
    queryFn: getHubTransitRoutes
  });
