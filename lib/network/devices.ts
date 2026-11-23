/**
 * Bar devices (browser): the device mode of this browser (`/api/device/*`) and the management of a bar's devices
 * (`/api/v1/workspaces/{id}/devices/**`, managers). See docs/DEVICES.md.
 */
import { apiV1Fetch, apiV1Mutate } from './apiV1';
import type { OwnBookingDto } from '@lib/schemas/statistics';
import type {
  DeviceDto,
  DeviceSessionDto,
  DeviceTemplateInput,
  DeviceUpdateInput,
  PairBrowserResult,
  PairingCodeCreated,
  PairingCodeCreateInput,
  PairingCodeDto,
  RevokeResult,
} from '@lib/schemas/devices';

// ---------------------------------------------------------------------------
// This browser as a device
// ---------------------------------------------------------------------------

/** The device of this browser, or `null` when it is not paired (or no longer: the server then clears the cookie). */
export function fetchDeviceSession(signal?: AbortSignal): Promise<DeviceSessionDto | null> {
  return apiV1Fetch<DeviceSessionDto | null>('/api/device', { cache: 'no-store', signal });
}

/** Pairs this browser with a code; throws `ApiV1RequestError` (`PAIRING_FAILED`, `TOO_MANY_ATTEMPTS`, plan codes). */
export function pairThisDevice(code: string): Promise<{ workspaceId: string }> {
  return apiV1Mutate<{ workspaceId: string }>('/api/device/pair', 'POST', { code });
}

export function unpairThisDevice(): Promise<{ unpaired: boolean }> {
  return apiV1Mutate<{ unpaired: boolean }>('/api/device/unpair', 'POST');
}

/** Bookings of this device (or person) in the current bar day. */
export function fetchOwnBookings(workspaceId: string): Promise<OwnBookingDto[]> {
  return apiV1Fetch<OwnBookingDto[]>(`/api/v1/workspaces/${workspaceId}/statistics/own-bookings`, { cache: 'no-store' });
}

// ---------------------------------------------------------------------------
// Management (managers)
// ---------------------------------------------------------------------------

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/devices`;

export function listDevices(workspaceId: string): Promise<DeviceDto[]> {
  return apiV1Fetch<DeviceDto[]>(base(workspaceId), { cache: 'no-store' });
}

export function updateDevice(workspaceId: string, deviceId: string, body: DeviceUpdateInput): Promise<DeviceDto> {
  return apiV1Mutate<DeviceDto>(`${base(workspaceId)}/${deviceId}`, 'PATCH', body);
}

export function revokeDevice(workspaceId: string, deviceId: string): Promise<RevokeResult> {
  return apiV1Mutate<RevokeResult>(`${base(workspaceId)}/${deviceId}`, 'DELETE');
}

export function revokeAllDevices(workspaceId: string): Promise<RevokeResult> {
  return apiV1Mutate<RevokeResult>(`${base(workspaceId)}/revoke-all`, 'POST');
}

export function listPairingCodes(workspaceId: string): Promise<PairingCodeDto[]> {
  return apiV1Fetch<PairingCodeDto[]>(`${base(workspaceId)}/pairing-codes`, { cache: 'no-store' });
}

export function createPairingCode(workspaceId: string, body: PairingCodeCreateInput): Promise<PairingCodeCreated> {
  return apiV1Mutate<PairingCodeCreated>(`${base(workspaceId)}/pairing-codes`, 'POST', body);
}

export function revokePairingCode(workspaceId: string, codeId: string): Promise<RevokeResult> {
  return apiV1Mutate<RevokeResult>(`${base(workspaceId)}/pairing-codes/${codeId}`, 'DELETE');
}

/** "Dieses Gerät einrichten": pairs this browser; the caller signs the personal session out afterwards. */
export function pairThisBrowser(workspaceId: string, device: DeviceTemplateInput): Promise<PairBrowserResult> {
  return apiV1Mutate<PairBrowserResult>(`${base(workspaceId)}/pair-browser`, 'POST', { device });
}
