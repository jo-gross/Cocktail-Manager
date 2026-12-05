import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaAngleDown, FaAngleUp, FaArrowDown, FaEye, FaPlus, FaSearch } from 'react-icons/fa';
import Link from 'next/link';
import { BsFillGearFill } from 'react-icons/bs';
import CocktailRecipeCardItem, { CocktailRecipeOverviewItemRef } from '../../../components/cocktails/CocktailRecipeCardItem';
import { CocktailRecipeCardSkeleton } from '../../../components/cocktails/CocktailRecipeCardSkeleton';
import { Setting } from '@generated/prisma/client';
import { useRouter } from 'next/router';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { SearchModal, SearchModalRef } from '@components/modals/SearchModal';
import ThemeChanger from '../../../components/ThemeChanger';
import Head from 'next/head';
import { UserContext } from '@lib/context/UserContextProvider';
import { formatDateTimeShort } from '@lib/DateUtils';
import '../../../lib/ArrayUtils';
import { CgArrowsExpandUpLeft } from 'react-icons/cg';
import { PageCenter } from '@components/layout/PageCenter';
import { NextPageWithPullToRefresh } from '../../../types/next';
import { OrderView } from '../../../components/order/OrderView';
import { useOffline } from '@lib/context/OfflineContextProvider';
import { fetchCard, fetchCards, prefetchCardData } from '@lib/network/cards';
import { prefetchAllCocktails } from '@lib/network/cocktails';
import { fetchWorkspaceSettingsSafe } from '@lib/network/workspaces';
import { compareCardsForBarDay, findActiveCard, getBarDayNow, getCardDateKey } from '@lib/cards/activeCard';
import { DEFAULT_WORKSPACE_TIMEZONE, getWorkspaceTimezone } from '@lib/workspace/workspaceLocaleSettings';
import type { CardDto, CardSummaryDto } from '@lib/schemas/cards';
import type { WorkspaceSettingsDto } from '@lib/schemas/workspace';
import type { GuestMenuExtrasDto } from '@lib/schemas/guestMenus';
import { getActiveGuestMenuExtras } from '@lib/network/guestMenus';
import { tourTarget } from '@lib/tours/targets';
import { useTourAction } from '@components/tour/TourContext';
import { BarOnboardingOffers } from '@components/tour/BarOnboardingOffers';
import { WorkspaceStatusBanner } from '@components/onboarding/WorkspaceStatusBanner';
import { CardGroupList } from '@components/bar/CardGroupList';
import { StationViewOptions } from '@components/bar/StationViewOptions';
import { useCardGroupDisplay, useStationView } from '@components/bar/useCardGroupDisplay';
import { QueuePanel } from '@components/queue/QueuePanel';
import { QueueViewOptions } from '@components/queue/QueueViewOptions';
import { useLiveQueue } from '@components/queue/useLiveQueue';
import { useQueueView } from '@components/queue/useQueueView';
import { useIdleReturn, useWakeLock } from '@components/devices/useKiosk';
import { deviceCapabilities } from '@lib/devices/clientMode';
import {
  Button,
  Card,
  CardBody,
  Divider,
  Dropdown,
  DropdownContent,
  FormControl,
  Label,
  LabelText,
  Loading as UiLoading,
  Radio,
  Toggle,
  Tooltip,
} from '@components/ui';

