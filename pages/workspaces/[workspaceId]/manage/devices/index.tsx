import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaBan, FaLock, FaPen, FaPlus, FaQrcode, FaTabletAlt, FaUnlock } from 'react-icons/fa';
import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { FormSection } from '@components/forms/FormSection';
import { SettingsSectionSkeleton } from '@components/settings/SettingsSection';
import { ConfirmActionModal } from '@components/modals/ConfirmActionModal';
import { DeviceConfigModal, type DeviceConfigMode } from '@components/devices/DeviceConfigModal';
import { DeviceDefaultsSection } from '@components/devices/DeviceDefaultsSection';
import { RepairDeviceModal } from '@components/devices/RepairDeviceModal';
import { StationChip } from '@components/stations/StationChip';
import { usePlan } from '@components/plan/PlanContext';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { withPagePermission } from '@middleware/ui/withPagePermission';
import { alertService } from '@lib/alertService';
import { formatDate, formatDateTimeShort, formatTime } from '@lib/DateUtils';
import { isExtendableByUse } from '@lib/devices/lifetime';
import { alertApiV1Error } from '@lib/network/apiV1';
import { getStations } from '@lib/network/stations';
import { listDevices, listPairingCodes, revokeAllDevices, revokeDevice, revokePairingCode, unlockDevicePin } from '@lib/network/devices';
import type { DeviceDto, PairingCodeDto } from '@lib/schemas/devices';
import type { StationDto } from '@lib/schemas/stations';
import { Badge, Button, Checkbox, Label, LabelText } from '@components/ui';

const STATUS_BADGE = { active: 'success', expired: 'warning', revoked: 'ghost' } as const;

/** Short browser label from a user agent (no version details). */
function browserLabel(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null;
  const system = /iPad|iPhone/.test(userAgent)
    ? 'iOS'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  const parts = [browser, system].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : userAgent.slice(0, 60);
}

/**
 * Verwaltung → Geräte: paired bar devices, their configuration, the bar's device defaults, pairing codes and revocation
 * (managers; never on a bar device).
 */
