import React, { useContext, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FaCopy } from 'react-icons/fa';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertService } from '@lib/alertService';
import { formatDateTimeShort } from '@lib/DateUtils';
import type { PairingCodeCreated } from '@lib/schemas/devices';
import { Alert, Button } from '@components/ui';

/**
 * A new pairing code, shown exactly once: the code, the QR code of the pairing link (an `<img>` of the server's SVG,
 * so no markup is injected) and its validity.
 */
export function PairingCodeResult({
  created,
  repairOf,
}: {
  created: PairingCodeCreated;
  /** "Neu koppeln": name of the device the code moves. */ repairOf?: string;
}) {
  const { t } = useTranslation(['devices']);
  const modalContext = useContext(ModalContext);
  const { pairingCode } = created;
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.code);
      alertService.success(t('devices:code.copied'));
    } catch (error) {
      console.error('PairingCodeResult -> copy', error);
    }
  };

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-4 text-center" data-testid="pairing-code-result">
      <h2 ref={titleRef} tabIndex={-1} className="text-2xl font-bold">
        {t('devices:code.title')}
      </h2>
      <p className="text-sm text-base-content/80">{t('devices:code.intro')}</p>
      {repairOf ? <p className="text-sm text-base-content/80">{t('devices:code.repairIntro', { name: repairOf })}</p> : null}
      <div className="font-mono text-4xl font-bold tracking-widest select-all" data-testid="pairing-code">
        {created.code}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- an inline SVG data URI, nothing for the image optimizer */}
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(created.qrSvg)}`}
        alt={t('devices:code.qrAlt')}
        className="h-56 w-56 rounded-lg bg-white p-2"
      />
      <div className="text-xs break-all text-base-content/60">{created.url}</div>
      <div className="flex flex-col gap-1 text-sm">
        <span>{t('devices:code.validUntil', { time: formatDateTimeShort(new Date(pairingCode.expiresAt)) })}</span>
        {!repairOf && <span>{t('devices:code.singleUse')}</span>}
      </div>
      <Alert variant="warning">{t('devices:code.onceHint')}</Alert>
      <div className="flex w-full flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="flex-1" onClick={() => void copy()}>
          <FaCopy aria-hidden />
          {t('devices:code.copy')}
        </Button>
        <Button type="button" className="flex-1" onClick={() => modalContext.closeModal()}>
          {t('devices:code.done')}
        </Button>
      </div>
    </div>
  );
}
