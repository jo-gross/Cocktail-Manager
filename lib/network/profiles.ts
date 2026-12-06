/**
 * Operator profiles of bar devices (browser): the management of a bar's profiles (managers) and the own profile of a
 * member ("Mein Bar-Profil"). See docs/DEVICES.md "Operators".
 */
import { apiV1Fetch, apiV1Mutate } from './apiV1';
import type { OwnProfileDto, OwnProfileUpdateInput, ProfileCreateInput, ProfileDto, ProfileUpdateInput } from '@lib/schemas/profiles';

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/profiles`;

export function listProfiles(workspaceId: string): Promise<ProfileDto[]> {
  return apiV1Fetch<ProfileDto[]>(base(workspaceId), { cache: 'no-store' });
}

export function createProfile(workspaceId: string, body: ProfileCreateInput): Promise<ProfileDto> {
  return apiV1Mutate<ProfileDto>(base(workspaceId), 'POST', body);
}

export function updateProfile(workspaceId: string, profileId: string, body: ProfileUpdateInput): Promise<ProfileDto> {
  return apiV1Mutate<ProfileDto>(`${base(workspaceId)}/${profileId}`, 'PATCH', body);
}

export function archiveProfile(workspaceId: string, profileId: string): Promise<{ count: number }> {
  return apiV1Mutate<{ count: number }>(`${base(workspaceId)}/${profileId}`, 'DELETE');
}

export function resetProfilePin(workspaceId: string, profileId: string, pin: string): Promise<ProfileDto> {
  return apiV1Mutate<ProfileDto>(`${base(workspaceId)}/${profileId}/reset-pin`, 'POST', { pin });
}

export function unlockProfile(workspaceId: string, profileId: string): Promise<ProfileDto> {
  return apiV1Mutate<ProfileDto>(`${base(workspaceId)}/${profileId}/unlock`, 'POST');
}

export function getOwnProfile(workspaceId: string): Promise<OwnProfileDto> {
  return apiV1Fetch<OwnProfileDto>(`${base(workspaceId)}/me`, { cache: 'no-store' });
}

export function setOwnProfile(workspaceId: string, body: OwnProfileUpdateInput): Promise<OwnProfileDto> {
  return apiV1Mutate<OwnProfileDto>(`${base(workspaceId)}/me`, 'PUT', body);
}

export function removeOwnProfile(workspaceId: string): Promise<{ count: number }> {
  return apiV1Mutate<{ count: number }>(`${base(workspaceId)}/me`, 'DELETE');
}
