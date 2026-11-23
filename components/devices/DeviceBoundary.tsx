import React, { useContext, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaSignInAlt } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { deviceRouteDecision } from '@lib/devices/clientMode';
import { PageCenter } from '@components/layout/PageCenter';
import { Button, Card, CardBody, Loading } from '@components/ui';
import { DeviceModeBar } from './DeviceModeBar';

function BlockedView({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <PageCenter>
      <Card variant="elevated" className="w-full max-w-md">
        <CardBody className="flex flex-col items-center gap-4 text-center">
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="text-base-content/80">{text}</p>
          {children ? <div className="flex w-full flex-col gap-2">{children}</div> : null}
        </CardBody>
      </Card>
    </PageCenter>
  );
}

/**
 * The app shell of a paired bar device (docs/DEVICES.md). Without device mode it renders its children unchanged.
 *
 * - Reachable: the bar view of the device's own bar (cards, order view, search, cocktail details), the pairing page and
 *   the sign-in on the start page (`/?login`). Every other page shows "Bitte persönlich anmelden".
 * - A plan without devices shows "Für dieses Gerät ist ein Bar-Tarif nötig", a suspended bar its own notice; the
 *   device stays paired in both cases.
 */
export function DeviceBoundary({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const session = userContext.device;
  const decision = session && router.isReady ? deviceRouteDecision(router.pathname, router.query, session.workspace.id) : null;
  const barHref = session ? `/workspaces/${session.workspace.id}` : '/';

  useEffect(() => {
    if (decision === 'barView') void router.replace(barHref);
  }, [decision, barHref, router]);

  // On a browser believed to be a device, workspace pages wait until the session (and without one the device) is known,
  // so a device never sees a page it may not open. Browsers that were never paired load at once, as before devices.
  if (!session && userContext.devicePending && router.pathname.startsWith('/workspaces')) {
    return (
      <PageCenter>
        <Loading />
      </PageCenter>
    );
  }
  if (!session) return <>{children}</>;
  if (decision === null || decision === 'barView') {
    return (
      <PageCenter>
        <Loading />
      </PageCenter>
    );
  }

  const signInButton = (
    <Button type="button" className="min-h-12 w-full" onClick={() => void router.push('/?login')}>
      <FaSignInAlt aria-hidden />
      {t('devices:mode.signIn')}
    </Button>
  );
  const barButton = (
    <Link href={barHref} className="w-full">
      <Button type="button" variant="outline" className="min-h-12 w-full">
        {t('devices:mode.backToBar')}
      </Button>
    </Link>
  );

  if (decision === 'signIn') {
    return (
      <>
        <DeviceModeBar />
        <BlockedView title={t('devices:mode.signInRequiredTitle')} text={t('devices:mode.signInRequiredText')}>
          {signInButton}
          {barButton}
        </BlockedView>
      </>
    );
  }
  if (decision === 'otherWorkspace') {
    return (
      <>
        <DeviceModeBar />
        <BlockedView title={t('devices:mode.otherWorkspaceTitle')} text={t('devices:mode.otherWorkspaceText', { workspace: session.workspace.name })}>
          {barButton}
          {signInButton}
        </BlockedView>
      </>
    );
  }

  // Pairing page and sign-in: no device header, no plan check (re-pairing and signing in stay possible).
  if (router.pathname !== '/workspaces/[workspaceId]') return <>{children}</>;

  if (!session.plan.devicesIncluded) {
    return (
      <>
        <DeviceModeBar />
        <BlockedView title={t('devices:mode.planRequiredTitle')} text={t('devices:mode.planRequiredText')}>
          {signInButton}
        </BlockedView>
      </>
    );
  }
  if (session.plan.status === 'SUSPENDED') {
    return (
      <>
        <DeviceModeBar />
        <BlockedView title={t('devices:mode.suspendedTitle')} text={t('devices:mode.suspendedText')}>
          {signInButton}
        </BlockedView>
      </>
    );
  }

  return (
    <>
      <DeviceModeBar />
      {children}
    </>
  );
}
