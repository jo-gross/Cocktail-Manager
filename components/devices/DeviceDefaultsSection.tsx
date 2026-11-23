import React, { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Role } from '@generated/prisma/client';
import { alertService } from '@lib/alertService';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { getWorkspaceSettings, updateWorkspaceSetting } from '@lib/network/workspaces';
import { DEFAULT_DEVICE_DEFAULTS, parseDeviceDefaults, type DeviceDefaults } from '@lib/profiles/defaults';
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@lib/profiles/pin';
import { SettingsSection } from '@components/settings/SettingsSection';
import { Alert, Button, FormControl, Label, LabelText, Select, Skeleton, Toggle } from '@components/ui';

/** Inactivity locks offered for the bar default and for a device (seconds; 60–3600). */
const AUTO_LOCK_OPTIONS = [60, 120, 300, 600, 900, 1800, 3600] as const;

/** The offered locks, with a stored value that is not one of them (set through the API) in its place. */
export function autoLockChoices(current: number | null): number[] {
  const choices: number[] = [...AUTO_LOCK_OPTIONS];
  if (current !== null && !choices.includes(current)) choices.push(current);
  return choices.sort((a, b) => a - b);
}

/**
 * "Gerätestandards der Bar": the inactivity lock of operators, the shortest PIN and whether profiles are attributed.
 * Admins change them (like the other workspace settings); managers see them. Attribution is employee monitoring: the
 * section says so next to the switch.
 */
export function DeviceDefaultsSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation(['profiles', 'common', 'errors']);
  const userContext = useContext(UserContext);
  const canEdit = userContext.isUserPermitted(Role.ADMIN);
  const [saved, setSaved] = useState<DeviceDefaults | null>(null);
  const [values, setValues] = useState<DeviceDefaults>(DEFAULT_DEVICE_DEFAULTS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getWorkspaceSettings(workspaceId)
      .then((settings) => {
        if (cancelled) return;
        const loaded = parseDeviceDefaults(settings);
        setSaved(loaded);
        setValues(loaded);
      })
      .catch((error) => alertApiV1Error(error, t('errors:loadSettings')));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, t]);

  if (!saved) {
    return (
      <SettingsSection title={t('profiles:defaults.title')}>
        <Skeleton className="h-24 w-full" />
      </SettingsSection>
    );
  }

  const dirty =
    values.attributeProfiles !== saved.attributeProfiles || values.minPinLength !== saved.minPinLength || values.autoLockSeconds !== saved.autoLockSeconds;

  const save = async () => {
    setSaving(true);
    try {
      const changes: Array<[string, string]> = [];
      if (values.autoLockSeconds !== saved.autoLockSeconds) changes.push(['deviceAutoLockSeconds', String(values.autoLockSeconds)]);
      if (values.minPinLength !== saved.minPinLength) changes.push(['minPinLength', String(values.minPinLength)]);
      if (values.attributeProfiles !== saved.attributeProfiles) changes.push(['attributeProfiles', String(values.attributeProfiles)]);
      for (const [setting, value] of changes) await updateWorkspaceSetting(workspaceId, { setting: setting as 'minPinLength', value });
      setSaved(values);
      alertService.success(t('profiles:defaults.saved'));
      // Other pages read the defaults from the workspace (the profiles page: shortest PIN, last sign-ins).
      void userContext.refreshWorkspace();
    } catch (error) {
      alertApiV1Error(error, t('profiles:defaults.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection
      title={t('profiles:defaults.title')}
      description={canEdit ? t('profiles:defaults.description') : t('profiles:defaults.adminOnly')}
      actions={
        canEdit ? (
          <Button type="button" size="sm" disabled={!dirty} loading={saving} onClick={() => void save()}>
            {t('common:save')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormControl>
            <Label htmlFor="device-defaults-auto-lock">
              <LabelText>{t('profiles:defaults.autoLock')}</LabelText>
            </Label>
            <Select
              id="device-defaults-auto-lock"
              value={values.autoLockSeconds}
              disabled={!canEdit}
              onChange={(event) => setValues({ ...values, autoLockSeconds: Number(event.target.value) })}
            >
              {autoLockChoices(values.autoLockSeconds).map((seconds) => (
                <option key={seconds} value={seconds}>
                  {t('profiles:autoLock.minutes', { count: Math.round((seconds / 60) * 10) / 10 })}
                </option>
              ))}
            </Select>
          </FormControl>
          <FormControl>
            <Label htmlFor="device-defaults-pin-length">
              <LabelText>{t('profiles:defaults.minPinLength')}</LabelText>
            </Label>
            <Select
              id="device-defaults-pin-length"
              value={values.minPinLength}
              disabled={!canEdit}
              onChange={(event) => setValues({ ...values, minPinLength: Number(event.target.value) })}
            >
              {Array.from({ length: PIN_MAX_LENGTH - PIN_MIN_LENGTH + 1 }, (_, index) => PIN_MIN_LENGTH + index).map((length) => (
                <option key={length} value={length}>
                  {t('profiles:defaults.digits', { count: length })}
                </option>
              ))}
            </Select>
          </FormControl>
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-base-300 p-3">
          <Label className="flex-row items-center justify-between gap-3">
            <LabelText className="font-semibold">{t('profiles:defaults.attribute')}</LabelText>
            <Toggle
              checked={values.attributeProfiles}
              disabled={!canEdit}
              onChange={(event) => setValues({ ...values, attributeProfiles: event.target.checked })}
            />
          </Label>
          <p className="text-sm text-base-content/70">{values.attributeProfiles ? t('profiles:defaults.attributeOn') : t('profiles:defaults.attributeOff')}</p>
          <Alert variant="info">{t('profiles:defaults.attributePrivacy')}</Alert>
        </div>
      </div>
    </SettingsSection>
  );
}