function DevicesPage() {
  const { t } = useTranslation(['devices', 'nav', 'common', 'plan']);
  const router = useRouter();
  const workspaceId = typeof router.query.workspaceId === 'string' ? router.query.workspaceId : undefined;
  const modalContext = useContext(ModalContext);
  const { entitlement } = usePlan();

  const [devices, setDevices] = useState<DeviceDto[] | null>(null);
  const [codes, setCodes] = useState<PairingCodeDto[]>([]);
  const [stations, setStations] = useState<StationDto[]>([]);
  const [showInactive, setShowInactive] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Bumped after every change, so the lists are loaded again.
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((previous) => previous + 1), []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    Promise.all([listDevices(workspaceId), listPairingCodes(workspaceId), getStations(workspaceId)])
      .then(([deviceList, codeList, stationList]) => {
        if (cancelled) return;
        setDevices(deviceList);
        setCodes(codeList);
        setStations(stationList);
      })
      .catch((error) => {
        if (cancelled) return;
        alertApiV1Error(error, t('devices:manage.loadError'));
        setDevices((previous) => previous ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, version, t]);

  const stationById = useMemo(() => new Map(stations.map((station) => [station.id, station])), [stations]);
  const activeDevices = (devices ?? []).filter((device) => device.status === 'active');
  const shownDevices = (devices ?? []).filter((device) => showInactive || device.status === 'active');
  const deviceUsage = entitlement?.mode === 'managed' && entitlement.plan?.features.includes('devices') ? entitlement.usage?.devices : undefined;
  const deviceLimit = entitlement?.plan?.limits.devices ?? null;

  const openConfig = (mode: DeviceConfigMode) => {
    if (!workspaceId) return;
    modalContext.openModal(<DeviceConfigModal workspaceId={workspaceId} stations={stations} mode={mode} onChanged={reload} />);
  };

  const openRepair = (device: DeviceDto) => {
    if (!workspaceId) return;
    modalContext.openModal(<RepairDeviceModal workspaceId={workspaceId} device={device} onChanged={reload} />);
  };

  const confirmRevoke = (device: DeviceDto) =>
    modalContext.openModal(
      <ConfirmActionModal
        title={t('devices:manage.revokeTitle', { name: device.name })}
        message={t('devices:manage.revokeText')}
        confirmLabel={t('devices:manage.revoke')}
        confirmVariant="error"
        onConfirm={async () => {
          if (!workspaceId) return;
          setBusy(device.id);
          try {
            await revokeDevice(workspaceId, device.id);
            alertService.success(t('devices:manage.revoked'));
            reload();
          } catch (error) {
            alertApiV1Error(error, t('devices:manage.revokeError'));
          } finally {
            setBusy(null);
          }
        }}
      />,
    );

  const confirmRevokeAll = () =>
    modalContext.openModal(
      <ConfirmActionModal
        title={t('devices:manage.revokeAllTitle')}
        message={t('devices:manage.revokeAllText')}
        confirmLabel={t('devices:manage.revokeAll')}
        confirmVariant="error"
        onConfirm={async () => {
          if (!workspaceId) return;
          try {
            const { count } = await revokeAllDevices(workspaceId);
            alertService.success(t('devices:manage.revokedAll', { count }));
            reload();
          } catch (error) {
            alertApiV1Error(error, t('devices:manage.revokeError'));
          }
        }}
      />,
    );

  // Lifts the lock after too many wrong PINs (a guest at the tablet), so the staff can sign in again at once.
  const unlockPin = async (device: DeviceDto) => {
    if (!workspaceId) return;
    setBusy(device.id);
    try {
      await unlockDevicePin(workspaceId, device.id);
      alertService.success(t('devices:manage.pinUnlocked'));
      reload();
    } catch (error) {
      alertApiV1Error(error, t('devices:manage.unlockPinError'));
    } finally {
      setBusy(null);
    }
  };

  const revokeCode = async (code: PairingCodeDto) => {
    if (!workspaceId) return;
    setBusy(code.id);
    try {
      await revokePairingCode(workspaceId, code.id);
      alertService.success(t('devices:manage.codeRevoked'));
      reload();
    } catch (error) {
      alertApiV1Error(error, t('devices:manage.revokeError'));
    } finally {
      setBusy(null);
    }
  };

  /** When the access of a device ends (or ended): it moves with use, except within a day of the 365-day cap. */
  const expiryLine = (device: DeviceDto) => {
    if (device.status === 'revoked') return device.revokedAt ? t('devices:manage.revokedOn', { date: formatDate(new Date(device.revokedAt)) }) : null;
    const date = formatDate(new Date(device.expiresAt));
    if (device.status === 'expired') return t('devices:manage.expiredOn', { date });
    const extendable = isExtendableByUse({ pairedAt: new Date(device.pairedAt), expiresAt: new Date(device.expiresAt) });
    return extendable ? t('devices:manage.expiresUnlessUsed', { date }) : t('devices:manage.expiresFinally', { date });
  };

  const stationChips = (stationIds: string[]) => {
    const known = stationIds.flatMap((id) => {
      const station = stationById.get(id);
      return station ? [station] : [];
    });
    if (known.length === 0) return <span className="text-sm text-base-content/60">{t('devices:manage.noStations')}</span>;
    return known.map((station) => <StationChip key={station.id} station={station} />);
  };

  return (
    <ManageEntityLayout backLink={`/workspaces/${workspaceId}/manage`} title={t('nav:devices')}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 md:gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 text-sm text-base-content/70">{t('devices:manage.intro')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => openConfig({ kind: 'thisBrowser' })} disabled={!workspaceId}>
              <FaTabletAlt aria-hidden />
              {t('devices:manage.pairThisBrowser')}
            </Button>
            <Button type="button" size="sm" onClick={() => openConfig({ kind: 'create' })} disabled={!workspaceId}>
              <FaPlus aria-hidden />
              {t('devices:manage.addDevice')}
            </Button>
          </div>
        </div>
        {devices === null ? (
          <SettingsSectionSkeleton rows={3} />
        ) : (
          <FormSection
            title={t('devices:manage.devices')}
            description={t('devices:manage.devicesDescription')}
            badge={
              deviceUsage !== undefined ? (
                <Badge variant="ghost" size="sm" data-testid="device-usage">
                  {deviceLimit === null ? deviceUsage : t('plan:card.usageOf', { used: deviceUsage, limit: deviceLimit })}
                </Badge>
              ) : null
            }
            actions={
              activeDevices.length > 0 ? (
                <Button type="button" variant="outline-error" size="sm" onClick={confirmRevokeAll}>
                  <FaBan aria-hidden />
                  {t('devices:manage.revokeAll')}
                </Button>
              ) : null
            }
          >
            <div className="flex flex-col gap-3">
              {devices.some((device) => device.status !== 'active') ? (
                <Label className="flex-row items-center gap-2 self-start">
                  <Checkbox checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
                  <LabelText>{t('devices:manage.showInactive')}</LabelText>
                </Label>
              ) : null}
              {shownDevices.length === 0 ? (
                <div className="rounded-xl border border-dashed border-base-300 p-6 text-center">{t('devices:manage.noDevices')}</div>
              ) : (
                <ul className="flex flex-col divide-y divide-base-300 rounded-xl border border-base-300">
                  {shownDevices.map((device) => {
                    const browser = browserLabel(device.userAgent);
                    return (
                      <li key={device.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between" data-device-id={device.id}>
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{device.name}</span>
                            <Badge variant={STATUS_BADGE[device.status]} size="sm">
                              {t(`devices:manage.status.${device.status}`)}
                            </Badge>
                            <Badge variant="ghost" size="sm">
                              {t(`devices:mode.access.${device.access}`)}
                            </Badge>
                            {device.status === 'active' && device.pinLockedUntil ? (
                              <Badge variant="warning" size="sm" data-testid="device-pin-lock">
                                <FaLock aria-hidden />
                                {t('devices:manage.pinLocked', { time: formatTime(new Date(device.pinLockedUntil)) })}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap gap-1">{stationChips(device.stationIds)}</div>
                          <div className="text-sm text-base-content/70">
                            {device.lastSeenAt
                              ? t('devices:manage.lastSeen', { date: formatDateTimeShort(new Date(device.lastSeenAt)) })
                              : t('devices:manage.neverSeen')}
                            {browser ? ` · ${t('devices:manage.browser', { browser })}` : ''}
                          </div>
                          <div className="text-sm text-base-content/70" data-testid="device-expiry">
                            {expiryLine(device)}
                          </div>
                          <div className="text-xs text-base-content/60">
                            {device.pairedBy
                              ? t('devices:manage.pairedBy', {
                                  name: device.pairedBy.name || t('devices:manage.unknownPerson'),
                                  date: formatDateTimeShort(new Date(device.pairedAt)),
                                })
                              : t('devices:manage.pairedAt', { date: formatDateTimeShort(new Date(device.pairedAt)) })}
                          </div>
                        </div>
                        {device.status === 'expired' ? (
                          <div className="flex shrink-0 flex-wrap gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => openRepair(device)}>
                              <FaQrcode aria-hidden />
                              {t('devices:manage.repair')}
                            </Button>
                          </div>
                        ) : null}
                        {device.status === 'active' ? (
                          <div className="flex shrink-0 flex-wrap gap-2">
                            {device.pinLockedUntil ? (
                              <Button type="button" variant="outline" size="sm" disabled={busy === device.id} onClick={() => void unlockPin(device)}>
                                <FaUnlock aria-hidden />
                                {t('devices:manage.unlockPin')}
                              </Button>
                            ) : null}
                            <Button type="button" variant="outline" size="sm" onClick={() => openConfig({ kind: 'edit', device })}>
                              <FaPen aria-hidden />
                              {t('devices:manage.edit')}
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => openRepair(device)}>
                              <FaQrcode aria-hidden />
                              {t('devices:manage.repair')}
                            </Button>
                            <Button type="button" variant="outline-error" size="sm" disabled={busy === device.id} onClick={() => confirmRevoke(device)}>
                              {t('devices:manage.revoke')}
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </FormSection>
        )}

        {workspaceId ? <DeviceDefaultsSection workspaceId={workspaceId} /> : null}

        <FormSection title={t('devices:manage.codes')} description={t('devices:manage.codesDescription')}>
          {codes.length === 0 ? (
            <p className="text-sm text-base-content/70">{t('devices:manage.noCodes')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-base-300 rounded-xl border border-base-300">
              {codes.map((code) => (
                <li key={code.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">
                      {code.deviceId ? t('devices:manage.repairCodeFor', { name: code.template.name }) : code.template.name}
                    </span>
                    <span className="text-sm text-base-content/70">
                      {t('devices:manage.codeExpires', { date: formatDateTimeShort(new Date(code.expiresAt)) })}
                    </span>
                    {code.createdBy ? (
                      <span className="text-xs text-base-content/60">
                        {t('devices:manage.codeCreatedBy', { name: code.createdBy.name || t('devices:manage.unknownPerson') })}
                      </span>
                    ) : null}
                  </div>
                  <Button type="button" variant="outline-error" size="sm" disabled={busy === code.id} onClick={() => void revokeCode(code)}>
                    {t('devices:manage.revokeCode')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>
    </ManageEntityLayout>
  );
}

export default withPagePermission(['MANAGER'], DevicesPage, '/workspaces/[workspaceId]/manage');
