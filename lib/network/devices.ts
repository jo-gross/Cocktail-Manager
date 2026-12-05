/**
 * Bar devices (browser): the device mode of this browser (`/api/device/*`) and the management of a bar's devices
 * (`/api/v1/workspaces/{id}/devices/**`, managers). See docs/DEVICES.md.
 */
import { apiV1Fetch, apiV1Mutate } from './apiV1';
import type { OwnBookingDto } from '@lib/schemas/statistics';
import type {
  DeviceDto,
  DeviceOperatorDto,
  DeviceProfilesDto,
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

/** The profiles of the picker and the PIN lock of this device. */
export function fetchDeviceProfiles(): Promise<DeviceProfilesDto> {
  return apiV1Fetch<DeviceProfilesDto>('/api/device/profiles', { cache: 'no-store' });
}

/**
 * Signs a profile in on this device with its PIN; resolves the device with its new operator. Throws `ApiV1RequestError`
 * (`PIN_INVALID`; `PROFILE_LOCKED` and `DEVICE_PIN_LOCKED` with `issues.retryAfterSeconds`, `PROFILE_LOCKED` with
 * `issues.hardLocked: true` and no time when only a manager can unlock it; `PIN_UPDATE_REQUIRED` with
 * `issues.minPinLength` when the profile needs a new PIN first).
 */
export function signInOperator(profileId: string, pin: string, managerOnly?: boolean): Promise<DeviceSessionDto> {
  return apiV1Mutate<DeviceSessionDto>('/api/device/operator', 'POST', { profileId, pin, managerOnly });
}

/** Locks: the operator of this device signs out. Resolves the device without operator (null when it is gone). */
export function lockOperator(): Promise<DeviceSessionDto | null> {
  return apiV1Mutate<DeviceSessionDto | null>('/api/device/operator', 'DELETE');
}

/** Reports interaction of the operator (keeps it from locking); resolves the operator, or null when it ended. */
export function reportOperatorActivity(): Promise<{ operator: DeviceOperatorDto | null }> {
  return apiV1Mutate<{ operator: DeviceOperatorDto | null }>('/api/device/operator/activity', 'POST');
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

/** "PIN-Sperre aufheben": the device offers PIN entry again at once. */
export function unlockDevicePin(workspaceId: string, deviceId: string): Promise<DeviceDto> {
  return apiV1Mutate<DeviceDto>(`${base(workspaceId)}/${deviceId}/unlock`, 'POST');
}

/** "Neu koppeln": a single-use code that moves the device (with its configuration) to another browser. */
export function createRepairCode(workspaceId: string, deviceId: string): Promise<PairingCodeCreated> {
  return apiV1Mutate<PairingCodeCreated>(`${base(workspaceId)}/${deviceId}/pairing-code`, 'POST');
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
