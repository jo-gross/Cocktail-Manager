import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { alertService } from '@lib/alertService';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertApiV1Error } from '@lib/network/apiV1';
import { createProfile, resetProfilePin, updateProfile } from '@lib/network/profiles';
import { MAX_PROFILE_NAME_LENGTH } from '@lib/profiles/config';
import type { StationColor } from '@lib/stations/palette';
import type { ProfileDto } from '@lib/schemas/profiles';
import type { StationDto } from '@lib/schemas/stations';
import { StationToggleChips } from '@components/stations/StationChip';
import { Button, FormControl, Input, Label, LabelText } from '@components/ui';
import { EMPTY_PIN, PinFields, pinProblem, ProfileColorPicker, profileColor, type PinValue } from './ProfileFields';

interface ProfileFormModalProps {
  workspaceId: string;
  stations: StationDto[];
  minPinLength: number;
  /** Edit this staff profile; without it a new one is created (with its PIN). */
  profile?: ProfileDto;
  onChanged: () => void;
}

/** Create or edit a profile without an account (staff): name, colour, stations and, when created, the PIN. */
export function ProfileFormModal({ workspaceId, stations, minPinLength, profile, onChanged }: ProfileFormModalProps) {
  const { t } = useTranslation(['profiles', 'common']);
  const modalContext = useContext(ModalContext);
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [color, setColor] = useState<StationColor | null>(profile ? profileColor(profile.color) : null);
  const [stationIds, setStationIds] = useState<string[]>(profile?.stationIds ?? []);
  const [pin, setPin] = useState<PinValue>(EMPTY_PIN);
  const [saving, setSaving] = useState(false);
  const name = displayName.trim();
  const valid = name.length > 0 && name.length <= MAX_PROFILE_NAME_LENGTH && (profile !== undefined || pinProblem(pin, minPinLength) === null);

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      if (profile) await updateProfile(workspaceId, profile.id, { displayName: name, ...(color ? { color } : {}), stationIds });
      else await createProfile(workspaceId, { displayName: name, ...(color ? { color } : {}), pin: pin.pin, stationIds });
      alertService.success(t('profiles:manage.saved'));
      onChanged();
      modalContext.closeModal();
    } catch (error) {
      alertApiV1Error(error, t('profiles:manage.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex w-full max-w-lg flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="text-2xl font-bold">{profile ? t('profiles:form.editTitle') : t('profiles:form.createTitle')}</div>
      <FormControl>
        <Label htmlFor="profile-name">
          <LabelText>{t('profiles:form.name')}</LabelText>
        </Label>
        <Input
          id="profile-name"
          value={displayName}
          maxLength={MAX_PROFILE_NAME_LENGTH}
          placeholder={t('profiles:form.namePlaceholder')}
          onChange={(event) => setDisplayName(event.target.value)}
          autoFocus
        />
      </FormControl>
      <FormControl>
        <div className="font-semibold">{t('profiles:form.color')}</div>
        <ProfileColorPicker name="profile-color" label={t('profiles:form.color')} value={color} onChange={setColor} allowRandom={!profile} />
      </FormControl>
      {stations.length > 0 ? (
        <FormControl>
          <div className="font-semibold">{t('profiles:form.stations')}</div>
          <StationToggleChips stations={stations} selectedIds={stationIds} label={t('profiles:form.stations')} onChange={setStationIds} />
          <p className="text-xs text-base-content/60">{t('profiles:form.stationsHint')}</p>
        </FormControl>
      ) : null}
      {profile ? null : <PinFields idPrefix="profile" value={pin} minLength={minPinLength} onChange={setPin} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => modalContext.closeModal()} disabled={saving}>
          {t('common:cancel')}
        </Button>
        <Button type="submit" disabled={!valid} loading={saving}>
          {t('common:save')}
        </Button>
      </div>
    </form>
  );
}

/** A new PIN for a profile without an account; the old one is never shown. Its sessions on every device end. */
export function ResetPinModal({
  workspaceId,
  profile,
  minPinLength,
  onChanged,
}: {
  workspaceId: string;
  profile: ProfileDto;
  minPinLength: number;
  onChanged: () => void;
}) {
  const { t } = useTranslation(['profiles', 'common']);
  const modalContext = useContext(ModalContext);
  const [pin, setPin] = useState<PinValue>(EMPTY_PIN);
  const [saving, setSaving] = useState(false);
  const valid = pinProblem(pin, minPinLength) === null;

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      await resetProfilePin(workspaceId, profile.id, pin.pin);
      alertService.success(t('profiles:manage.pinReset'));
      onChanged();
      modalContext.closeModal();
    } catch (error) {
      alertApiV1Error(error, t('profiles:manage.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex w-full max-w-lg flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="text-2xl font-bold">{t('profiles:manage.resetPinTitle', { name: profile.displayName })}</div>
      <p className="text-sm text-base-content/70">{t('profiles:manage.resetPinText')}</p>
      <PinFields idPrefix="reset-pin" value={pin} minLength={minPinLength} onChange={setPin} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => modalContext.closeModal()} disabled={saving}>
          {t('common:cancel')}
        </Button>
        <Button type="submit" disabled={!valid} loading={saving}>
          {t('profiles:manage.resetPin')}
        </Button>
      </div>
    </form>
  );
}
