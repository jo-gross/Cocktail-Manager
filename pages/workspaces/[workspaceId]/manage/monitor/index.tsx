import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { $Enums, Role } from '@generated/prisma/client';
import { alertService } from '@lib/alertService';
import { FaShareAlt } from 'react-icons/fa';
import { UploadDropZone } from '@components/UploadDropZone';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { UserContext } from '@lib/context/UserContextProvider';
import { withPagePermission } from '@middleware/ui/withPagePermission';
import { NextPageWithPullToRefresh } from '../../../../../types/next';
import MonitorFormat = $Enums.MonitorFormat;
import { Button, Card, CardBody, CardTitle, Checkbox, FormControl, Input, Label, LabelText, Loading as UiLoading, Radio } from '@components/ui';
import { SignageSlideList } from '@components/signage/SignageSlideList';
import {
  ExclusiveConflict,
  SignageBackgroundMode,
  SignageFormatView,
  SignageSettingsUpdatePayload,
  SignageSlideFilterState,
  SignageSlideView,
} from '@lib/signage/types';
import { processSignageFiles } from '@lib/signage/processSignageFiles';
import { SignageSlideBulkActions } from '@components/signage/SignageSlideBulkActions';
import { SignageSlideFilter } from '@components/signage/SignageSlideFilter';
import { SignageMonitorPreview } from '@components/signage/SignageMonitorPreview';
import { filterSlidesForAdmin } from '@lib/signage/filterSlidesForAdmin';
import { alertApiV1Error, ApiV1RequestError } from '@lib/network/apiV1';
import type { SignageKeyDto, SignageSlideDto } from '@lib/schemas/signage';
import { SignageKeySection } from '@components/signage/SignageKeySection';
import {
  createGuestMenuSignageSlide,
  createSignageSlides,
  deleteSignageSlide,
  getSignageKey,
  getSignagePreviewAccessTokens,
  getSignageSettings,
  patchSignageSlides,
  updateGuestMenuSignageSlide,
  updateSignageSettings,
} from '@lib/network/signage';
import { getGuestMenus } from '@lib/network/guestMenus';
import type { GuestMenuSummaryDto } from '@lib/schemas/guestMenus';
import { GuestMenuSlideForm, type GuestMenuSlideFormValue } from '@components/signage/GuestMenuSlideForm';
import { FaListAlt } from 'react-icons/fa';
import { isFormDirty } from '@lib/forms/formDirty';

interface SignageFormatState {
  slides: SignageSlideView[];
  backgroundColor?: string | null;
  backgroundMode: SignageBackgroundMode;
  slideDurationSeconds: number;
  mirrorSourceFormat?: MonitorFormat | null;
}

/** Maps v1 slide DTOs (`imageUrl`) onto the admin view model (`content` as Image src). */
function toSignageSlideView(slide: SignageSlideDto): SignageSlideView {
  return {
    id: slide.id,
    content: slide.imageUrl ?? '',
    type: slide.type,
    guestMenuId: slide.guestMenuId,
    guestMenuName: slide.guestMenuName,
    options: slide.options,
    order: slide.order,
    enabled: slide.enabled,
    weekdays: slide.weekdays,
    validFrom: slide.validFrom,
    validTo: slide.validTo,
    dateExclusive: slide.dateExclusive,
  };
}

const defaultFormatState = (): SignageFormatState => ({
  slides: [],
  backgroundColor: undefined,
  backgroundMode: 'COLOR',
  slideDurationSeconds: 10,
  mirrorSourceFormat: null,
});

const defaultFilterState = (): SignageSlideFilterState => ({
  mode: 'all',
});

function formatLabel(format: MonitorFormat, translate: (key: 'manage:monitor.landscape' | 'manage:monitor.portrait') => string): string {
  return format === MonitorFormat.LANDSCAPE ? translate('manage:monitor.landscape') : translate('manage:monitor.portrait');
}

function otherFormat(format: MonitorFormat): MonitorFormat {
  return format === MonitorFormat.LANDSCAPE ? MonitorFormat.PORTRAIT : MonitorFormat.LANDSCAPE;
}

