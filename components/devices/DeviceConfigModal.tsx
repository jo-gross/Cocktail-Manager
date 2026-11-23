import React, { useContext, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { authClient } from '@lib/auth-client';
import { alertService } from '@lib/alertService';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError, alertApiV1Error } from '@lib/network/apiV1';
import { createPairingCode, pairThisBrowser, updateDevice } from '@lib/network/devices';
import { clearOfflineData } from '@lib/offline/invalidation';
import { DEVICE_BASE_ACCESS, type DeviceBaseAccess } from '@lib/devices/access';
import {
  DEFAULT_DEVICE_CONFIG,
  DEFAULT_MULTI_USE_CODE_MINUTES,
  DEVICE_MAX_ROLES,
  DEVICE_THEMES,
  MAX_DEVICE_NAME_LENGTH,
  MAX_MULTI_USE_NAME_LENGTH,
  MAX_PAIRING_CODE_USES,
  SINGLE_USE_CODE_MINUTES,
  type DeviceMaxRole,
  type DeviceTheme,
} from '@lib/devices/config';
import { autoLockChoices } from './DeviceDefaultsSection';
import { STATION_GROUP_MODES, type StationGroupMode } from '@lib/stations/groupDisplay';
import { QUEUE_FILTERS, type QueueFilter } from '@lib/queue/view';
import { SUPPORTED_LOCALES, type AppLocale } from '@lib/i18n/locales';
import type { DeviceDto, DeviceTemplateInput } from '@lib/schemas/devices';
import type { StationDto } from '@lib/schemas/stations';
import { StationToggleChips } from '@components/stations/StationChip';
import { Button, Checkbox, FormControl, Input, Label, LabelText, Radio, Select, Toggle } from '@components/ui';
import { PairingCodeResult } from './PairingCodeResult';

const VALIDITY_OPTIONS = [60, 480, 1440] as const;

interface FormState {
  name: string;
  stationIds: string[];
  baseAccess: DeviceBaseAccess;
  requireOperator: boolean;
  maxRole: DeviceMaxRole;
  /** null = the default of the bar. */
  autoLockSeconds: number | null;
  groupMode: StationGroupMode;
  allowShowAll: boolean;
  queueFilter: QueueFilter;
  language: AppLocale | null;
  theme: DeviceTheme | null;
  keepAwake: boolean;
}

export type DeviceConfigMode = { kind: 'create' } | { kind: 'edit'; device: DeviceDto } | { kind: 'thisBrowser' };

interface DeviceConfigModalProps {
  workspaceId: string;
  stations: StationDto[];
  mode: DeviceConfigMode;
  /** After a change, so the page reloads its lists. */
  onChanged: () => void;
}

function initialState(mode: DeviceConfigMode): FormState {
  if (mode.kind === 'edit') {
    const { device } = mode;
    return {
      name: device.name,
      stationIds: device.stationIds,
      baseAccess: device.baseAccess,
      requireOperator: device.requireOperator,
      maxRole: device.maxRole,
      autoLockSeconds: device.autoLockSeconds,
      groupMode: device.groupMode,
      allowShowAll: device.allowShowAll,
      queueFilter: device.queueFilter,
      language: device.language,
      theme: device.theme,
      keepAwake: device.keepAwake,
    };
  }
  const { stationIds, baseAccess, requireOperator, maxRole, autoLockSeconds, groupMode, allowShowAll, queueFilter, language, theme, keepAwake } =
    DEFAULT_DEVICE_CONFIG;
  return { name: '', stationIds, baseAccess, requireOperator, maxRole, autoLockSeconds, groupMode, allowShowAll, queueFilter, language, theme, keepAwake };
}

