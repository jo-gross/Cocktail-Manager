import React, { useContext, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaArrowRight } from 'react-icons/fa';
import { authClient } from '@lib/auth-client';
import { alertService } from '@lib/alertService';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError, alertApiV1Error } from '@lib/network/apiV1';
import { pairThisDevice } from '@lib/network/devices';
import { clearOfflineData } from '@lib/offline/invalidation';
import { formatPairingCode, normalizePairingCode } from '@lib/devices/pairingCode';
import { Alert, Button, FormControl, Input, Label, LabelText } from '@components/ui';

/** What the code field shows while typing: upper case, `XXXX-XXXX` once 8 valid characters are entered. */
function displayCode(input: string): string {
  const normalized = normalizePairingCode(input);
  return normalized ? formatPairingCode(normalized) : input.toUpperCase();
}

/**
 * "Als Bar-Gerät anmelden": pairs this browser with a device code (start page and `/geraet?code=…`). A signed-in
 * person is signed out after pairing, so the browser works as the device; the bar view opens afterwards.
 */
export function DevicePairForm({ initialCode = '', autoFocus = false }: { initialCode?: string; autoFocus?: boolean }) {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const [code, setCode] = useState(() => displayCode(initialCode));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = userContext.user !== undefined;
  const valid = normalizePairingCode(code) !== null;

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { workspaceId } = await pairThisDevice(code);
      // A new device starts without the data of whoever used this browser before.
      await clearOfflineData().catch(console.error);
      if (signedIn) await authClient.signOut();
      await userContext.refreshDevice();
      // After the navigation: a route change clears the alerts.
      await router.replace(`/workspaces/${workspaceId}`);
      alertService.success(t('devices:pair.success'));
    } catch (caught) {
      if (caught instanceof ApiV1RequestError && caught.code === 'PAIRING_FAILED') setError(t('devices:pair.failed'));
      else if (caught instanceof ApiV1RequestError && caught.code === 'TOO_MANY_ATTEMPTS') setError(t('devices:pair.tooManyAttempts'));
      // Plan refusals open the plan dialog (apiV1Fetch); everything else gets a message.
      else if (!(caught instanceof ApiV1RequestError && caught.status === 402)) alertApiV1Error(caught, t('devices:pair.error'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className="flex w-full flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <FormControl>
        <Label htmlFor="device-pair-code">
          <LabelText>{t('devices:pair.code')}</LabelText>
        </Label>
        <Input
          id="device-pair-code"
          className="w-full text-center font-mono text-2xl tracking-widest"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          spellCheck={false}
          autoFocus={autoFocus}
          maxLength={12}
          placeholder={t('devices:pair.codePlaceholder')}
          value={code}
          onChange={(event) => {
            setCode(displayCode(event.target.value));
            setError(null);
          }}
        />
      </FormControl>
      {signedIn ? <p className="text-sm text-base-content/70">{t('devices:pair.signedInHint')}</p> : null}
      {error ? (
        <Alert variant="error" role="alert">
          {error}
        </Alert>
      ) : null}
      <Button type="submit" size="md" className="min-h-12 w-full text-base" disabled={!valid} loading={submitting}>
        {signedIn ? t('devices:pair.submitAndSignOut') : t('devices:pair.submit')}
        <FaArrowRight />
      </Button>
    </form>
  );
}
