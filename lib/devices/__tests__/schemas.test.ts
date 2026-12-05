import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVICE_CONFIG,
  DeviceUpdateSchema,
  MAX_DEVICE_NAME_LENGTH,
  PairingCodeCreateSchema,
  resolveDeviceTemplate,
  DeviceTemplateInputSchema,
} from '@lib/schemas/devices';

const name = (length: number) => 'x'.repeat(length);
const issues = (input: unknown) => {
  const result = PairingCodeCreateSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('pairing code input', () => {
  it('single-use codes are valid at most 15 minutes', () => {
    expect(issues({ device: { name: 'Tresen' } })).toEqual([]);
    expect(issues({ device: { name: 'Tresen' }, validMinutes: 15 })).toEqual([]);
    expect(issues({ device: { name: 'Tresen' }, validMinutes: 16 })).toEqual(['validMinutes']);
  });

  it('only accepts a single use, including explicit requests from older clients', () => {
    expect(issues({ device: { name: 'Tablet' }, maxUses: 1 })).toEqual([]);
    expect(issues({ device: { name: 'Tablet' }, maxUses: 2 })).toEqual(['maxUses']);
    expect(issues({ device: { name: 'Tablet' }, maxUses: 0 })).toEqual(['maxUses']);
  });

  it('accepts a full-length name and trims surrounding spaces', () => {
    expect(issues({ device: { name: ` ${name(MAX_DEVICE_NAME_LENGTH)} ` } })).toEqual([]);
    expect(issues({ device: { name: name(MAX_DEVICE_NAME_LENGTH + 1) } })).toEqual(['device.name']);
  });
});

describe('device configuration', () => {
  it('new devices default to BAR, all groups, the whole queue and a screen kept awake', () => {
    const template = resolveDeviceTemplate(DeviceTemplateInputSchema.parse({ name: ' Tresen ' }));
    expect(template).toEqual({ ...DEFAULT_DEVICE_CONFIG, name: 'Tresen' });
    expect(template).toMatchObject({ baseAccess: 'BAR', requireOperator: false, groupMode: 'ALL', allowShowAll: true, queueFilter: 'ALL', keepAwake: true });
  });

  it('keeps what is given and the defaults for the rest', () => {
    const template = resolveDeviceTemplate(
      DeviceTemplateInputSchema.parse({ name: 'Terrasse', stationIds: ['st1'], groupMode: 'ONLY', allowShowAll: false, theme: 'dark', autoLockSeconds: 300 }),
    );
    expect(template).toMatchObject({ stationIds: ['st1'], groupMode: 'ONLY', allowShowAll: false, theme: 'dark', autoLockSeconds: 300, baseAccess: 'BAR' });
  });

  it('refuses duplicate stations, auto-lock out of range, unknown values and an empty change', () => {
    expect(DeviceTemplateInputSchema.safeParse({ name: 'x', stationIds: ['a', 'a'] }).success).toBe(false);
    expect(DeviceTemplateInputSchema.safeParse({ name: 'x', autoLockSeconds: 59 }).success).toBe(false);
    expect(DeviceTemplateInputSchema.safeParse({ name: 'x', autoLockSeconds: 3601 }).success).toBe(false);
    expect(DeviceTemplateInputSchema.safeParse({ name: 'x', baseAccess: 'MANAGE' }).success).toBe(false);
    expect(DeviceTemplateInputSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(DeviceUpdateSchema.safeParse({}).success).toBe(false);
    expect(DeviceUpdateSchema.safeParse({ keepAwake: false }).success).toBe(true);
  });
});
