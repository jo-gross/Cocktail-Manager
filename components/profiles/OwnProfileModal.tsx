import React, { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { alertService } from '@lib/alertService';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { getOwnProfile, removeOwnProfile, setOwnProfile } from '@lib/network/profiles';
import { Role } from '@generated/prisma/client';
import { MAX_PROFILE_NAME_LENGTH } from '@lib/profiles/config';
import { MANAGER_MIN_PIN_LENGTH } from '@lib/profiles/pin';
import type { StationColor } from '@lib/stations/palette';
import type { OwnProfileDto } from '@lib/schemas/profiles';
import { Alert, Button, FormControl, Input, Label, LabelText, Loading } from '@components/ui';
import { EMPTY_PIN, PinFields, pinProblem, ProfileColorPicker, profileColor, type PinValue } from './ProfileFields';

/**
 * "Mein Bar-Profil": the member's own profile in this bar, to sign in on its bar devices with a PIN. On a device the
 * member acts with their role, at most MANAGER. Setting a new PIN ends the profile's sessions on every device and lifts
 * its PIN locks. A member with MANAGER or above needs a PIN of at least 6 digits (the form explains why).
 */
export function OwnProfileModal({ workspaceId, onChanged }: { workspaceId: string; onChanged?: () => void }) {
  const { t } = useTranslation(['profiles', 'common']);
  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const accountName = userContext.user?.name || userContext.user?.email;
  const [own, setOwn] = useState<OwnProfileDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [color, setColor] = useState<StationColor | null>(null);
  const [pin, setPin] = useState<PinValue>(EMPTY_PIN);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getOwnProfile(workspaceId)
      .then((result) => {
        if (cancelled) return;
        setOwn(result);
        setDisplayName(result.profile?.displayName ?? userContext.user?.name ?? '');
        if (result.profile) setColor(profileColor(result.profile.color));
      })
      .catch((error) => {
        console.error('OwnProfileModal', error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, userContext.user?.name]);

  if (failed) return <Alert variant="error">{t('profiles:own.loadError')}</Alert>;
  if (!own) return <Loading />;

  // A MANAGER member whose PIN is too short for the devices sets a new one with the next save.
  const needsPin = !own.profile || own.profile.archived || own.profile.pinUpdateRequired;
  const name = displayName.trim();
  const valid = name.length > 0 && name.length <= MAX_PROFILE_NAME_LENGTH && pinProblem(pin, own.minPinLength, !needsPin) === null;

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      setOwn(await setOwnProfile(workspaceId, { displayName: name, ...(color ? { color } : {}), ...(pin.pin ? { pin: pin.pin } : {}) }));
      setPin(EMPTY_PIN);
      alertService.success(t('profiles:own.saved'));
      modalContext.closeModal();
      onChanged?.();
    } catch (error) {
      alertApiV1Error(error, t('profiles:own.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await removeOwnProfile(workspaceId);
      alertService.success(t('profiles:own.removed'));
      modalContext.closeModal();
      onChanged?.();
    } catch (error) {
      alertApiV1Error(error, t('profiles:own.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex w-full max-w-lg flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div>
        <h2 className="text-2xl font-bold">{t('profiles:own.title')}</h2>
        {accountName ? <p className="text-sm text-base-content/70">{t('profiles:own.account', { name: accountName })}</p> : null}
      </div>
      <p className="text-sm text-base-content/70">{t('profiles:own.intro', { workspace: userContext.workspace?.name ?? '' })}</p>
      {own.profile?.archived ? <Alert variant="info">{t('profiles:own.archived')}</Alert> : null}
      {own.profile?.hardLocked ? (
        <Alert variant="warning">{t('profiles:own.hardLocked')}</Alert>
      ) : own.profile?.lockedUntil ? (
        <Alert variant="warning">{t('profiles:own.locked')}</Alert>
      ) : null}
      {own.profile?.pinUpdateRequired ? <Alert variant="warning">{t('profiles:own.pinUpdateRequired', { count: own.minPinLength })}</Alert> : null}

      <FormControl>
        <Label htmlFor="own-profile-name">
          <LabelText>{t('profiles:form.name')}</LabelText>
        </Label>
        <Input id="own-profile-name" value={displayName} maxLength={MAX_PROFILE_NAME_LENGTH} onChange={(event) => setDisplayName(event.target.value)} />
      </FormControl>
      <FormControl>
        <div className="font-semibold">{t('profiles:form.color')}</div>
        <ProfileColorPicker name="own-profile-color" label={t('profiles:form.color')} value={color} onChange={setColor} allowRandom={!own.profile} />
      </FormControl>
      {userContext.isUserPermitted(Role.MANAGER) ? (
        <p className="text-sm text-base-content/70" data-testid="own-profile-manager-rule">
          {t('profiles:own.managerPinRule', { count: Math.max(own.minPinLength, MANAGER_MIN_PIN_LENGTH) })}
        </p>
      ) : null}
      <PinFields idPrefix="own-profile" value={pin} minLength={own.minPinLength} optional={!needsPin} onChange={setPin} />

      <div className="flex flex-wrap justify-between gap-2">
        {own.profile && !own.profile.archived ? (
          <Button type="button" variant="outline-error" disabled={saving} onClick={() => void remove()}>
            {t('profiles:own.remove')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => modalContext.closeModal()} disabled={saving}>
            {t('common:cancel')}
          </Button>
          <Button type="submit" disabled={!valid} loading={saving}>
            {t('common:save')}
          </Button>
        </div>
      </div>
    </form>
  );
}
