import { apiV1Fetch, apiV1Mutate } from './apiV1';
import type { DeletionResult } from '@lib/schemas/common';
import type { StationCreateInput, StationDto, StationUpdateInput } from '@lib/schemas/stations';

const base = (workspaceId: string | string[]) => `/api/v1/workspaces/${workspaceId}/stations`;

export function getStations(workspaceId: string | string[], init?: RequestInit): Promise<StationDto[]> {
  return apiV1Fetch<StationDto[]>(base(workspaceId), init);
}

export function createStation(workspaceId: string | string[], body: StationCreateInput): Promise<StationDto> {
  return apiV1Mutate<StationDto>(base(workspaceId), 'POST', body);
}

export function updateStation(workspaceId: string | string[], stationId: string, body: StationUpdateInput): Promise<StationDto> {
  return apiV1Mutate<StationDto>(`${base(workspaceId)}/${stationId}`, 'PATCH', body);
}

export function deleteStation(workspaceId: string | string[], stationId: string): Promise<DeletionResult> {
  return apiV1Mutate<DeletionResult>(`${base(workspaceId)}/${stationId}`, 'DELETE');
}
