import React, { useContext, useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { UserContext } from '@lib/context/UserContextProvider';
import { DevicePairForm } from '@components/devices/DevicePairForm';
import { DeviceResumeCard } from '@components/devices/DeviceResumeCard';
import { takePairingCode } from '@lib/devices/pairingCode';
import { Alert, Button, Card, CardBody, Loading } from '@components/ui';
import type { NextPageWithPullToRefresh } from '../types/next';

/**
 * The code taken from the address in this page load. The page mounts again while the session loads (AuthBoundary
 * shows its loading screen in between), when the code has already left the address; leaving the page forgets it.
 */
let takenCode: string | null = null;

/**
 * Pairing page of bar devices; QR codes of device codes open `/geraet#code=XXXX-XXXX` (printed ones from before
 * `/geraet?code=XXXX-XXXX`). The page takes the code into the form and removes it from the address bar, the history
 * entry and the router at once.
 */
const DevicePairingPage: NextPageWithPullToRefresh = () => {
  const { t } = useTranslation(['devices', 'common']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  // `null` until the address was read (after the router took over the query, which would restore it otherwise).
  const [code, setCode] = useState<string | null>(null);
  const paired = userContext.device;

  useEffect(() => {
    if (!router.isReady) return;
    const take = () => {
      const taken = takePairingCode(window.location.href);
      if (taken) {
        takenCode = taken.code;
        window.history.replaceState({ ...window.history.state, url: taken.rest, as: taken.rest }, '', taken.rest);
        // The router still knows the old address (`asPath`, `query`): bring it along without loading anything.
        void router.replace(taken.rest, undefined, { shallow: true, scroll: false });
      }
      setCode(takenCode ?? '');
    };
    take();
    // Another QR code scanned in this tab changes only the fragment: no page load.
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, [router]);

  useEffect(() => {
    const forget = (url: string) => {
      if (!url.startsWith('/geraet')) takenCode = null;
    };
    router.events.on('routeChangeStart', forget);
    return () => router.events.off('routeChangeStart', forget);
  }, [router.events]);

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
            {code !== null ? (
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
