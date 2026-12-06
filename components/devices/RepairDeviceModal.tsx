import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { createRepairCode } from '@lib/network/devices';
import type { DeviceDto, PairingCodeCreated } from '@lib/schemas/devices';
import { Button } from '@components/ui';
import { PairingCodeResult } from './PairingCodeResult';

/**
 * "Neu koppeln": explains what happens, creates a single-use code for the device and shows it in the same dialog. The
 * browser that enters it takes over the device with its configuration; the previous one loses access then.
 */
export function RepairDeviceModal({ workspaceId, device, onChanged }: { workspaceId: string; device: DeviceDto; onChanged: () => void }) {
  const { t } = useTranslation(['devices', 'common']);
  const modalContext = useContext(ModalContext);
  const [created, setCreated] = useState<PairingCodeCreated | null>(null);
  const [busy, setBusy] = useState(false);

  if (created) return <PairingCodeResult created={created} repairOf={device.name} />;

  const create = async () => {
    setBusy(true);
    try {
      setCreated(await createRepairCode(workspaceId, device.id));
      onChanged();
    } catch (error) {
      alertApiV1Error(error, t('devices:manage.codeError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full max-w-lg flex-col gap-4">
      <h2 className="text-2xl font-bold">{t('devices:manage.repairTitle', { name: device.name })}</h2>
      <p>{t('devices:manage.repairText')}</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => modalContext.closeModal()}>
          {t('common:cancel')}
        </Button>
        <Button type="button" loading={busy} onClick={() => void create()}>
          {t('devices:manage.repairConfirm')}
        </Button>
      </div>
    </div>
  );
}
