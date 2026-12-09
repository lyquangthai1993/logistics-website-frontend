import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createHubTransitRoute, deleteHubTransitRoute, updateHubTransitRoute } from './service';
import { hubTransitRouteKeys } from './queries';

export function useCreateHubTransitRouteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createHubTransitRoute,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hubTransitRouteKeys.all })
  });
}

export function useUpdateHubTransitRouteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload
    }: {
      id: number;
      payload: Parameters<typeof updateHubTransitRoute>[1];
    }) => updateHubTransitRoute(id, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hubTransitRouteKeys.all })
  });
}

export function useDeleteHubTransitRouteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteHubTransitRoute,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hubTransitRouteKeys.all })
  });
}
