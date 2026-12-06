import React, { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaSignInAlt } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { deviceRole, deviceRouteDecision } from '@lib/devices/clientMode';
import { PageCenter } from '@components/layout/PageCenter';
import { Button, Card, CardBody, Loading } from '@components/ui';
import { AutoLockWarning } from './AutoLockWarning';
import { DeviceModeBar } from './DeviceModeBar';
import { ProfilePicker } from './ProfilePicker';
import { useDeviceEvents } from './useDeviceEvents';
import { useOperatorAutoLock } from './useOperatorAutoLock';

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
 * - Reachable: the bar view of the device's own bar (cards, order view, search, cocktail details), with a MANAGER
 *   operator also the content pages, the pairing page and the sign-in on the start page (`/?login`). Every other page
 *   shows "Bitte persönlich anmelden".
 * - Operators: the profile picker opens when the operator ends (lock, timeout, revocation) and on load of a device that
 *   requires one; 30 seconds before the inactivity lock a warning shows. A new operator remounts the page, so nothing
 *   of the previous one stays in it.
 * - A plan without devices shows "Für dieses Gerät ist ein Bar-Tarif nötig", a suspended bar its own notice; the
 *   device stays paired in both cases.
 */
export function DeviceBoundary({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const session = userContext.device;
  const decision = session && router.isReady ? deviceRouteDecision(router.pathname, router.query, session.workspace.id, deviceRole(session)) : null;
  const barHref = session ? `/workspaces/${session.workspace.id}` : '/';
  const operatorKey = session?.operator?.profileId ?? 'anonymous';
  const isBarView = router.pathname === '/workspaces/[workspaceId]';
  const isLocked = session?.device.baseAccess === 'LOCKED' && !session.operator;
  const planBlocked = !!session && (!session.plan.devicesIncluded || session.plan.status === 'SUSPENDED');
  const refreshDevice = userContext.refreshDevice;

  useEffect(() => {
    if (decision === 'barView') void router.replace(barHref);
  }, [decision, barHref, router]);

  // The picker opens when the operator ends, and on load of a device that requires an operator. An end asked for with
  // "Anonym weiter" closes it instead: the picker's own close comes in the same render and would be overridden.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [leavingAnonymously, setLeavingAnonymously] = useState(false);
  const [observedOperator, setObservedOperator] = useState<string | null | undefined>(undefined);
  const currentOperator = session ? (session.operator?.profileId ?? null) : undefined;
  if (currentOperator !== observedOperator) {
    setObservedOperator(currentOperator);
    if (currentOperator === undefined || currentOperator !== null) setPickerOpen(false);
    else if (leavingAnonymously) {
      setPickerOpen(false);
      setLeavingAnonymously(false);
    } else if (session!.profilesAvailable && (observedOperator === undefined ? session!.device.requireOperator : observedOperator !== null))
      setPickerOpen(true);
  }

  const autoLock = useOperatorAutoLock(session, userContext.refreshDevice);
  // Pages without the live queue still hear about their operator at once, and an open picker about its profiles and
  // the PIN lock of the device (lifted by a manager).
  useDeviceEvents(session?.workspace.id, !isLocked && !planBlocked && (Boolean(session?.operator) || pickerOpen) && !isBarView, refreshDevice);

  // Locked or plan-blocked devices cannot subscribe to the workspace stream; keep picking up configuration and plan changes.
  useEffect(() => {
    if (!isLocked && !planBlocked) return;
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void refreshDevice();
    };
    const timer = setInterval(refreshVisible, 10_000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [isLocked, planBlocked, refreshDevice]);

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

  if (isLocked && session.plan.devicesIncluded && session.plan.status !== 'SUSPENDED' && router.pathname.startsWith('/workspaces/[workspaceId]')) {
    return <ProfilePicker key={session.device.id} session={session} onClose={() => setPickerOpen(false)} />;
  }

  const header = (
    <>
      <DeviceModeBar onOpenPicker={() => setPickerOpen(true)} />
      {pickerOpen && !isLocked ? <ProfilePicker session={session} onClose={() => setPickerOpen(false)} onLeavingAnonymously={setLeavingAnonymously} /> : null}
      {autoLock.secondsLeft !== null && !pickerOpen ? (
        <AutoLockWarning secondsLeft={autoLock.secondsLeft} onKeepWorking={() => void autoLock.keepWorking()} />
      ) : null}
    </>
  );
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
        {header}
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
        {header}
        <BlockedView title={t('devices:mode.otherWorkspaceTitle')} text={t('devices:mode.otherWorkspaceText', { workspace: session.workspace.name })}>
          {barButton}
          {signInButton}
        </BlockedView>
      </>
    );
  }

  // Pairing page and sign-in: no device header, no plan check (re-pairing and signing in stay possible).
  if (!router.pathname.startsWith('/workspaces/[workspaceId]')) return <>{children}</>;

  if (!session.plan.devicesIncluded) {
    return (
      <>
        {header}
        <BlockedView title={t('devices:mode.planRequiredTitle')} text={t('devices:mode.planRequiredText')}>
          {signInButton}
        </BlockedView>
      </>
    );
  }
  if (session.plan.status === 'SUSPENDED') {
    return (
      <>
        {header}
        <BlockedView title={t('devices:mode.suspendedTitle')} text={t('devices:mode.suspendedText')}>
          {signInButton}
        </BlockedView>
      </>
    );
  }

  return (
    <>
      {header}
      <React.Fragment key={operatorKey}>{children}</React.Fragment>
    </>
  );
}
