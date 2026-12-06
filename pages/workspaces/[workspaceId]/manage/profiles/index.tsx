import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaArchive, FaKey, FaLockOpen, FaPen, FaPlus, FaUndo, FaUser } from 'react-icons/fa';
import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { FormSection } from '@components/forms/FormSection';
import { SettingsSectionSkeleton } from '@components/settings/SettingsSection';
import { ConfirmActionModal } from '@components/modals/ConfirmActionModal';
import { OwnProfileModal } from '@components/profiles/OwnProfileModal';
import { ProfileFormModal, ResetPinModal } from '@components/profiles/ProfileFormModal';
import { StationChip } from '@components/stations/StationChip';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { UserContext } from '@lib/context/UserContextProvider';
import { withPagePermission } from '@middleware/ui/withPagePermission';
import { alertService } from '@lib/alertService';
import { formatDateTimeShort } from '@lib/DateUtils';
import { alertApiV1Error } from '@lib/network/apiV1';
import { archiveProfile, listProfiles, unlockProfile, updateProfile } from '@lib/network/profiles';
import { getStations } from '@lib/network/stations';
import { parseDeviceDefaults } from '@lib/profiles/defaults';
import { MAX_PROFILES } from '@lib/profiles/config';
import type { ProfileDto } from '@lib/schemas/profiles';
import type { StationDto } from '@lib/schemas/stations';
import { Alert, Badge, Button, Checkbox, Label, LabelText } from '@components/ui';

/**
 * Verwaltung → Profile (managers; never on a bar device): the people who sign in on the bar's devices with a PIN. Staff
 * without an account are created and kept here. Members edit their own profile through "Mein Bar-Profil".
 * PINs are never shown.
 */