/** Create a device (pairing code), edit a device's configuration, or set up this browser as a device. */
export function DeviceConfigModal({ workspaceId, stations, mode, onChanged }: DeviceConfigModalProps) {
  const { t } = useTranslation(['devices', 'common', 'settings', 'profiles']);
  const languageLabels: Record<AppLocale, string> = { de: t('settings:labelDe'), en: t('settings:labelEn') };
  const router = useRouter();
  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const [form, setForm] = useState<FormState>(() => initialState(mode));
  const [multiple, setMultiple] = useState(false);
  const [maxUses, setMaxUses] = useState(5);
  const [validMinutes, setValidMinutes] = useState<number>(DEFAULT_MULTI_USE_CODE_MINUTES);
  const [saving, setSaving] = useState(false);

  const update = (change: Partial<FormState>) => setForm((previous) => ({ ...previous, ...change }));
  const nameLimit = mode.kind === 'create' && multiple ? MAX_MULTI_USE_NAME_LENGTH : MAX_DEVICE_NAME_LENGTH;
  const name = form.name.trim();
  const valid = name.length > 0 && name.length <= nameLimit;
  // A stored "Meine Station" stays selectable; without stations the device shows everything.
  const filters = QUEUE_FILTERS.filter((filter) => filter !== 'STATION' || form.stationIds.length > 0 || form.queueFilter === 'STATION');
  const title =
    mode.kind === 'edit' ? t('devices:form.editTitle') : mode.kind === 'thisBrowser' ? t('devices:form.thisBrowserTitle') : t('devices:form.createTitle');

  const config = (): DeviceTemplateInput => ({ ...form, name });

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      if (mode.kind === 'edit') {
        await updateDevice(workspaceId, mode.device.id, config());
        alertService.success(t('devices:manage.saved'));
        onChanged();
        modalContext.closeModal();
      } else if (mode.kind === 'create') {
        const created = await createPairingCode(workspaceId, {
          device: config(),
          maxUses: multiple ? maxUses : 1,
          validMinutes: multiple ? validMinutes : SINGLE_USE_CODE_MINUTES,
        });
        onChanged();
        modalContext.closeModal();
        modalContext.openModal(<PairingCodeResult created={created} />, true);
      } else {
        await pairThisBrowser(workspaceId, config());
        // The tablet starts as a device without the data of the person who set it up.
        await clearOfflineData().catch(console.error);
        modalContext.closeAllModals();
        await authClient.signOut();
        await userContext.refreshDevice();
        // After the navigation: a route change clears the alerts.
        await router.replace(`/workspaces/${workspaceId}`);
        alertService.success(t('devices:manage.paired'));
      }
    } catch (error) {
      // Plan refusals (402) open the plan dialog.
      if (!(error instanceof ApiV1RequestError && error.status === 402)) {
        alertApiV1Error(
          error,
          mode.kind === 'edit' ? t('devices:manage.saveError') : mode.kind === 'create' ? t('devices:manage.codeError') : t('devices:manage.pairError'),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex w-full max-w-2xl flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="text-2xl font-bold">{title}</div>
      {mode.kind === 'thisBrowser' ? <p className="text-sm text-base-content/70">{t('devices:manage.pairThisBrowserText')}</p> : null}

      <FormControl>
        <Label htmlFor="device-name">
          <LabelText>{t('devices:form.name')}</LabelText>
        </Label>
        <Input
          id="device-name"
          value={form.name}
          maxLength={nameLimit}
          placeholder={t('devices:form.namePlaceholder')}
          onChange={(event) => update({ name: event.target.value })}
          autoFocus
        />
      </FormControl>

      {mode.kind === 'create' ? (
        <div className="flex flex-col gap-2 rounded-lg border border-base-300 p-3">
          <Label className="flex-row items-center justify-between">
            <LabelText>{t('devices:form.multiple')}</LabelText>
            <Toggle checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />
          </Label>
          {multiple ? (
            <>
              <p className="text-sm text-base-content/70">{t('devices:form.multipleHint', { name: name || t('devices:form.namePlaceholder') })}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormControl>
                  <Label htmlFor="device-max-uses">
                    <LabelText>{t('devices:form.maxUses')}</LabelText>
                  </Label>
                  <Input
                    id="device-max-uses"
                    type="number"
                    inputMode="numeric"
                    min={2}
                    max={MAX_PAIRING_CODE_USES}
                    value={maxUses}
                    onChange={(event) => setMaxUses(Math.min(MAX_PAIRING_CODE_USES, Math.max(2, Number(event.target.value) || 2)))}
                  />
                </FormControl>
                <FormControl>
                  <Label htmlFor="device-validity">
                    <LabelText>{t('devices:form.validity')}</LabelText>
                  </Label>
                  <Select id="device-validity" value={validMinutes} onChange={(event) => setValidMinutes(Number(event.target.value))}>
                    {VALIDITY_OPTIONS.map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {t(`devices:form.validityOptions.${minutes}`)}
                      </option>
                    ))}
                  </Select>
                </FormControl>
              </div>
            </>
          ) : (
            <p className="text-sm text-base-content/70">{t('devices:form.singleUseHint')}</p>
          )}
        </div>
      ) : null}

      <FormControl>
        <div className="font-semibold">{t('devices:form.baseAccess')}</div>
        {DEVICE_BASE_ACCESS.map((access) => (
          <Label key={access} className="flex-row items-start justify-between gap-3">
            <span className="flex flex-col">
              <LabelText>{t(`devices:form.accessOptions.${access}`)}</LabelText>
              <span className="text-xs text-base-content/60">{t(`devices:form.accessHints.${access}`)}</span>
            </span>
            <Radio name="device-access" value={access} checked={form.baseAccess === access} onChange={() => update({ baseAccess: access })} />
          </Label>
        ))}
        <Label className="flex-row items-start justify-between gap-3 pt-1">
          <span className="flex flex-col">
            <LabelText>{t('devices:form.requireOperator')}</LabelText>
            <span className="text-xs text-base-content/60">{t('devices:form.requireOperatorHint')}</span>
          </span>
          <Checkbox checked={form.requireOperator} onChange={(event) => update({ requireOperator: event.target.checked })} />
        </Label>
      </FormControl>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormControl>
          <Label htmlFor="device-max-role">
            <LabelText>{t('devices:form.maxRole')}</LabelText>
          </Label>
          <Select id="device-max-role" value={form.maxRole} onChange={(event) => update({ maxRole: event.target.value as DeviceMaxRole })}>
            {DEVICE_MAX_ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`devices:form.maxRoles.${role}`)}
              </option>
            ))}
          </Select>
          <span className="text-xs text-base-content/60">{t('devices:form.maxRoleHint')}</span>
        </FormControl>
        <FormControl>
          <Label htmlFor="device-auto-lock">
            <LabelText>{t('devices:form.autoLock')}</LabelText>
          </Label>
          <Select
            id="device-auto-lock"
            value={form.autoLockSeconds ?? ''}
            onChange={(event) => update({ autoLockSeconds: event.target.value ? Number(event.target.value) : null })}
          >
            <option value="">{t('profiles:autoLock.default')}</option>
            {autoLockChoices(form.autoLockSeconds).map((seconds) => (
              <option key={seconds} value={seconds}>
                {t('profiles:autoLock.minutes', { count: Math.round((seconds / 60) * 10) / 10 })}
              </option>
            ))}
          </Select>
          <span className="text-xs text-base-content/60">{t('devices:form.autoLockHint')}</span>
        </FormControl>
      </div>

      <FormControl>
        <div className="font-semibold">{t('devices:form.stations')}</div>
        {stations.length === 0 ? (
          <p className="text-sm text-base-content/70">{t('devices:form.noStations')}</p>
        ) : (
          <>
            <StationToggleChips
              stations={stations}
              selectedIds={form.stationIds}
              label={t('devices:form.stations')}
              onChange={(stationIds) => update({ stationIds })}
            />
            <p className="text-xs text-base-content/60">{t('devices:form.stationsHint')}</p>
          </>
        )}
      </FormControl>

      {stations.length > 0 ? (
        <FormControl>
          <div className="font-semibold">{t('devices:form.groupMode')}</div>
          {STATION_GROUP_MODES.map((groupMode) => (
            <Label key={groupMode} className="flex-row items-center justify-between">
              <LabelText>{t(`devices:form.groupModes.${groupMode}`)}</LabelText>
              <Radio name="device-group-mode" value={groupMode} checked={form.groupMode === groupMode} onChange={() => update({ groupMode })} />
            </Label>
          ))}
          {form.groupMode === 'ONLY' ? (
            <Label className="flex-row items-center justify-between pl-4">
              <LabelText>{t('devices:form.allowShowAll')}</LabelText>
              <Checkbox checked={form.allowShowAll} onChange={(event) => update({ allowShowAll: event.target.checked })} />
            </Label>
          ) : null}
        </FormControl>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <FormControl>
          <Label htmlFor="device-queue-filter">
            <LabelText>{t('devices:form.queueFilter')}</LabelText>
          </Label>
          <Select id="device-queue-filter" value={form.queueFilter} onChange={(event) => update({ queueFilter: event.target.value as QueueFilter })}>
            {filters.map((filter) => (
              <option key={filter} value={filter}>
                {t(`devices:form.queueFilters.${filter}`)}
              </option>
            ))}
          </Select>
        </FormControl>
        <FormControl>
          <Label htmlFor="device-language">
            <LabelText>{t('devices:form.language')}</LabelText>
          </Label>
          <Select id="device-language" value={form.language ?? ''} onChange={(event) => update({ language: (event.target.value || null) as AppLocale | null })}>
            <option value="">{t('devices:form.browserDefault')}</option>
            {SUPPORTED_LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {languageLabels[locale]}
              </option>
            ))}
          </Select>
        </FormControl>
        <FormControl>
          <Label htmlFor="device-theme">
            <LabelText>{t('devices:form.theme')}</LabelText>
          </Label>
          <Select id="device-theme" value={form.theme ?? ''} onChange={(event) => update({ theme: (event.target.value || null) as DeviceTheme | null })}>
            <option value="">{t('devices:form.browserDefault')}</option>
            {DEVICE_THEMES.map((theme) => (
              <option key={theme} value={theme}>
                {t(`devices:form.themes.${theme}`)}
              </option>
            ))}
          </Select>
        </FormControl>
      </div>

      <Label className="flex-row items-center justify-between">
        <LabelText>{t('devices:form.keepAwake')}</LabelText>
        <Toggle checked={form.keepAwake} onChange={(event) => update({ keepAwake: event.target.checked })} />
      </Label>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => modalContext.closeModal()} disabled={saving}>
          {t('common:cancel')}
        </Button>
        <Button type="submit" disabled={!valid} loading={saving}>
          {mode.kind === 'edit' ? t('devices:form.save') : mode.kind === 'create' ? t('devices:form.createCode') : t('devices:form.pair')}
        </Button>
      </div>
    </form>
  );
}
