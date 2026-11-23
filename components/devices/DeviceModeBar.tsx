import React, { useContext, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaReceipt, FaSignInAlt, FaTabletAlt, FaUnlink } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { deviceCapabilities } from '@lib/devices/clientMode';
import { ConfirmActionModal } from '@components/modals/ConfirmActionModal';
import { Badge, Button, Dropdown, DropdownContent } from '@components/ui';
import { OwnBookingsModal } from './OwnBookingsModal';

/**
 * Header of device mode: device name, "Anonym" (stage D4 shows the operator here) and a menu with the device's own
 * bookings, "Persönlich anmelden" and "Gerät entkoppeln" (with confirmation). Large touch targets.
 */
export function DeviceModeBar() {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const [unpairing, setUnpairing] = useState(false);
  const session = userContext.device;
  if (!session) return null;
  const { canWorkQueue } = deviceCapabilities(session.device.access);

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

  return (
    <div className="flex items-center justify-between gap-2 border-b border-base-300 bg-base-200 px-3 py-1.5 print:hidden" data-testid="device-mode-bar">
      <div className="flex min-w-0 items-center gap-2">
        <FaTabletAlt aria-hidden className="shrink-0 text-base-content/60" />
        <span className="truncate font-semibold" title={t('devices:mode.label')}>
          {session.device.name}
        </span>
        <Badge variant="ghost" size="sm" className="shrink-0">
          {t('devices:mode.anonymous')}
        </Badge>
        <span className="hidden truncate text-sm text-base-content/60 sm:inline">{session.workspace.name}</span>
      </div>
      <Dropdown align="end">
        <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-label={t('devices:mode.menu')}>
          {t('devices:mode.menu')}
        </Button>
        <DropdownContent className="z-[60] w-64 p-2">
          <div className="flex flex-col gap-1">
            {canWorkQueue ? (
              <Button
                type="button"
                variant="ghost"
                className="min-h-12 justify-start"
                onClick={() => modalContext.openModal(<OwnBookingsModal workspaceId={session.workspace.id} />)}
              >
                <FaReceipt aria-hidden />
                {t('devices:mode.ownBookings')}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="min-h-12 justify-start" onClick={() => void router.push('/?login')}>
              <FaSignInAlt aria-hidden />
              {t('devices:mode.signIn')}
            </Button>
            <Button type="button" variant="ghost" className="min-h-12 justify-start text-error" disabled={unpairing} onClick={unpair}>
              <FaUnlink aria-hidden />
              {t('devices:mode.unpair')}
            </Button>
          </div>
        </DropdownContent>
      </Dropdown>
    </div>
  );
}