function formatPayloadKey(format: MonitorFormat): 'landscape' | 'portrait' {
  return format === MonitorFormat.LANDSCAPE ? 'landscape' : 'portrait';
}

class SignagePatchError extends Error {
  conflicts?: ExclusiveConflict[];

  constructor(message: string, conflicts?: ExclusiveConflict[]) {
    super(message);
    this.conflicts = conflicts;
  }
}

async function patchSlides(
  workspaceId: string,
  payload: {
    slideIds: string[];
    enabled?: boolean;
    weekdays?: number[];
    validFrom?: string | null;
    validTo?: string | null;
    dateExclusive?: boolean;
  },
) {
  try {
    const slides = await patchSignageSlides(workspaceId, payload);
    return slides.map(toSignageSlideView);
  } catch (error) {
    if (error instanceof ApiV1RequestError) {
      const conflicts = (error.issues as { conflicts?: ExclusiveConflict[] } | undefined)?.conflicts;
      throw new SignagePatchError(error.message || 'Failed to update slides', conflicts);
    }
    throw error;
  }
}

/** Adds menu name/slug (admin list + live preview) from the workspace's guest menus. */
function withGuestMenuInfo(slides: SignageSlideView[], guestMenus: GuestMenuSummaryDto[]): SignageSlideView[] {
  if (!slides.some((slide) => slide.type === 'GUEST_MENU')) return slides;
  const byId = new Map(guestMenus.map((menu) => [menu.id, menu]));
  return slides.map((slide) => {
    if (slide.type !== 'GUEST_MENU' || !slide.guestMenuId) return slide;
    const menu = byId.get(slide.guestMenuId);
    return { ...slide, guestMenuName: menu?.name ?? slide.guestMenuName ?? null, guestMenuSlug: menu?.slug ?? slide.guestMenuSlug ?? null };
  });
}

function buildFormatPayload(state: SignageFormatState): SignageSettingsUpdatePayload['landscape'] {
  return {
    slides: state.slides.map((slide, order) => ({ id: slide.id, order })),
    backgroundColor: state.backgroundColor ?? null,
    backgroundMode: state.backgroundMode,
    slideDurationSeconds: state.slideDurationSeconds,
    mirrorSourceFormat: state.mirrorSourceFormat ?? null,
  };
}

/**
 * Order, duration and background are only persisted by "save order and duration" – uploads, deletes,
 * toggles and mirroring are saved immediately, so only slides known on both sides are compared.
 */
function isSignageFormatDirty(current: SignageFormatState, saved: SignageFormatState): boolean {
  const toComparable = (state: SignageFormatState, comparedIds: Set<string>) => ({
    slideOrder: state.slides.map((slide) => slide.id).filter((id) => comparedIds.has(id)),
    backgroundColor: state.backgroundColor,
    backgroundMode: state.backgroundMode,
    slideDurationSeconds: state.slideDurationSeconds,
  });
  return isFormDirty(
    toComparable(current, new Set(saved.slides.map((slide) => slide.id))),
    toComparable(saved, new Set(current.slides.map((slide) => slide.id))),
  );
}

