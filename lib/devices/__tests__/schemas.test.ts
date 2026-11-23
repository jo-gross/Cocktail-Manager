import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVICE_CONFIG,
  DeviceUpdateSchema,
  MAX_MULTI_USE_NAME_LENGTH,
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

  it('codes for several devices: 2 to 50 uses, at most 24 hours', () => {
    expect(issues({ device: { name: 'Tablet' }, maxUses: 50, validMinutes: 24 * 60 })).toEqual([]);
    expect(issues({ device: { name: 'Tablet' }, maxUses: 51 })).toEqual(['maxUses']);
    expect(issues({ device: { name: 'Tablet' }, maxUses: 0 })).toEqual(['maxUses']);
    expect(issues({ device: { name: 'Tablet' }, maxUses: 5, validMinutes: 24 * 60 + 1 })).toEqual(['validMinutes']);
  });

  it('leaves room for the running number in names of codes for several devices', () => {
    expect(issues({ device: { name: name(MAX_MULTI_USE_NAME_LENGTH) }, maxUses: 5 })).toEqual([]);
    expect(issues({ device: { name: name(MAX_MULTI_USE_NAME_LENGTH + 1) }, maxUses: 5 })).toEqual(['device.name']);
    expect(issues({ device: { name: name(MAX_MULTI_USE_NAME_LENGTH + 1) } })).toEqual([]);
    // Surrounding spaces do not count.
    expect(issues({ device: { name: ` ${name(MAX_MULTI_USE_NAME_LENGTH)} ` }, maxUses: 5 })).toEqual([]);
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