function ProfilesPage() {
  const { t } = useTranslation(['profiles', 'devices', 'nav', 'common']);
  const router = useRouter();
  const workspaceId = typeof router.query.workspaceId === 'string' ? router.query.workspaceId : undefined;
  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const { minPinLength, attributeProfiles } = parseDeviceDefaults(userContext.workspace?.settings ?? {});

  const [profileList, setProfileList] = useState<{ workspaceId: string; profiles: ProfileDto[] | null }>();
  const [stations, setStations] = useState<StationDto[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((previous) => previous + 1), []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    Promise.all([listProfiles(workspaceId), getStations(workspaceId)])
      .then(([profileList, stationList]) => {
        if (cancelled) return;
        setProfileList({ workspaceId, profiles: profileList });
        setStations(stationList);
      })
      .catch(() => {
        if (cancelled) return;
        setProfileList({ workspaceId, profiles: null });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, version]);

  const stationById = useMemo(() => new Map(stations.map((station) => [station.id, station])), [stations]);
  const profiles = profileList?.workspaceId === workspaceId ? profileList?.profiles : undefined;
  const activeCount = (profiles ?? []).filter((profile) => !profile.archivedAt).length;
  const shown = (profiles ?? []).filter((profile) => showArchived || !profile.archivedAt);
  const userId = userContext.user?.id;
  const ownProfile = userId ? profiles?.find((profile) => profile.member?.id === userId) : undefined;
  const openOwnProfile = () => {
    if (workspaceId) modalContext.openModal(<OwnProfileModal workspaceId={workspaceId} onChanged={reload} />);
  };

  const run = async (profile: ProfileDto, action: () => Promise<unknown>, success: string) => {
    setBusy(profile.id);
    try {
      await action();
      alertService.success(success);
      reload();
    } catch (error) {
      alertApiV1Error(error, t('profiles:manage.saveError'));
    } finally {
      setBusy(null);
    }
  };

  const confirmArchive = (profile: ProfileDto) =>
    modalContext.openModal(
      <ConfirmActionModal
        title={t('profiles:manage.archiveTitle', { name: profile.displayName })}
        message={t('profiles:manage.archiveText')}
        confirmLabel={t('profiles:manage.archive')}
        confirmVariant="error"
        onConfirm={() => run(profile, () => archiveProfile(workspaceId!, profile.id), t('profiles:manage.archived'))}
      />,
    );

  return (
    <ManageEntityLayout backLink={`/workspaces/${workspaceId}/manage`} title={t('nav:profiles')}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 md:gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 text-sm text-base-content/70">{t('profiles:manage.intro')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!workspaceId || !profiles || activeCount >= MAX_PROFILES}
              onClick={() =>
                workspaceId &&
                modalContext.openModal(<ProfileFormModal workspaceId={workspaceId} stations={stations} minPinLength={minPinLength} onChanged={reload} />)
              }
            >
              <FaPlus aria-hidden />
              {t('profiles:manage.add')}
            </Button>
          </div>
        </div>
        {profiles && userId && (!ownProfile || ownProfile.archivedAt) ? (
          <FormSection
            title={
              <>
                <FaUser aria-hidden className="text-sm text-primary" />
                {t('profiles:own.title')}
              </>
            }
            description={
              activeCount >= MAX_PROFILES ? t('profiles:manage.ownLimit') : ownProfile ? t('profiles:own.archived') : t('profiles:manage.ownMissing')
            }
            className="bg-primary/5"
            actions={
              <Button type="button" size="sm" variant="outline" disabled={activeCount >= MAX_PROFILES} onClick={openOwnProfile}>
                {ownProfile ? t('profiles:manage.ownRestore') : t('profiles:manage.ownCreate')}
              </Button>
            }
          />
        ) : null}
        {profiles === undefined ? (
          <SettingsSectionSkeleton rows={3} />
        ) : profiles === null ? (
          <Alert variant="error">{t('profiles:manage.loadError')}</Alert>
        ) : (
          <FormSection
            title={t('profiles:manage.title')}
            description={t('profiles:manage.description')}
            badge={
              <Badge variant="ghost" size="sm">
                {t('profiles:manage.count', { count: activeCount, max: MAX_PROFILES })}
              </Badge>
            }
          >
            <div className="flex flex-col gap-3">
              {profiles.some((profile) => profile.archivedAt) ? (
                <Label className="flex-row items-center gap-2 self-start">
                  <Checkbox checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
                  <LabelText>{t('profiles:manage.showArchived')}</LabelText>
                </Label>
              ) : null}
              {shown.length === 0 ? (
                <div className="rounded-xl border border-dashed border-base-300 p-6 text-center">{t('profiles:manage.empty')}</div>
              ) : (
                <ul className="flex flex-col divide-y divide-base-300 rounded-xl border border-base-300">
                  {shown.map((profile) => {
                    const staff = profile.kind === 'staff';
                    const isOwn = ownProfile?.id === profile.id;
                    const profileStations = profile.stationIds.flatMap((id) => {
                      const station = stationById.get(id);
                      return station ? [station] : [];
                    });
                    return (
                      <li key={profile.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between" data-profile-id={profile.id}>
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span aria-hidden className="h-3 w-3 rounded-full" style={{ backgroundColor: profile.color }} />
                            <span className="font-semibold">{profile.displayName}</span>
                            {isOwn ? (
                              <Badge variant="primary" size="sm">
                                <FaUser aria-hidden />
                                {t('profiles:manage.ownBadge')}
                              </Badge>
                            ) : null}
                            <Badge variant="ghost" size="sm">
                              {staff ? t('profiles:manage.kindStaff') : t('profiles:manage.kindMember')}
                            </Badge>
                            {profile.archivedAt ? (
                              <Badge variant="ghost" size="sm">
                                {t('profiles:manage.archivedBadge')}
                              </Badge>
                            ) : null}
                            {profile.hardLocked ? (
                              <Badge variant="warning" size="sm" data-testid="profile-hard-locked">
                                {t('profiles:manage.hardLocked')}
                              </Badge>
                            ) : profile.lockedUntil ? (
                              <Badge variant="warning" size="sm">
                                {t('profiles:manage.lockedUntil', { date: formatDateTimeShort(new Date(profile.lockedUntil)) })}
                              </Badge>
                            ) : null}
                          </div>
                          {staff ? null : (
                            <span className="text-sm text-base-content/70">
                              {profile.member
                                ? t('profiles:manage.memberOf', { name: profile.member.name || t('devices:manage.unknownPerson') })
                                : t('profiles:manage.memberGone')}
                            </span>
                          )}
                          <div className="flex flex-wrap gap-1">
                            {profileStations.length > 0 ? (
                              profileStations.map((station) => <StationChip key={station.id} station={station} />)
                            ) : (
                              <span className="text-sm text-base-content/60">{t('profiles:manage.allDevices')}</span>
                            )}
                          </div>
                          {/* The last sign-in is kept only while the bar attributes profiles ("Personen zuordnen"). */}
                          {attributeProfiles ? (
                            <span className="text-xs text-base-content/60">
                              {profile.lastUsedAt
                                ? t('profiles:manage.lastUsed', { date: formatDateTimeShort(new Date(profile.lastUsedAt)) })
                                : t('profiles:manage.neverUsed')}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {isOwn && !profile.archivedAt ? (
                            <Button type="button" variant="outline" size="sm" onClick={openOwnProfile}>
                              <FaPen aria-hidden />
                              {t('profiles:manage.ownEdit')}
                            </Button>
                          ) : null}
                          {profile.lockedUntil || profile.hardLocked ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy === profile.id}
                              onClick={() => void run(profile, () => unlockProfile(workspaceId!, profile.id), t('profiles:manage.unlocked'))}
                            >
                              <FaLockOpen aria-hidden />
                              {t('profiles:manage.unlock')}
                            </Button>
                          ) : null}
                          {staff && !profile.archivedAt ? (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  modalContext.openModal(
                                    <ProfileFormModal
                                      workspaceId={workspaceId!}
                                      stations={stations}
                                      minPinLength={minPinLength}
                                      profile={profile}
                                      onChanged={reload}
                                    />,
                                  )
                                }
                              >
                                <FaPen aria-hidden />
                                {t('profiles:manage.edit')}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  modalContext.openModal(
                                    <ResetPinModal workspaceId={workspaceId!} profile={profile} minPinLength={minPinLength} onChanged={reload} />,
                                  )
                                }
                              >
                                <FaKey aria-hidden />
                                {t('profiles:manage.resetPin')}
                              </Button>
                              <Button type="button" variant="outline-error" size="sm" disabled={busy === profile.id} onClick={() => confirmArchive(profile)}>
                                <FaArchive aria-hidden />
                                {t('profiles:manage.archive')}
                              </Button>
                            </>
                          ) : null}
                          {staff && profile.archivedAt ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy === profile.id || activeCount >= MAX_PROFILES}
                              onClick={() =>
                                void run(profile, () => updateProfile(workspaceId!, profile.id, { archived: false }), t('profiles:manage.restored'))
                              }
                            >
                              <FaUndo aria-hidden />
                              {t('profiles:manage.restore')}
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </FormSection>
        )}
      </div>
    </ManageEntityLayout>
  );
}

export default withPagePermission(['MANAGER'], ProfilesPage, '/workspaces/[workspaceId]/manage');