const OverviewPage: NextPageWithPullToRefresh = () => {
  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const { t, i18n } = useTranslation(['nav', 'common', 'settings', 'manage', 'entity', 'tours']);
  const { isOnline, isOfflineMode } = useOffline();
  const router = useRouter();
  const { workspaceId } = router.query;

  // Effective offline state - true when network is unavailable or manually in offline mode
  const isOffline = !isOnline || isOfflineMode;

  // Paired bar device (docs/DEVICES.md): its configuration drives stations, queue filter, language and theme; view
  // settings stay in this browser. What it may do follows its access.
  const device = userContext.device;
  const isDevice = device !== undefined;
  const capabilities = device ? deviceCapabilities(device.device.access) : { canQueue: true, canWorkQueue: true };

  // Set by user settings

  const [showImage, setShowImage] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [lessItems, setLessItems] = useState(false);
  const [showStatisticActions, setShowStatisticActions] = useState(false);
  const [showDescription, setShowDescription] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [showRating, setShowRating] = useState(false);
  const [showSettingsAtBottom, setShowSettingsAtBottom] = useState(false);
  const [showGuestMenuExtras, setShowGuestMenuExtras] = useState(false);

  const [cocktailCards, setCocktailCards] = useState<CardSummaryDto[]>([]);
  const [loadingCards, setLoadingCards] = useState(true);
  const [loadingGroups, setLoadingGroups] = useState(false);

  const [selectedCocktail, setSelectedCocktail] = useState<string | undefined>(undefined);

  // Workspace day start time (e.g. "18:00") and timezone used for logical "today" comparisons
  const [dayStartTime, setDayStartTime] = useState<string | undefined>(undefined);
  const [workspaceTimezone, setWorkspaceTimezone] = useState<string>(DEFAULT_WORKSPACE_TIMEZONE);

  const deviceSettings = device?.workspace.settings;
  useEffect(() => {
    const apply = (settings: WorkspaceSettingsDto) => {
      if (settings.statisticDayStartTime) {
        setDayStartTime(settings.statisticDayStartTime);
      }
      setWorkspaceTimezone(getWorkspaceTimezone(settings));
    };
    // A device reads the settings of its bar with its configuration (it may not read GET /settings).
    if (deviceSettings) apply(deviceSettings as WorkspaceSettingsDto);
    else fetchWorkspaceSettingsSafe(workspaceId, apply);
  }, [workspaceId, deviceSettings]);

  // Logical "today" (bar day) as YYYY-MM-DD, accounting for the workspace timezone and day start time
  const logicalToday = getBarDayNow(new Date(), workspaceTimezone, dayStartTime).date;

  // Search modal shortcut (Shift + F)
  useEffect(() => {
    const handleSearchShortCut = (event: KeyboardEvent) => {
      if (event.shiftKey && event.key === 'F' && modalContext.content.length == 0) {
        // Prüfe, ob der Fokus auf einem Input-Element liegt
        const activeElement = document.activeElement;
        const isInputFocused =
          activeElement &&
          (activeElement.tagName === 'INPUT' ||
            activeElement.tagName === 'TEXTAREA' ||
            activeElement.tagName === 'SELECT' ||
            (activeElement as HTMLElement).isContentEditable);

        if (!isInputFocused && !(document.querySelector('#globalModal') as HTMLDialogElement | null)?.open) {
          // Otherwise the "F" lands in the autofocused search input and triggers a filtered search.
          event.preventDefault();
          modalContext.openModal(<SearchModal showStatisticActions={showStatisticActions} />);
        }
      }
    };
    window.addEventListener('keypress', handleSearchShortCut);

    return () => {
      window.removeEventListener('keypress', handleSearchShortCut);
    };
  }, [modalContext, showStatisticActions]);

  // fetch cards initially with cache support
  useEffect(() => {
    if (!workspaceId) return;
    fetchCards(workspaceId as string, setCocktailCards, setLoadingCards);
  }, [userContext.user, workspaceId]);

  const [selectedCardId, setSelectedCardId] = useState<string | undefined>((router.query.card as string) || undefined);
  const [selectedCard, setSelectedCard] = useState<CardDto | undefined>(undefined);

  const fetchSelectedCard = useCallback(() => {
    if (selectedCardId != undefined && selectedCardId != 'search' && selectedCardId != 'order' && workspaceId) {
      fetchCard(workspaceId as string, selectedCardId, setSelectedCard, setLoadingGroups);
    }
  }, [selectedCardId, workspaceId]);

  useEffect(() => {
    fetchSelectedCard();
  }, [fetchSelectedCard]);

  // "Nur auf Gästekarte": cocktails on the active guest menu that are missing on the shown card
  const [guestMenuExtras, setGuestMenuExtras] = useState<{ cardId: string; extras: GuestMenuExtrasDto } | undefined>(undefined);
  useEffect(() => {
    if (!showGuestMenuExtras || !workspaceId || !selectedCard || isOffline) return;
    let cancelled = false;
    getActiveGuestMenuExtras(workspaceId as string, selectedCard.id)
      .then((extras) => !cancelled && setGuestMenuExtras({ cardId: selectedCard.id, extras }))
      .catch((error) => console.error('Could not load guest menu extras', error));
    return () => {
      cancelled = true;
    };
  }, [showGuestMenuExtras, workspaceId, selectedCard, isOffline]);
  const visibleGuestMenuExtras =
    showGuestMenuExtras && selectedCard && guestMenuExtras?.cardId === selectedCard.id && guestMenuExtras.extras.cocktailIds.length > 0
      ? guestMenuExtras.extras
      : undefined;

  // Stations: which groups of the card are shown, highlighted and open (choice per workspace in this browser, or the
  // configuration of the device)
  const stationView = useStationView(typeof workspaceId === 'string' ? workspaceId : undefined, device);
  const cardGroupDisplay = useCardGroupDisplay(selectedCard, stationView.stations, stationView.display);

  // New queue entries of a person go to their first chosen station unless they choose another target ("Für"); a device
  // starts with its own first station.
  const firstStationId = isDevice ? null : (stationView.activeStationIds[0] ?? null);
  const { setQueueStationId } = userContext;
  useEffect(() => {
    setQueueStationId(firstStationId);
    return () => setQueueStationId(null);
  }, [firstStationId, setQueueStationId]);

  // Prefetch complete card data and cocktails for offline use. Stopped when the bar view is left (e.g. "Gerätemodus
  // verlassen", a sign-out): nothing of the bar is stored after its offline data was cleared.
  useEffect(() => {
    if (!(workspaceId && isOnline && cocktailCards.length > 0)) return;
    const prefetch = new AbortController();
    // Prefetch all cards in background without blocking UI
    cocktailCards.forEach((cardSummary) => {
      fetchCard(
        workspaceId as string,
        cardSummary.id,
        (fullCard) => {
          if (!prefetch.signal.aborted) prefetchCardData(workspaceId as string, fullCard, undefined, prefetch.signal).catch(console.error);
        },
        () => {}, // ignore loading state for background fetch
      );
    });
    // Also prefetch all cocktails for search
    prefetchAllCocktails(workspaceId as string, undefined, prefetch.signal).catch(console.error);
    return () => prefetch.abort();
  }, [cocktailCards, workspaceId, isOnline]);

  const sortCards = useCallback((a: CardSummaryDto, b: CardSummaryDto) => compareCardsForBarDay(a, b, logicalToday), [logicalToday]);

  useEffect(() => {
    // Initialize selectedCardId from router query if available
    if (router.query.card && router.query.card !== selectedCardId) {
      setSelectedCardId(router.query.card as string);
    }
  }, [router.query.card]);

  useEffect(() => {
    if (selectedCardId == undefined && cocktailCards.length > 0 && router.query.card != 'search' && router.query.card != 'order') {
      const nextCardId = findActiveCard(cocktailCards, new Date(), { timezone: workspaceTimezone, dayStartTime })?.id;

      if (nextCardId) {
        setSelectedCardId(nextCardId);
        router
          .replace(
            {
              pathname: '/workspaces/[workspaceId]',
              query: {
                card: nextCardId,
                workspaceId: workspaceId,
              },
            },
            undefined,
            { shallow: true },
          )
          .then();
      }
    }
  }, [cocktailCards, router, selectedCardId, workspaceId, workspaceTimezone, dayStartTime]);

  // View settings are taken over once per person or device.
  const syncedSettingsOwner = useRef<string | null>(null);
  const settingsOwner = device ? `device:${device.device.id}` : userContext.user ? `user:${userContext.user.id}` : null;

  const toggleBooleanSetting = useCallback(
    (key: Setting, current: boolean, setter: (value: boolean) => void) => {
      const next = !current;
      setter(next);
      userContext.updateUserSetting(key, next ? 'true' : 'false');
    },
    [userContext],
  );

  useEffect(() => {
    if (!settingsOwner) {
      syncedSettingsOwner.current = null;
      return;
    }
    if (syncedSettingsOwner.current === settingsOwner) return;

    const settings = userContext.viewSettings;
    setShowImage(settings?.find((s) => s.setting == Setting.showImage)?.value == 'true');
    setShowTags(settings?.find((s) => s.setting == Setting.showTags)?.value == 'true');
    setLessItems(settings?.find((s) => s.setting == Setting.lessItems)?.value == 'true');
    setShowStatisticActions(settings?.find((s) => s.setting == Setting.showStatisticActions)?.value == 'true');
    setShowDescription(settings?.find((s) => s.setting == Setting.showDescription)?.value == 'true');
    setShowNotes(settings?.find((s) => s.setting == Setting.showNotes)?.value == 'true');
    setShowHistory(settings?.find((s) => s.setting == Setting.showHistory)?.value == 'true');
    setShowTime(settings?.find((s) => s.setting == Setting.showTime)?.value == 'true');
    setShowRating(settings?.find((s) => s.setting == Setting.showRating)?.value == 'true');
    setShowSettingsAtBottom(settings?.find((s) => s.setting == Setting.showSettingsAtBottom)?.value == 'true');
    setShowGuestMenuExtras(settings?.find((s) => s.setting == Setting.showGuestMenuExtras)?.value == 'true');
    syncedSettingsOwner.current = settingsOwner;
  }, [settingsOwner, userContext.viewSettings]);

  // ========================
  // Clock
  // ========================

  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 10 * 1000);
    return () => clearInterval(interval);
  }, []);

  // ========================
  // Queue (components/queue): live list, panel settings and the panel itself
  const queueView = useQueueView(workspaceId as string | undefined, stationView.activeStationIds);
  // A device keeps the stream open in any case: it also carries its revocation and configuration changes.
  const liveQueue = useLiveQueue(workspaceId as string | undefined, (showStatisticActions || isDevice) && !isOffline);
  const showQueuePanel = showStatisticActions && liveQueue.items.length > 0 && !isOffline;
  // ========================

  const dropdownContentRef = React.useRef<HTMLDivElement>(null);
  const [isDropdownScrollable, setIsDropdownScrollable] = useState(false);

  const [showRecipeOptions, setShowRecipeOptions] = useState(false);
  const [showLayoutOptions, setShowLayoutOptions] = useState(false);

  const [isMenuExpanded, setIsMenuExpanded] = useState(false);

  // Kiosk comfort on devices: keep the screen on; after 10 minutes without interaction back to the active card.
  useWakeLock(device?.device.keepAwake === true && !isOffline);
  useIdleReturn(isDevice, () => {
    modalContext.closeAllModals();
    setIsMenuExpanded(false);
    const activeCardId = findActiveCard(cocktailCards, new Date(), { timezone: workspaceTimezone, dayStartTime })?.id;
    if (activeCardId && activeCardId !== selectedCardId) {
      setSelectedCardId(activeCardId);
      void router.replace({ pathname: '/workspaces/[workspaceId]', query: { card: activeCardId, workspaceId } }, undefined, { shallow: true });
    }
    window.scrollTo({ top: 0 });
  });
  /* ───── Click‑Outside Detection ───── */
  useEffect(() => {
    if (!isMenuExpanded) return;

    function handleOutside(e: MouseEvent) {
      // Clicks in a running tour (e.g. "Weiter" while it explains the menu) must not collapse it.
      if ((e.target as Element | null)?.closest?.('[data-tour-overlay]')) return;
      if (actionButtonRef.current && !actionButtonRef.current.contains(e.target as Node)) {
        setIsMenuExpanded(false);
      }
    }

    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isMenuExpanded]);

  const checkDropdownScroll = useCallback(() => {
    const handleScroll = () => {
      if (dropdownContentRef.current) {
        const { scrollTop, scrollHeight, clientHeight } = dropdownContentRef.current;
        setIsDropdownScrollable(scrollTop + clientHeight + 16 < scrollHeight);
      }
    };

    if (dropdownContentRef.current) {
      dropdownContentRef.current.addEventListener('scroll', handleScroll);
      handleScroll(); // Initial check
    }

    return () => {
      if (dropdownContentRef.current) {
        dropdownContentRef.current.removeEventListener('scroll', handleScroll);
      }
    };
  }, []);

  useEffect(() => {
    checkDropdownScroll();
  }, []);

  useEffect(() => {
    checkDropdownScroll();
  }, [checkDropdownScroll, showLayoutOptions, showRecipeOptions, showSettingsAtBottom, showTime]);

  const [maxDropdownHeight, setMaxDropdownHeight] = useState(0);
  const actionButtonRef = useRef<HTMLDivElement>(null);
  const viewOptionsButtonRef = useRef<HTMLButtonElement>(null);

  // Tour steps on the floating buttons: show them (collapsed by default) / open the view options dropdown.
  useTourAction('bar.expandMenu', () => setIsMenuExpanded(true));
  useTourAction('bar.openViewOptions', async () => {
    setIsMenuExpanded(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    viewOptionsButtonRef.current?.focus({ preventScroll: true });
  });

  const [windowHeight, setWindowHeight] = useState<number>(0);

  useEffect(() => {
    function handleResize() {
      setWindowHeight(window.innerHeight);
    }

    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const calcMaxDropdownHeight = useCallback(() => {
    if (actionButtonRef.current && windowHeight > 0) {
      const rect = actionButtonRef.current.getBoundingClientRect();
      if (showSettingsAtBottom) {
        setMaxDropdownHeight(rect.top - (process.env.NODE_ENV == 'development' || process.env.DEPLOYMENT == 'staging' ? 40 : 0) - 8);
      } else {
        const maxHeight = windowHeight - (windowHeight - rect.y) - (process.env.NODE_ENV == 'development' || process.env.DEPLOYMENT == 'staging' ? 40 : 0) - 8;
        setMaxDropdownHeight(maxHeight);
      }
    }
  }, [windowHeight, showSettingsAtBottom, isMenuExpanded]);

  useEffect(() => {
    calcMaxDropdownHeight();
  }, [calcMaxDropdownHeight, showSettingsAtBottom, showTime, selectedCard, isMenuExpanded]);

  const timeComponent = (
    <div className={'w-full text-center'}>
      {selectedCard && selectedCardId != 'search' ? (
        <span>
          <strong>{selectedCard.name}</strong> -{' '}
        </span>
      ) : (
        ''
      )}
      {currentTime ? t('manage:overview.clock', { time: formatDateTimeShort(currentTime) }) : ''}
    </div>
  );

  const cocktailItemRefs = useRef<{ [key: string]: CocktailRecipeOverviewItemRef | null }>({});

  // Function to refresh a specific CocktailRecipeCardItem
  const handleCocktailCardRefresh = useCallback((cocktailId: string) => {
    if (cocktailItemRefs.current[cocktailId]) {
      cocktailItemRefs.current[cocktailId]?.refresh();
    }
  }, []);

  const triggerAllCocktailCardRefresh = useCallback(() => {
    Object.keys(cocktailItemRefs.current).forEach((cocktailId) => {
      if (cocktailItemRefs.current[cocktailId]) {
        cocktailItemRefs.current[cocktailId]?.recalculateClamp();
      }
    });
  }, []);
  useEffect(() => {
    triggerAllCocktailCardRefresh();
  }, [lessItems]);

  const searchPageSearchRef = useRef<SearchModalRef>(null);
  const selectedCocktailItemCardRef = useRef<CocktailRecipeOverviewItemRef>(null);

  OverviewPage.pullToRefresh = async () => {
    // Only refresh queue when online
    if (!isOffline) {
      void liveQueue.refresh();
    }
    if (selectedCardId != 'search' && selectedCardId != undefined) {
      fetchSelectedCard();
    } else {
      if (searchPageSearchRef.current) {
        await searchPageSearchRef.current.refresh(selectedCocktail);
      }
      if (selectedCocktailItemCardRef.current) {
        selectedCocktailItemCardRef.current.refresh();
      }
    }
  };

  return (
    <>
      <Head>
        <title>{`The Cocktail-Manager • ${selectedCard?.name ?? 'Cocktailkarte'}`}</title>
      </Head>

      <div className={'static min-h-screen'}>
        <WorkspaceStatusBanner className="px-2 pt-2" />
        <BarOnboardingOffers />
        <div className={`grid grid-cols-1 gap-2 p-2 ${showQueuePanel ? 'lg:grid-cols-8 xl:grid-cols-6' : ''} print:grid-cols-5 print:overflow-clip print:p-0`}>
          {showQueuePanel ? (
            <QueuePanel
              workspaceId={workspaceId as string}
              items={liveQueue.items}
              view={queueView}
              refresh={liveQueue.refresh}
              header={showTime ? timeComponent : undefined}
              onSelectCocktail={selectedCardId == 'search' || selectedCardId == undefined ? setSelectedCocktail : undefined}
              onRatingsChanged={handleCocktailCardRefresh}
              canWorkQueue={capabilities.canWorkQueue}
              stations={stationView.stations}
            />
          ) : (
            <></>
          )}

          <main className={`order-1 col-span-5 flex w-full flex-col space-y-2 overflow-y-auto rounded-xl lg:col-span-6 xl:col-span-5`}>
            {selectedCardId == 'order' ? (
              <OrderView cocktailCards={cocktailCards} workspaceId={workspaceId as string} />
            ) : selectedCardId == undefined && (loadingCards || cocktailCards.length > 0) ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }).map((_, index) => (
                  <CocktailRecipeCardSkeleton key={`initial-card-skeleton-${index}`} showImage={showImage} />
                ))}
              </div>
            ) : selectedCardId == 'search' || selectedCardId == undefined ? (
              <div className={'flex flex-col-reverse gap-2 md:flex-row'}>
                <Card className="w-full flex-1" {...tourTarget('bar.search')}>
                  <CardBody compact>
                    <SearchModal
                      ref={searchPageSearchRef}
                      onCocktailSelectedObject={(cocktail) => setSelectedCocktail(cocktail.id)}
                      selectionLabel={t('common:view')}
                      showRecipe={false}
                      customWidthClassName={'w-full'}
                      notAsModal={true}
                    />
                  </CardBody>
                </Card>
                <div className={'h-min w-full flex-1'}>
                  {showTime && !showStatisticActions ? (
                    <div className={'w-full pb-2 text-center'}>{currentTime ? t('manage:overview.clock', { time: formatDateTimeShort(currentTime) }) : ''}</div>
                  ) : (
                    <></>
                  )}

                  {selectedCocktail ? (
                    <CocktailRecipeCardItem
                      ref={selectedCocktailItemCardRef}
                      cocktailRecipe={selectedCocktail}
                      showImage={showImage}
                      showDetailsOnClick={true}
                      showPrice={true}
                      showDescription={showDescription}
                      showNotes={showNotes}
                      showTags={showTags}
                      showStatisticActions={showStatisticActions}
                      showRating={showRating}
                    />
                  ) : (
                    <></>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1 md:gap-2">
                {showTime && !showStatisticActions ? <div className={'pb-2'}>{timeComponent}</div> : <></>}
                {loadingGroups ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, index) => (
                      <CocktailRecipeCardSkeleton key={`card-skeleton-${index}`} showImage={showImage} />
                    ))}
                  </div>
                ) : selectedCard ? (
                  <CardGroupList
                    card={selectedCard}
                    guestMenuExtras={visibleGuestMenuExtras}
                    stations={stationView.stations}
                    state={cardGroupDisplay}
                    lessItems={lessItems}
                    itemOptions={{ showImage, showTags, showStatisticActions, showDescription, showNotes, showHistory, showRating }}
                    itemRefs={cocktailItemRefs}
                  />
                ) : (
                  <PageCenter>
                    <div className={'text-center'}>{t('entity:noGroupsOnCard')}</div>
                  </PageCenter>
                )}
              </div>
            )}
          </main>
        </div>

        {!isMenuExpanded && !showSettingsAtBottom ? (
          <div className={'fixed right-2 bottom-2 z-30 print:hidden'}>
            <Button
              type="button"
              shape="square"
              variant="primary"
              size="sm"
              onClick={async () => {
                setIsMenuExpanded(true);
              }}
            >
              <CgArrowsExpandUpLeft />
            </Button>
          </div>
        ) : (
          <div
            ref={actionButtonRef}
            className={
              'right-2 bottom-2 z-30 flex space-y-2 md:right-5 md:bottom-5 print:hidden' + (showSettingsAtBottom ? ' mx-2 justify-end' : ' fixed flex-col')
            }
          >
            <Dropdown align="end" placement="top" className={'pt-2' + (showSettingsAtBottom ? ' mr-1' : '')}>
              <Button
                ref={viewOptionsButtonRef}
                type="button"
                shape="square"
                variant="primary"
                className="rounded-xl md:h-12 md:min-h-12 md:w-12 md:px-0"
                tabIndex={0}
                aria-label={t('tours:basicsBar.steps.viewOptions.title')}
                {...tourTarget('bar.viewOptions')}
              >
                <FaEye />
              </Button>
              <DropdownContent
                className="z-[31] block h-min w-64 p-2 shadow"
                style={{
                  maxHeight: maxDropdownHeight + 'px',
                }}
                onFocus={checkDropdownScroll}
              >
                <div
                  ref={dropdownContentRef}
                  className={'overflow-y-auto'}
                  style={{
                    maxHeight: maxDropdownHeight - 16 + 'px',
                  }}
                >
                  <div className={'flex flex-col gap-2'}>
                    <div className={'flex flex-col gap-2'} {...tourTarget('bar.cardSelection')}>
                      <Label className="flex-row items-center justify-between">
                        <LabelText className="font-bold">{t('nav:cocktailSearch')}</LabelText>
                        <Radio
                          name="card-radio"
                          value={'search'}
                          checked={selectedCardId == 'search' || selectedCardId == undefined}
                          readOnly={true}
                          onClick={() => {
                            setSelectedCardId('search');
                            router
                              .replace(
                                {
                                  pathname: '/workspaces/[workspaceId]',
                                  query: { card: 'search', workspaceId: workspaceId },
                                },
                                undefined,
                                { shallow: true },
                              )
                              .then();
                          }}
                        />
                      </Label>
                      {capabilities.canQueue ? (
                        <Label className="flex-row items-center justify-between">
                          <LabelText className="font-bold">{t('nav:order')}</LabelText>
                          <Radio
                            name="card-radio"
                            value={'order'}
                            checked={selectedCardId == 'order'}
                            readOnly={true}
                            onClick={() => {
                              setSelectedCardId('order');
                              router
                                .replace(
                                  {
                                    pathname: '/workspaces/[workspaceId]',
                                    query: { card: 'order', workspaceId: workspaceId },
                                  },
                                  undefined,
                                  { shallow: true },
                                )
                                .then();
                            }}
                          />
                        </Label>
                      ) : null}
                      <Divider>
                        {t('manage:overview.cards')}
                        {loadingCards && <UiLoading size="xs" />}
                      </Divider>
                      {loadingCards && cocktailCards.length == 0 ? (
                        <UiLoading />
                      ) : cocktailCards.length == 0 ? (
                        <div className={'flex items-center justify-between'}>
                          <div>{t('entity:noCards')}</div>
                          <Link href={`/workspaces/${workspaceId}/manage/cards/create`} className={isDevice ? 'hidden' : undefined}>
                            <Button type="button" variant="outline" shape="square" size="sm" className="border-primary text-primary hover:bg-primary/10">
                              <FaPlus />
                            </Button>
                          </Link>
                        </div>
                      ) : (
                        cocktailCards.sort(sortCards).map((card) => (
                          <FormControl key={'card-' + card.id}>
                            <Label className="flex-row items-center justify-between">
                              <LabelText className="font-bold">
                                {card.name}
                                {card.date != undefined ? (
                                  <span>
                                    {t('manage:overview.cardDate', {
                                      date:
                                        getCardDateKey(card.date) == logicalToday
                                          ? t('common:today')
                                          : new Date(card.date).toLocaleDateString(i18n.language?.startsWith('en') ? 'en-US' : 'de-DE'),
                                    })}
                                  </span>
                                ) : (
                                  ''
                                )}
                              </LabelText>
                              <Radio
                                name="card-radio"
                                value={card.id}
                                checked={selectedCardId === card.id}
                                readOnly={true}
                                onClick={() => {
                                  setSelectedCardId(card.id);
                                  router
                                    .replace(
                                      {
                                        pathname: '/workspaces/[workspaceId]',
                                        query: { card: card.id, workspaceId: workspaceId },
                                      },
                                      undefined,
                                      { shallow: true },
                                    )
                                    .then();
                                }}
                              />
                            </Label>
                          </FormControl>
                        ))
                      )}
                    </div>

                    <Divider>{t('common:display')}</Divider>
                    <div className={`flex flex-col gap-2`}>
                      <div className={'flex cursor-pointer flex-row items-center justify-between'} onClick={() => setShowRecipeOptions(!showRecipeOptions)}>
                        <div className={'font-bold'}>{t('nav:recipeArea')}</div>
                        <div>{showRecipeOptions ? <FaAngleUp /> : <FaAngleDown />}</div>
                      </div>
                      <div className={`flex flex-col gap-2 ${showRecipeOptions ? '' : 'hidden'}`}>
                        {isOffline && <span className="text-xs text-warning">{t('common:offlineUnavailable')}</span>}
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showImages')}
                            <Toggle
                              checked={showImage}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showImage, showImage, setShowImage);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showTags')}
                            <Toggle
                              checked={showTags}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showTags, showTags, setShowTags);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showDescription')}
                            <Toggle
                              checked={showDescription}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showDescription, showDescription, setShowDescription);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showNotes')}
                            <Toggle
                              checked={showNotes}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showNotes, showNotes, setShowNotes);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showHistory')}
                            <Toggle
                              checked={showHistory}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showHistory, showHistory, setShowHistory);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showRating')}
                            <Toggle
                              checked={showRating}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showRating, showRating, setShowRating);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:enableTracking')}
                            <Toggle
                              checked={showStatisticActions}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showStatisticActions, showStatisticActions, setShowStatisticActions);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showGuestMenuExtras')}
                            <Toggle
                              checked={showGuestMenuExtras}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showGuestMenuExtras, showGuestMenuExtras, setShowGuestMenuExtras);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                      </div>
                    </div>

                    {stationView.stations.length > 0 && stationView.adjustable ? (
                      <>
                        <Divider />
                        <StationViewOptions
                          stations={stationView.stations}
                          preference={stationView.preference}
                          setPreference={stationView.setPreference}
                          onResetToDevice={stationView.fromDevice ? stationView.resetToDevice : undefined}
                          customized={stationView.customized}
                        />
                      </>
                    ) : null}

                    <Divider />

                    <QueueViewOptions view={queueView} isOffline={isOffline} />

                    <Divider />
                    <div className={`flex flex-col gap-2`}>
                      <div className={'flex cursor-pointer flex-row items-center justify-between'} onClick={() => setShowLayoutOptions(!showLayoutOptions)}>
                        <div className={'font-bold'}>{t('common:layout')}</div>
                        <div>{showLayoutOptions ? <FaAngleUp /> : <FaAngleDown />}</div>
                      </div>
                      <div className={`flex flex-col gap-2 ${showLayoutOptions ? '' : 'hidden'}`}>
                        {isOffline && <span className="text-xs text-warning">{t('common:offlineUnavailable')}</span>}
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('settings:showTime')}
                            <Toggle
                              checked={showTime}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showTime, showTime, setShowTime);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                        {router.query.card !== 'search' && (
                          <FormControl>
                            <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                              {t('settings:lessColumns')}
                              <Toggle
                                checked={lessItems}
                                readOnly={true}
                                disabled={isOffline}
                                onClick={() => {
                                  if (!isOffline) {
                                    toggleBooleanSetting(Setting.lessItems, lessItems, setLessItems);
                                  }
                                }}
                              />
                            </Label>
                          </FormControl>
                        )}
                        <FormControl>
                          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                            {t('nav:settingsAtEnd')}
                            <Toggle
                              checked={showSettingsAtBottom}
                              readOnly={true}
                              disabled={isOffline}
                              onClick={() => {
                                if (!isOffline) {
                                  toggleBooleanSetting(Setting.showSettingsAtBottom, showSettingsAtBottom, setShowSettingsAtBottom);
                                }
                              }}
                            />
                          </Label>
                        </FormControl>
                      </div>
                    </div>
                    {isDevice ? null : (
                      <>
                        <Divider />
                        <Tooltip tip={isOffline ? t('common:offlineUnavailable') : undefined} className="self-center">
                          <ThemeChanger disabled={isOffline} />
                        </Tooltip>
                        {isOffline && <span className="text-xs text-warning">{t('common:offlineUnavailable')}</span>}
                      </>
                    )}
                  </div>
                </div>
                {isDropdownScrollable && (
                  <div className="absolute bottom-0 left-0 flex w-full justify-center pb-2">
                    <FaArrowDown className="animate-bounce" />
                  </div>
                )}
              </DropdownContent>
            </Dropdown>

            <>
              {selectedCardId != 'search' && selectedCardId != 'order' && selectedCardId != undefined ? (
                <Tooltip tip={t('nav:searchShortcut')} className={showSettingsAtBottom ? 'mr-1' : ''}>
                  <Button
                    type="button"
                    shape="square"
                    variant="primary"
                    className="rounded-xl md:h-12 md:min-h-12 md:w-12 md:px-0"
                    onClick={() => modalContext.openModal(<SearchModal showStatisticActions={showStatisticActions} />)}
                    {...tourTarget('bar.search')}
                  >
                    <FaSearch />
                  </Button>
                </Tooltip>
              ) : (
                <></>
              )}
            </>
            {/* On a device only a MANAGER operator reaches the manage pages (docs/DEVICES.md). */}
            {isDevice && device?.operator?.role !== 'MANAGER' ? null : isOffline ? (
              <Tooltip tip={t('common:offlineUnavailable')}>
                <Button type="button" shape="square" variant="primary" className="rounded-xl md:h-12 md:min-h-12 md:w-12 md:px-0" disabled>
                  <BsFillGearFill />
                </Button>
              </Tooltip>
            ) : (
              <Link href={`/workspaces/${workspaceId}/manage`} {...tourTarget('bar.manageLink')}>
                <Button type="button" shape="square" variant="primary" className="rounded-xl md:h-12 md:min-h-12 md:w-12 md:px-0">
                  <BsFillGearFill />
                </Button>
              </Link>
            )}
          </div>
        )}
      </div>
    </>
  );
};

export default OverviewPage;