function SignageFormatEditor({
  title,
  workspaceId,
  format,
  state,
  sourceSlides,
  uploading,
  selectedIds,
  filter,
  onStateChange,
  onFilesSelected,
  onToggleSelect,
  onToggleSelectAll,
  onFilterChange,
  onClearSelection,
  onMirrorChange,
  guestMenus,
}: {
  title: string;
  workspaceId: string;
  format: MonitorFormat;
  state: SignageFormatState;
  sourceSlides: SignageSlideView[];
  uploading: boolean;
  selectedIds: Set<string>;
  filter: SignageSlideFilterState;
  onStateChange: (state: SignageFormatState) => void;
  onFilesSelected: (files: File[]) => Promise<void>;
  onToggleSelect: (slideId: string) => void;
  onToggleSelectAll: (slideIds: string[]) => void;
  onFilterChange: (filter: SignageSlideFilterState) => void;
  onClearSelection: () => void;
  onMirrorChange: (mirrorSourceFormat: MonitorFormat | null) => Promise<void>;
  guestMenus: GuestMenuSummaryDto[];
}) {
  const { t } = useTranslation(['manage', 'common', 'monitor']);
  const [addingGuestMenuSlide, setAddingGuestMenuSlide] = useState(false);
  const isMirroring = Boolean(state.mirrorSourceFormat);
  const filteredSlides = useMemo(() => withGuestMenuInfo(filterSlidesForAdmin(state.slides, filter), guestMenus), [state.slides, filter, guestMenus]);
  const previewSlides = useMemo(
    () => withGuestMenuInfo(isMirroring ? sourceSlides : state.slides, guestMenus),
    [isMirroring, sourceSlides, state.slides, guestMenus],
  );
  const formMenus = useMemo(
    () => guestMenus.map((menu) => ({ id: menu.id, name: menu.name, isPublished: menu.isPublished, locales: menu.locales })),
    [guestMenus],
  );
  const formatView: SignageFormatView = {
    workspaceId,
    format,
    backgroundColor: state.backgroundColor ?? null,
    backgroundMode: state.backgroundMode,
    slideDurationSeconds: state.slideDurationSeconds,
    mirrorSourceFormat: state.mirrorSourceFormat ?? null,
    slides: previewSlides,
  };

  const updateSlidesInState = (updatedSlides: SignageSlideView[]) => {
    const byId = new Map(updatedSlides.map((slide) => [slide.id, slide]));
    onStateChange({
      ...state,
      slides: state.slides.map((slide) => byId.get(slide.id) ?? slide),
    });
  };

  const handlePatchError = (error: unknown) => {
    if (error instanceof SignagePatchError) {
      const conflictLabels = error.conflicts?.map((conflict) => conflict.label).join(', ');
      alertService.error(
        conflictLabels
          ? t('manage:monitor.errorExclusiveOverlapWith', { labels: conflictLabels })
          : (error.message ?? t('manage:monitor.errorExclusiveOverlap')),
      );
      return;
    }
    alertService.error(t('manage:monitor.errorUpdateSlides'));
  };

  const handleToggleEnabled = async (slideId: string, enabled: boolean) => {
    try {
      const updated = await patchSlides(workspaceId, { slideIds: [slideId], enabled });
      updateSlidesInState(updated);
    } catch (error) {
      handlePatchError(error);
    }
  };

  const handleDelete = async (slideId: string) => {
    try {
      await deleteSignageSlide(workspaceId, slideId);
      onStateChange({
        ...state,
        slides: state.slides.filter((slide) => slide.id !== slideId),
      });
      onClearSelection();
    } catch (error) {
      alertApiV1Error(error, t('manage:monitor.errorDelete'));
    }
  };

  const handleBulkApply = async (payload: { weekdays: number[]; validFrom: string | null; validTo: string | null; dateExclusive: boolean }) => {
    try {
      const updated = await patchSlides(workspaceId, {
        slideIds: Array.from(selectedIds),
        weekdays: payload.weekdays,
        validFrom: payload.validFrom,
        validTo: payload.validTo,
        dateExclusive: payload.dateExclusive,
      });
      updateSlidesInState(updated);
      alertService.success(t('manage:monitor.scheduleUpdated'));
    } catch (error) {
      handlePatchError(error);
    }
  };

  const handleSlideScheduleApply = async (
    slideId: string,
    payload: { weekdays: number[]; validFrom: string | null; validTo: string | null; dateExclusive: boolean },
  ) => {
    try {
      const updated = await patchSlides(workspaceId, {
        slideIds: [slideId],
        weekdays: payload.weekdays,
        validFrom: payload.validFrom,
        validTo: payload.validTo,
        dateExclusive: payload.dateExclusive,
      });
      updateSlidesInState(updated);
      alertService.success(t('manage:monitor.scheduleUpdated'));
    } catch (error) {
      handlePatchError(error);
      throw error;
    }
  };

  const handleBulkEnable = async (enabled: boolean) => {
    try {
      const updated = await patchSlides(workspaceId, {
        slideIds: Array.from(selectedIds),
        enabled,
      });
      updateSlidesInState(updated);
      alertService.success(enabled ? t('manage:monitor.slidesEnabled') : t('manage:monitor.slidesDisabled'));
    } catch (error) {
      handlePatchError(error);
    }
  };

  const handleAddGuestMenuSlide = async (value: GuestMenuSlideFormValue) => {
    try {
      const created = await createGuestMenuSignageSlide(workspaceId, { format, guestMenuId: value.guestMenuId, options: value.options });
      onStateChange({ ...state, slides: [...state.slides, toSignageSlideView(created)] });
      setAddingGuestMenuSlide(false);
      alertService.success(t('monitor:guestMenuSlide.created'));
    } catch (error) {
      alertApiV1Error(error, t('monitor:guestMenuSlide.errorCreate'));
    }
  };

  const handleUpdateGuestMenuSlide = async (slideId: string, value: GuestMenuSlideFormValue, close: () => void) => {
    try {
      const updated = await updateGuestMenuSignageSlide(workspaceId, slideId, { guestMenuId: value.guestMenuId, options: value.options });
      updateSlidesInState([toSignageSlideView(updated)].map((slide) => ({ ...state.slides.find((entry) => entry.id === slideId)!, ...slide })));
      close();
      alertService.success(t('monitor:guestMenuSlide.updated'));
    } catch (error) {
      alertApiV1Error(error, t('monitor:guestMenuSlide.errorUpdate'));
    }
  };

  const sourceLabel = formatLabel(otherFormat(format), (key) => t(key));

  return (
    <div className="flex flex-col gap-3">
      <div className="font-medium">{title}</div>

      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={isMirroring} onChange={() => onMirrorChange(isMirroring ? null : otherFormat(format))} />
        <span>{t('manage:monitor.mirrorSameContent', { format: sourceLabel })}</span>
      </label>

      {isMirroring ? (
        <div className="rounded-lg border border-base-300/60 bg-base-200/40 p-3 text-sm text-base-content/70">
          {t('manage:monitor.mirrorContentFrom', { format: sourceLabel })}
        </div>
      ) : (
        <>
          <UploadDropZone
            multiple
            accept="image/*,application/pdf"
            label={t('manage:monitor.chooseFiles')}
            hint={t('manage:monitor.fileHintFormats')}
            maxUploadSize={t('manage:monitor.maxPerImage')}
            onSelectedFilesChanged={() => undefined}
            onFilesSelected={onFilesSelected}
          />
          {addingGuestMenuSlide ? (
            <GuestMenuSlideForm
              menus={formMenus}
              submitLabel={t('monitor:guestMenuSlide.add')}
              onSubmit={handleAddGuestMenuSlide}
              onCancel={() => setAddingGuestMenuSlide(false)}
            />
          ) : (
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setAddingGuestMenuSlide(true)}>
              <FaListAlt /> {t('monitor:guestMenuSlide.add')}
            </Button>
          )}
          {uploading ? (
            <div className="flex items-center gap-2 text-sm text-base-content/70">
              <UiLoading size="sm" />
              {t('manage:monitor.uploadingFiles')}
            </div>
          ) : null}

          <SignageSlideFilter value={filter} onChange={onFilterChange} />

          <SignageSlideBulkActions
            selectedCount={selectedIds.size}
            onApply={handleBulkApply}
            onDisable={() => handleBulkEnable(false)}
            onEnable={() => handleBulkEnable(true)}
            onClearSelection={onClearSelection}
          />

          <SignageSlideList
            slides={filteredSlides}
            selectedIds={selectedIds}
            onChange={(slides) => {
              const filteredIds = new Set(filteredSlides.map((slide) => slide.id));
              const reorderedVisible = slides;
              const hiddenSlides = state.slides.filter((slide) => !filteredIds.has(slide.id));
              onStateChange({
                ...state,
                slides: [...reorderedVisible, ...hiddenSlides].map((slide, index) => ({ ...slide, order: index })),
              });
            }}
            onToggleSelect={onToggleSelect}
            onToggleSelectAll={() => onToggleSelectAll(filteredSlides.map((slide) => slide.id))}
            onToggleEnabled={handleToggleEnabled}
            onDelete={handleDelete}
            onScheduleApply={handleSlideScheduleApply}
            renderGuestMenuEditor={(slide, close) => (
              <GuestMenuSlideForm
                menus={formMenus}
                initialValue={{ guestMenuId: slide.guestMenuId ?? null, options: slide.options ?? {} }}
                submitLabel={t('common:save')}
                onSubmit={(value) => handleUpdateGuestMenuSlide(slide.id, value, close)}
                onCancel={close}
              />
            )}
          />
        </>
      )}

      <FormControl>
        <Label>
          <LabelText>{t('manage:monitor.slideDurationSeconds')}</LabelText>
        </Label>
        <Input
          type="number"
          min={1}
          max={300}
          disabled={!isMirroring && state.slides.length === 0}
          value={state.slideDurationSeconds}
          onChange={(event) =>
            onStateChange({
              ...state,
              slideDurationSeconds: Math.max(1, Number(event.target.value) || 10),
            })
          }
        />
      </FormControl>
      <FormControl>
        <Label>
          <LabelText>{t('manage:monitor.background')}</LabelText>
        </Label>
        <div className="flex flex-col gap-2">
          <Label className="flex-row items-center gap-2">
            <Radio
              name={`background-mode-${format}`}
              value="COLOR"
              checked={state.backgroundMode === 'COLOR'}
              disabled={!isMirroring && state.slides.length === 0}
              onChange={() => onStateChange({ ...state, backgroundMode: 'COLOR' })}
            />
            <LabelText>{t('manage:monitor.color')}</LabelText>
          </Label>
          <Label className="flex-row items-center gap-2">
            <Radio
              name={`background-mode-${format}`}
              value="BLURRED"
              checked={state.backgroundMode === 'BLURRED'}
              disabled={!isMirroring && state.slides.length === 0}
              onChange={() => onStateChange({ ...state, backgroundMode: 'BLURRED' })}
            />
            <LabelText>{t('manage:monitor.blurredBackground')}</LabelText>
          </Label>
        </div>
      </FormControl>
      {state.backgroundMode === 'COLOR' ? (
        <FormControl>
          <Label>
            <LabelText>{t('common:backgroundColor')}</LabelText>
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative h-11 w-full min-w-32 overflow-hidden rounded-lg border border-base-300 sm:w-32">
              <Input
                type="color"
                disabled={!isMirroring && state.slides.length === 0}
                value={state.backgroundColor ?? '#000000'}
                onChange={(event) => onStateChange({ ...state, backgroundColor: event.target.value })}
                bordered={false}
                className="absolute inset-0 h-full min-h-0 w-full cursor-pointer border-0 bg-transparent p-0 [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={(!isMirroring && state.slides.length === 0) || state.backgroundColor == null}
              onClick={() => onStateChange({ ...state, backgroundColor: null })}
            >
              {t('manage:monitor.removeColor')}
            </Button>
          </div>
        </FormControl>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="text-sm font-medium">{t('manage:monitor.livePreview')}</div>
        <SignageMonitorPreview format={formatView} />
      </div>
    </div>
  );
}

const ManageMonitorPage: NextPageWithPullToRefresh = () => {
  const { t } = useTranslation(['manage', 'common', 'errors']);
  const router = useRouter();
  const { workspaceId } = router.query;
  const userContext = useContext(UserContext);
  const isDevice = userContext.device !== undefined;

  const [signageLoading, setSignageLoading] = useState<boolean>(true);
  const [landscape, setLandscape] = useState<SignageFormatState>(defaultFormatState);
  const [portrait, setPortrait] = useState<SignageFormatState>(defaultFormatState);
  const [savedFormats, setSavedFormats] = useState<{ landscape: SignageFormatState; portrait: SignageFormatState } | null>(null);
  const signageDirty =
    savedFormats != null && (isSignageFormatDirty(landscape, savedFormats.landscape) || isSignageFormatDirty(portrait, savedFormats.portrait));
  const [updatingSignage, setUpdatingSignage] = useState<boolean>(false);
  const [landscapeUploading, setLandscapeUploading] = useState(false);
  const [portraitUploading, setPortraitUploading] = useState(false);
  const [copyToClipboardLoading, setCopyToClipboardLoading] = useState<boolean>(false);
  const [landscapeSelectedIds, setLandscapeSelectedIds] = useState<Set<string>>(new Set());
  const [portraitSelectedIds, setPortraitSelectedIds] = useState<Set<string>>(new Set());
  const [landscapeFilter, setLandscapeFilter] = useState<SignageSlideFilterState>(defaultFilterState);
  const [portraitFilter, setPortraitFilter] = useState<SignageSlideFilterState>(defaultFilterState);
  const [guestMenus, setGuestMenus] = useState<GuestMenuSummaryDto[]>([]);
  const [signageKey, setSignageKey] = useState<SignageKeyDto | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    getGuestMenus(workspaceId)
      .then(setGuestMenus)
      .catch((error) => console.error('ManageMonitorPage -> getGuestMenus', error));
  }, [workspaceId]);

  const handleUpdateSignage = useCallback(async (): Promise<boolean> => {
    if (!workspaceId) return false;
    setUpdatingSignage(true);

    const payload: SignageSettingsUpdatePayload = {
      landscape: buildFormatPayload(landscape),
      portrait: buildFormatPayload(portrait),
    };

    try {
      await updateSignageSettings(workspaceId, payload);
      setSavedFormats({ landscape, portrait });
      alertService.success(t('manage:monitor.orderAndDurationSaved'));
      return true;
    } catch (error) {
      alertApiV1Error(error, t('errors:generic'));
      return false;
    } finally {
      setUpdatingSignage(false);
    }
  }, [landscape, portrait, workspaceId, t]);

  const fetchSignage = useCallback(() => {
    if (workspaceId == undefined) return;
    setSignageLoading(true);
    // All slides (incl. inactive ones) come from the admin API. The monitor key is only needed for
    // the preview of protected guest menus: their access tokens come from the public monitor feed.
    Promise.all([
      getSignageSettings(workspaceId),
      // The key needs a personal sign-in: bar devices (MANAGER operators) keep the content only.
      isDevice
        ? null
        : getSignageKey(workspaceId).catch((error) => {
            console.error('ManageMonitorPage -> getSignageKey', error);
            return null;
          }),
    ])
      .then(async ([formats, keyDto]) => {
        setSignageKey(keyDto);
        const hasMenuSlides = formats.some((signage) => signage.slides.some((slide) => slide.type === 'GUEST_MENU'));
        const accessTokens =
          hasMenuSlides && keyDto?.key
            ? await getSignagePreviewAccessTokens(workspaceId, keyDto.key).catch((error) => {
                console.error('ManageMonitorPage -> getSignagePreviewAccessTokens', error);
                return new Map<string, string[]>();
              })
            : new Map<string, string[]>();
        return { formats, accessTokens };
      })
      .then(({ formats, accessTokens }) => {
        const nextLandscape = defaultFormatState();
        const nextPortrait = defaultFormatState();

        formats.forEach((signage) => {
          const formatState: SignageFormatState = {
            slides: signage.slides.map((slide) => {
              const view = toSignageSlideView(slide);
              const tokens = accessTokens.get(slide.id);
              return tokens ? { ...view, guestMenuAccessTokens: tokens } : view;
            }),
            backgroundColor: signage.backgroundColor ?? null,
            backgroundMode: signage.backgroundMode ?? 'COLOR',
            slideDurationSeconds: signage.slideDurationSeconds,
            mirrorSourceFormat: signage.mirrorSourceFormat ?? null,
          };

          if (signage.format === MonitorFormat.PORTRAIT) {
            Object.assign(nextPortrait, formatState);
          } else {
            Object.assign(nextLandscape, formatState);
          }
        });

        setLandscape(nextLandscape);
        setPortrait(nextPortrait);
        setSavedFormats({ landscape: nextLandscape, portrait: nextPortrait });
      })
      .catch((error) => {
        console.error('SettingsPage -> fetchSignage', error);
        alertService.error(t('manage:monitor.errorLoadSettings'));
      })
      .finally(() => {
        setSignageLoading(false);
      });
  }, [workspaceId, t, isDevice]);

  useEffect(() => {
    fetchSignage();
  }, [fetchSignage]);

  const hasProtectedMenuSlides = useMemo(() => {
    const protectedMenuIds = new Set(guestMenus.filter((menu) => menu.hasAccessCode).map((menu) => menu.id));
    if (protectedMenuIds.size === 0) return false;
    return [...landscape.slides, ...portrait.slides].some(
      // "Active menu" slides (no guestMenuId) may show any protected menu.
      (slide) => slide.type === 'GUEST_MENU' && (slide.guestMenuId ? protectedMenuIds.has(slide.guestMenuId) : true),
    );
  }, [guestMenus, landscape.slides, portrait.slides]);

  ManageMonitorPage.pullToRefresh = () => {
    fetchSignage();
  };

  const uploadSlides = async (
    files: File[],
    format: MonitorFormat,
    setUploading: (value: boolean) => void,
    setState: React.Dispatch<React.SetStateAction<SignageFormatState>>,
  ) => {
    if (!workspaceId) return;
    setUploading(true);
    try {
      const processedSlides = await processSignageFiles(files);
      if (processedSlides.length === 0) {
        return;
      }

      const uploaded = await createSignageSlides(workspaceId, {
        format,
        slides: processedSlides,
      });
      const uploadedSlides = uploaded.map(toSignageSlideView);
      setState((current) => ({
        ...current,
        slides: [...current.slides, ...uploadedSlides],
      }));
      alertService.success(t('manage:monitor.uploadSuccess'));
    } catch (error) {
      alertApiV1Error(error, t('manage:monitor.errorUpload'));
    } finally {
      setUploading(false);
    }
  };

  const handleMirrorChange = async (
    format: MonitorFormat,
    state: SignageFormatState,
    setState: React.Dispatch<React.SetStateAction<SignageFormatState>>,
    mirrorSourceFormat: MonitorFormat | null,
  ) => {
    if (!workspaceId) return;

    const nextState: SignageFormatState = {
      ...state,
      mirrorSourceFormat,
      slides: mirrorSourceFormat
        ? state.slides.map((slide) => ({ ...slide, enabled: false }))
        : state.slides.length === 1 && !state.slides[0].enabled
          ? [{ ...state.slides[0], enabled: true }]
          : state.slides,
    };

    const payload: SignageSettingsUpdatePayload = {
      [formatPayloadKey(format)]: {
        ...buildFormatPayload(nextState),
        mirrorSourceFormat,
      },
    };

    try {
      await updateSignageSettings(workspaceId, payload);
      setState(nextState);
      // Mirroring persists the whole format (incl. order and duration).
      setSavedFormats((saved) => (saved ? { ...saved, [formatPayloadKey(format)]: nextState } : saved));
      alertService.success(
        mirrorSourceFormat
          ? t('manage:monitor.mirroringEnabled', { format: formatLabel(mirrorSourceFormat, (key) => t(key)) })
          : t('manage:monitor.mirroringDisabled'),
      );
    } catch (error) {
      alertApiV1Error(error, t('manage:monitor.errorSaveMirror'));
    }
  };

  const toggleSelection = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, slideId: string) => {
    setter((current) => {
      const next = new Set(current);
      if (next.has(slideId)) {
        next.delete(slideId);
      } else {
        next.add(slideId);
      }
      return next;
    });
  };

  const toggleSelectAll = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, slideIds: string[]) => {
    setter((current) => {
      const allSelected = slideIds.every((id) => current.has(id));
      if (allSelected) {
        const next = new Set(current);
        slideIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...current, ...slideIds]);
    });
  };

  return (
    <ManageEntityLayout
      title={t('manage:monitor.title')}
      backLink={`/workspaces/${workspaceId}/manage`}
      unsavedChanges={signageDirty}
      onSave={handleUpdateSignage}
    >
      {userContext.isUserPermitted(Role.MANAGER) ? (
        <Card>
          <CardBody>
            <CardTitle className="w-full justify-between">
              <div>{t('manage:monitor.staticCard')}</div>
              {/* The monitor link carries the key, which needs a personal sign-in (not on bar devices). */}
              {isDevice ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    setCopyToClipboardLoading(true);
                    await navigator.clipboard.writeText(`${window.location.origin}${signageKey?.monitorPath ?? `/signage?id=${workspaceId}`}`);
                    setCopyToClipboardLoading(false);
                    alertService.info(t('common:success.copied'));
                  }}
                  disabled={copyToClipboardLoading}
                >
                  {copyToClipboardLoading ? <UiLoading size="sm" /> : null}
                  <FaShareAlt /> {t('common:copyLink')}
                </Button>
              )}
            </CardTitle>
            {workspaceId && !isDevice ? (
              <SignageKeySection
                workspaceId={workspaceId as string}
                signageKey={signageKey}
                hasProtectedMenuSlides={hasProtectedMenuSlides}
                onChange={(next) => {
                  setSignageKey(next);
                  fetchSignage();
                }}
              />
            ) : null}
            {signageLoading ? (
              <div className="flex w-full flex-col items-center justify-center gap-2">
                <UiLoading />
                <div>{t('manage:monitor.loadingSettings')}</div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <SignageFormatEditor
                  title={t('manage:monitor.landscape')}
                  workspaceId={workspaceId as string}
                  format={MonitorFormat.LANDSCAPE}
                  state={landscape}
                  sourceSlides={portrait.slides}
                  uploading={landscapeUploading}
                  selectedIds={landscapeSelectedIds}
                  filter={landscapeFilter}
                  onStateChange={setLandscape}
                  onFilesSelected={(files) => uploadSlides(files, MonitorFormat.LANDSCAPE, setLandscapeUploading, setLandscape)}
                  onToggleSelect={(slideId) => toggleSelection(setLandscapeSelectedIds, slideId)}
                  onToggleSelectAll={(slideIds) => toggleSelectAll(setLandscapeSelectedIds, slideIds)}
                  onFilterChange={setLandscapeFilter}
                  onClearSelection={() => setLandscapeSelectedIds(new Set())}
                  onMirrorChange={(mirrorSourceFormat) => handleMirrorChange(MonitorFormat.LANDSCAPE, landscape, setLandscape, mirrorSourceFormat)}
                  guestMenus={guestMenus}
                />
                <SignageFormatEditor
                  title={t('manage:monitor.portrait')}
                  workspaceId={workspaceId as string}
                  format={MonitorFormat.PORTRAIT}
                  state={portrait}
                  sourceSlides={landscape.slides}
                  uploading={portraitUploading}
                  selectedIds={portraitSelectedIds}
                  filter={portraitFilter}
                  onStateChange={setPortrait}
                  onFilesSelected={(files) => uploadSlides(files, MonitorFormat.PORTRAIT, setPortraitUploading, setPortrait)}
                  onToggleSelect={(slideId) => toggleSelection(setPortraitSelectedIds, slideId)}
                  onToggleSelectAll={(slideIds) => toggleSelectAll(setPortraitSelectedIds, slideIds)}
                  onFilterChange={setPortraitFilter}
                  onClearSelection={() => setPortraitSelectedIds(new Set())}
                  onMirrorChange={(mirrorSourceFormat) => handleMirrorChange(MonitorFormat.PORTRAIT, portrait, setPortrait, mirrorSourceFormat)}
                  guestMenus={guestMenus}
                />
              </div>
            )}
            <Button type="button" variant="primary" disabled={updatingSignage || signageLoading} onClick={() => void handleUpdateSignage()}>
              {updatingSignage ? <UiLoading size="sm" /> : null}
              {t('manage:monitor.saveOrderAndDuration')}
            </Button>
          </CardBody>
        </Card>
      ) : null}
    </ManageEntityLayout>
  );
};

export default withPagePermission([Role.MANAGER], ManageMonitorPage, '/workspaces/[workspaceId]/manage');
