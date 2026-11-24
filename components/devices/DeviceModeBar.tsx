import React, { useContext, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaDoorOpen, FaLock, FaReceipt, FaSignInAlt, FaTabletAlt, FaUnlink, FaUserFriends } from 'react-icons/fa';
import { BsFillGearFill } from 'react-icons/bs';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { deviceCapabilities } from '@lib/devices/clientMode';
import { ConfirmActionModal } from '@components/modals/ConfirmActionModal';
import { Badge, Button, Dropdown, DropdownContent } from '@components/ui';
import { OwnBookingsModal } from './OwnBookingsModal';

/**
 * Header of device mode: device name, the operator chip (colour and name, or "Anonym"), a lock button and a menu with
 * "Profil wechseln", the device's own bookings, the manage pages (MANAGER operators), "Persönlich anmelden",
 * "Gerätemodus verlassen" (everyone: the operator signs out, the device stays paired and the start page offers to
 * continue) and "Gerät entkoppeln" (MANAGER operators only, with confirmation). Large touch targets.
 */
export function DeviceModeBar({ onOpenPicker }: { onOpenPicker: () => void }) {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const [unpairing, setUnpairing] = useState(false);
  const [locking, setLocking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const session = userContext.device;
  if (!session) return null;
  const { canWorkQueue } = deviceCapabilities(session.device.access);
  const { operator } = session;
  const isManager = operator?.role === 'MANAGER';

  const unpair = () =>
    modalContext.openModal(
      <ConfirmActionModal
        title={t('devices:mode.unpairTitle')}
        message={t('devices:mode.unpairText', { workspace: session.workspace.name })}
        confirmLabel={t('devices:mode.unpairConfirm')}
        confirmVariant="error"
        onConfirm={async () => {
          setUnpairing(true);
          try {
            // Ends device mode like a revocation (offline data cleared, start page), confirming the unpairing.
            await userContext.unpairDevice();
          } catch (error) {
            alertApiV1Error(error, t('devices:mode.unpairFailed'));
          } finally {
            setUnpairing(false);
          }
        }}
      />,
    );

  // The menu shows while it has focus: a choice gives the focus up, also when the header stays (navigation, picker).
  const choose = (action: () => void) => () => {
    (document.activeElement as HTMLElement | null)?.blur();
    action();
  };

  const lock = async () => {
    setLocking(true);
    try {
      await userContext.lockOperator();
    } finally {
      setLocking(false);
    }
  };

  const leave = async () => {
    setLeaving(true);
    try {
      await userContext.leaveDeviceMode();
    } catch (error) {
      alertApiV1Error(error, t('devices:mode.leaveFailed'));
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 border-b border-base-300 bg-base-200 px-3 py-1.5 print:hidden" data-testid="device-mode-bar">
      <div className="flex min-w-0 items-center gap-2">
        <FaTabletAlt aria-hidden className="shrink-0 text-base-content/60" />
        <span className="truncate font-semibold" title={t('devices:mode.label')}>
          {session.device.name}
        </span>
        {operator ? (
          <button
            type="button"
            className="flex min-h-11 min-w-0 items-center gap-2 rounded-full border border-base-300 bg-base-100 px-3 text-sm font-semibold"
            onClick={onOpenPicker}
            aria-label={t('devices:operator.switch')}
            data-testid="operator-chip"
          >
            <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: operator.color }} />
            <span className="truncate">{operator.name}</span>
          </button>
        ) : session.profilesAvailable ? (
          <button
            type="button"
            className="flex min-h-11 items-center rounded-full border border-dashed border-base-content/40 px-3 text-sm"
            onClick={onOpenPicker}
            data-testid="operator-chip"
          >
            {t('devices:mode.anonymous')}
          </button>
        ) : (
          <Badge variant="ghost" size="sm" className="shrink-0">
            {t('devices:mode.anonymous')}
          </Badge>
        )}
        <span className="hidden truncate text-sm text-base-content/60 sm:inline">{session.workspace.name}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {operator ? (
          <Button type="button" variant="outline" size="sm" className="min-h-11" loading={locking} onClick={() => void lock()} data-testid="operator-lock">
            <FaLock aria-hidden />
            <span className="hidden sm:inline">{t('devices:operator.lock')}</span>
          </Button>
        ) : null}
        <Dropdown align="end">
          <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-label={t('devices:mode.menu')}>
            {t('devices:mode.menu')}
          </Button>
          <DropdownContent className="z-[60] w-64 p-2">
            <div className="flex flex-col gap-1">
              {session.profilesAvailable ? (
                <Button type="button" variant="ghost" className="min-h-12 justify-start" onClick={choose(onOpenPicker)}>
                  <FaUserFriends aria-hidden />
                  {t('devices:operator.switch')}
                </Button>
              ) : null}
              {canWorkQueue ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-12 justify-start"
                  onClick={choose(() => modalContext.openModal(<OwnBookingsModal workspaceId={session.workspace.id} />))}
                >
                  <FaReceipt aria-hidden />
                  {t('devices:mode.ownBookings')}
                </Button>
              ) : null}
              {isManager ? (
                <Link href={`/workspaces/${session.workspace.id}/manage`} className="w-full" onClick={choose(() => undefined)}>
                  <Button type="button" variant="ghost" className="min-h-12 w-full justify-start">
                    <BsFillGearFill aria-hidden />
                    {t('devices:operator.manage')}
                  </Button>
                </Link>
              ) : null}
              <Button type="button" variant="ghost" className="min-h-12 justify-start" onClick={choose(() => void router.push('/?login'))}>
                <FaSignInAlt aria-hidden />
                {t('devices:mode.signIn')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="min-h-12 justify-start"
                disabled={leaving}
                onClick={choose(() => void leave())}
                data-testid="device-leave"
              >
                <FaDoorOpen aria-hidden />
                {t('devices:mode.leave')}
              </Button>
              {isManager ? (
                <Button type="button" variant="ghost" className="min-h-12 justify-start text-error" disabled={unpairing} onClick={choose(unpair)}>
                  <FaUnlink aria-hidden />
                  {t('devices:mode.unpair')}
                </Button>
              ) : null}
            </div>
          </DropdownContent>
        </Dropdown>
      </div>
    </div>
  );
}
