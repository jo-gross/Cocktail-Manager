import React, { useContext } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { UserContext } from '@lib/context/UserContextProvider';
import { DevicePairForm } from '@components/devices/DevicePairForm';
import { DeviceResumeCard } from '@components/devices/DeviceResumeCard';
import { Alert, Button, Card, CardBody, Loading } from '@components/ui';
import type { NextPageWithPullToRefresh } from '../types/next';

/** Pairing page of bar devices; QR codes of device codes open `/geraet?code=XXXX-XXXX`. */
const DevicePairingPage: NextPageWithPullToRefresh = () => {
  const { t } = useTranslation(['devices', 'common']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const code = typeof router.query.code === 'string' ? router.query.code : '';
  const paired = userContext.device;

  return (
    <>
      <Head>
        <title>{`${t('devices:pair.pageTitle')} • ${t('common:appName')}`}</title>
      </Head>
      <div className="flex min-h-dvh flex-col items-center justify-center p-4">
        <Card variant="elevated" className="w-full max-w-md">
          <CardBody className="flex flex-col gap-4">
            <h1 className="text-center text-2xl font-bold">{t('devices:pair.title')}</h1>
            <p className="text-center text-base-content/80">{t('devices:pair.intro')}</p>
            {paired ? <Alert variant="info">{t('devices:pair.alreadyPaired', { name: paired.device.name, workspace: paired.workspace.name })}</Alert> : null}
            {/* Paused with "Gerätemodus verlassen": continuing needs no code; a new code replaces the pairing. */}
            <DeviceResumeCard />
            {code ? <p className="text-center text-sm text-base-content/70">{t('devices:pair.fromQr')}</p> : null}
            {router.isReady ? (
              // Keyed by the code, so a second QR scan in the same tab fills the field again.
              <DevicePairForm key={code} initialCode={code} autoFocus={!code} />
            ) : (
              <Loading />
            )}
            {paired ? (
              <Link href={`/workspaces/${paired.workspace.id}`}>
                <Button type="button" variant="outline" className="min-h-12 w-full">
                  {t('devices:pair.toBar')}
                </Button>
              </Link>
            ) : (
              <Link href="/" className="link text-center text-sm">
                {t('devices:pair.back')}
              </Link>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
};

export default DevicePairingPage;
