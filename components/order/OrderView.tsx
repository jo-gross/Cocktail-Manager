import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'next/router';
import type { CocktailSummaryDto } from '@lib/schemas/cocktails';
import type { CardDto, CardGroupDto, CardSummaryDto } from '@lib/schemas/cards';
import { GlassModel } from '../../models/GlassModel';
import { fetchGlasses } from '../../lib/network/glasses';
import { addCocktailToQueue } from '../../lib/network/cocktailTracking';
import { apiV1FetchSafe } from '../../lib/network/apiV1';
import { alertService } from '../../lib/alertService';
import { Loading } from '../Loading';
import { BsSearch } from 'react-icons/bs';
import { FaMinus, FaPlus, FaReply, FaTabletAlt, FaTrash } from 'react-icons/fa';
import AvatarImage from '../AvatarImage';
import DefaultGlassIcon, { GLASS_IMAGE_TILE_CLASS } from '../DefaultGlassIcon';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { QueueTargetSelect } from '@components/queue/QueueTargetSelect';
import { useQueueTarget } from '@components/queue/useQueueTarget';
import { hasQueueTargets, orderItemTargetFields, readFollowsCard, resolveTargetFields, writeFollowsCard } from '@lib/queue/target';
import { StationDot } from '@components/stations/StationChip';
import '../../lib/NumberUtils';
import {
  Button,
  ButtonGroup,
  Card,
  CardActions,
  CardBody,
  CardTitle,
  FormControl,
  Input,
  Label,
  LabelText,
  Loading as UiLoading,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '@components/ui';

interface OrderItem {
  type: 'cocktail' | 'glass';
  id: string;
  name: string;
  price: number;
  deposit: number;
  amount: number;
  returnedDeposit: number; // Anzahl zurückgegebener Gläser (Pfand wird abgezogen)
  notes?: string; // Kommentar für Cocktails
  /** Station of the card group the cocktail was picked from ("Wie Karte"); null/undefined outside a group with stations. */
  cardStationId?: string | null;
}

interface OrderViewProps {
  cocktailCards: CardSummaryDto[];
  workspaceId: string;
}

export const OrderView = React.memo(function OrderView({ cocktailCards, workspaceId }: OrderViewProps) {
  const { t } = useTranslation(['order', 'common', 'entity', 'errors', 'cocktail']);
  const _router = useRouter();
  const _modalContext = useContext(ModalContext);
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [selectedCard, setSelectedCard] = useState<CardDto | undefined>(undefined);
  const [selectedCardLoading, setSelectedCardLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [cocktails, setCocktails] = useState<CocktailSummaryDto[]>([]);
  const [filteredCocktails, setFilteredCocktails] = useState<CocktailSummaryDto[]>([]);
  const [glasses, setGlasses] = useState<GlassModel[]>([]);
  const [glassesLoading, setGlassesLoading] = useState(false);
  const [cocktailsLoading, setCocktailsLoading] = useState(false);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [globalNotes, setGlobalNotes] = useState<string>('');
  // "Für": where the order goes; the stations and devices of the bar are loaded again when the order view opens.
  const queueTarget = useQueueTarget(workspaceId, { reloadOnMount: true });
  // "Wie Karte": the default while the chosen card has stations; choosing a target overrides it (remembered per bar).
  // Read once on mount: the chip only renders after the card was loaded in the browser, so there is no hydration gap.
  const [followsCard, setFollowsCard] = useState(() => readFollowsCard(typeof window === 'undefined' ? null : window.localStorage, workspaceId));
  // Offered while the chosen card has groups with stations.
  const cardChoiceAvailable = !!selectedCard && selectedCardId !== 'all' && selectedCard.groups.some((group) => (group.stationIds?.length ?? 0) > 0);
  // Where one cocktail of the order goes: used to send it and for its marker in the summary.
  const itemTargetFields = useCallback(
    (item: OrderItem) =>
      orderItemTargetFields({
        followsCard: cardChoiceAvailable && followsCard,
        cardStationId: item.cardStationId,
        chosen: queueTarget.fields,
        fallback: queueTarget.defaultFields,
      }),
    [cardChoiceAvailable, followsCard, queueTarget.fields, queueTarget.defaultFields],
  );
  const rememberFollowsCard = useCallback(
    (follows: boolean) => {
      setFollowsCard(follows);
      writeFollowsCard(typeof window === 'undefined' ? null : window.localStorage, workspaceId, follows);
    },
    [workspaceId],
  );

  // Fetch glasses
  useEffect(() => {
    fetchGlasses(workspaceId, setGlasses, setGlassesLoading, t('errors:loadGlasses'));
  }, [workspaceId, t]);

  // Fetch cocktails
  useEffect(() => {
    if (!workspaceId) return;
    setCocktailsLoading(true);
    apiV1FetchSafe<CocktailSummaryDto[]>(`/api/v1/workspaces/${workspaceId}/cocktails?search=`, undefined, t('cocktail:error.load'))
      .then((data) => {
        if (data) setCocktails(data);
      })
      .finally(() => setCocktailsLoading(false));
  }, [workspaceId, t]);

  // Fetch full card when a specific card is selected
  useEffect(() => {
    if (!workspaceId || !selectedCardId || selectedCardId === 'all') {
      setSelectedCard(undefined);
      return;
    }

    setSelectedCardLoading(true);
    apiV1FetchSafe<CardDto>(`/api/v1/workspaces/${workspaceId}/cards/${selectedCardId}`, undefined, t('errors:loadCard'))
      .then((data) => {
        setSelectedCard(data);
      })
      .finally(() => setSelectedCardLoading(false));
  }, [workspaceId, selectedCardId, t]);
  // Filter cocktails based on search term (used for "Alle Cocktails"-Ansicht)
  useEffect(() => {
    const searchLower = searchTerm.toLowerCase().trim();

    const filtered = cocktails.filter((c) => {
      if (c.isArchived) return false;
      if (!searchLower) return true;

      return (
        c.name.toLowerCase().includes(searchLower) ||
        c.description?.toLowerCase().includes(searchLower) ||
        c.tags.some((tag) => tag.toLowerCase().includes(searchLower))
      );
    });

    setFilteredCocktails(filtered);
  }, [cocktails, searchTerm]);

  const addReturnedGlass = useCallback(
    (glass: GlassModel) => {
      // Ein Glas wurde zurückgegeben (Pfand wird abgezogen)
      const existingItem = orderItems.find((item) => item.type === 'glass' && item.id === glass.id);

      if (existingItem) {
        setOrderItems(orderItems.map((item) => (item === existingItem ? { ...item, returnedDeposit: item.returnedDeposit + 1 } : item)));
      } else {
        setOrderItems([
          ...orderItems,
          {
            type: 'glass',
            id: glass.id,
            name: glass.name,
            price: 0,
            deposit: glass.deposit,
            amount: 0,
            returnedDeposit: 1,
          },
        ]);
      }
    },
    [orderItems],
  );

  const addCocktailToOrder = useCallback(
    (cocktail: CocktailSummaryDto, isReturnedDeposit: boolean = false, cardStationId: string | null = null) => {
      if (isReturnedDeposit) {
        // Ein gleiches Glas wurde zurückgegeben - erstelle ein separates Glas-Item
        if (!cocktail.glass) {
          alertService.warn(t('order:cocktailNoGlass'));
          return;
        }

        // Finde das entsprechende Glas in der Gläser-Liste
        const glass = glasses.find((g) => g.id === cocktail.glass?.id);
        if (!glass) {
          alertService.warn(t('order:glassNotFound'));
          return;
        }

        // Verwende die gleiche Logik wie beim direkten Auswählen eines Glases
        addReturnedGlass(glass);
      } else {
        // Neuer Cocktail - das Glas-Pfand ist bereits im Cocktail-Item enthalten
        const existingItem = orderItems.find((item) => item.type === 'cocktail' && item.id === cocktail.id && (item.cardStationId ?? null) === cardStationId);

        if (existingItem) {
          setOrderItems(orderItems.map((item) => (item === existingItem ? { ...item, amount: item.amount + 1 } : item)));
        } else {
          setOrderItems([
            ...orderItems,
            {
              type: 'cocktail',
              id: cocktail.id,
              name: cocktail.name,
              price: cocktail.price ?? 0,
              deposit: cocktail.glass?.deposit ?? 0,
              amount: 1,
              returnedDeposit: 0,
              notes: '',
              cardStationId,
            },
          ]);
        }
      }
    },
    [orderItems, glasses, addReturnedGlass, t],
  );

  const updateItemAmount = useCallback(
    (item: OrderItem, delta: number) => {
      if (item.amount + delta <= 0) {
        setOrderItems(orderItems.filter((i) => i !== item));
      } else {
        setOrderItems(orderItems.map((i) => (i === item ? { ...item, amount: item.amount + delta } : i)));
      }
    },
    [orderItems],
  );

  const addReturnedDeposit = useCallback(
    (item: OrderItem) => {
      // Ein gleiches Glas wurde zurückgegeben (Pfand wird abgezogen)
      setOrderItems(orderItems.map((i) => (i === item ? { ...item, returnedDeposit: item.returnedDeposit + 1 } : i)));
    },
    [orderItems],
  );

  const removeReturnedDeposit = useCallback(
    (item: OrderItem, delta: number = 1) => {
      if (item.returnedDeposit - delta <= 0) {
        // Wenn keine zurückgegebenen Gläser mehr, Item entfernen wenn auch amount 0
        if (item.amount === 0) {
          setOrderItems(orderItems.filter((i) => i !== item));
        } else {
          setOrderItems(orderItems.map((i) => (i === item ? { ...item, returnedDeposit: 0 } : i)));
        }
      } else {
        setOrderItems(orderItems.map((i) => (i === item ? { ...item, returnedDeposit: item.returnedDeposit - delta } : i)));
      }
    },
    [orderItems],
  );

  const clearOrder = useCallback(() => {
    setOrderItems([]);
  }, []);

  const addToQueue = useCallback(async () => {
    const cocktailItems = orderItems.filter((item) => item.type === 'cocktail');

    if (cocktailItems.length === 0) {
      alertService.warn(t('order:noCocktailsInOrder'));
      return;
    }

    setSubmitting(true);
    try {
      // Sortiere Cocktails nach Name, damit sie korrekt gruppiert werden
      const sortedCocktailItems = [...cocktailItems].sort((a, b) => a.name.localeCompare(b.name));
      // Füge Cocktails sequenziell hinzu, damit die Reihenfolge erhalten bleibt
      for (const item of sortedCocktailItems) {
        await addCocktailToQueue({
          workspaceId,
          cocktailId: item.id,
          amount: item.amount,
          notes: globalNotes.trim() || undefined,
          target: itemTargetFields(item),
          setSubmitting: () => {},
          onSuccess: () => {},
        });
      }

      alertService.success(t('entity:addedToQueue'));
      clearOrder();
      setGlobalNotes('');
    } catch (error) {
      console.error('OrderView -> addToQueue', error);
      alertService.error(t('errors:addToQueue'));
    } finally {
      setSubmitting(false);
    }
  }, [orderItems, workspaceId, clearOrder, globalNotes, t, itemTargetFields]);

  // Calculate totals
  const totalCocktailPrice = orderItems.filter((item) => item.type === 'cocktail').reduce((sum, item) => sum + item.price * item.amount, 0);

  // Pfand für neue Gläser (bei Cocktails mit deposit)
  const totalNewDeposit = orderItems.filter((item) => item.type === 'cocktail' && item.deposit > 0).reduce((sum, item) => sum + item.deposit * item.amount, 0);

  // Zurückgegebener Pfand (wird abgezogen)
  const totalReturnedDeposit = orderItems.reduce((sum, item) => sum + item.deposit * item.returnedDeposit, 0);

  const totalPrice = totalCocktailPrice + totalNewDeposit - totalReturnedDeposit;
  const _depositReturn = totalReturnedDeposit;

  // Group glasses by deposit
  const groupedGlasses = glasses.reduce(
    (acc, glass) => {
      const depositKey = glass.deposit.toString();
      if (!acc[depositKey]) {
        acc[depositKey] = [];
      }
      acc[depositKey].push(glass);
      return acc;
    },
    {} as Record<string, GlassModel[]>,
  );

  // Cocktails, die explizit in der ausgewählten Karte vorkommen
  const cocktailsOnSelectedCardIds = selectedCard
    ? new Set<string>(
        selectedCard.groups
          .flatMap((group) => group.items ?? [])
          .map((item) => item.cocktail.id)
          .filter((id: string | undefined): id is string => !!id),
      )
    : new Set<string>();

  // Weitere Cocktails, die durch die Suche gefunden werden, aber nicht auf der aktuellen Karte liegen
  const additionalCocktailsForSearch =
    selectedCard && selectedCardId !== 'all' && searchTerm.trim().length > 0
      ? filteredCocktails.filter((cocktail) => !cocktailsOnSelectedCardIds.has(cocktail.id))
      : [];

  const matchesSearchTerm = (cocktail: CocktailSummaryDto) => {
    const searchLower = searchTerm.toLowerCase().trim();
    if (!searchLower) return !cocktail.isArchived;
    if (cocktail.isArchived) return false;

    return (
      cocktail.name.toLowerCase().includes(searchLower) ||
      cocktail.description?.toLowerCase().includes(searchLower) ||
      cocktail.tags.some((tag) => tag.toLowerCase().includes(searchLower))
    );
  };

  const getCocktailsForGroup = (group: CardGroupDto): CocktailSummaryDto[] => {
    return group.items
      .sort((a, b) => (a.itemNumber ?? 0) - (b.itemNumber ?? 0))
      .map((item) => cocktails.find((c) => c.id === item.cocktail.id))
      .filter((cocktail: CocktailSummaryDto | undefined): cocktail is CocktailSummaryDto => !!cocktail && matchesSearchTerm(cocktail));
  };
  const CocktailTile = React.memo(function CocktailTile({ cocktail, cardStationId = null }: { cocktail: CocktailSummaryDto; cardStationId?: string | null }) {
    const price = cocktail.price ?? 0;
    const deposit = cocktail.glass?.deposit ?? 0;

    return (
      <button
        key={cocktail.id}
        type="button"
        className="flex w-40 flex-col items-center gap-2 rounded-lg border border-base-300 bg-base-100/60 p-2 text-center text-sm transition hover:border-primary hover:bg-base-100"
        onClick={() => addCocktailToOrder(cocktail, false, cardStationId)}
      >
        <div className="h-20 w-20 overflow-hidden rounded-full bg-base-300">
          {cocktail.hasImage ? (
            <AvatarImage
              src={cocktail.imageUrl ?? ''}
              alt={cocktail.name}
              altComponent={
                <div className="flex h-full w-full items-center justify-center text-xs font-semibold">{cocktail.name.trim().charAt(0).toUpperCase()}</div>
              }
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs font-semibold">{cocktail.name.trim().charAt(0).toUpperCase()}</div>
          )}
        </div>
        <div className="line-clamp-2 text-xs font-medium">{cocktail.name}</div>
        <div className="text-xs text-base-content/80">
          {t('common:euroValue', { value: price.formatPrice() })}{' '}
          {deposit > 0 && <span className="text-[0.65rem] text-base-content/60">{t('order:depositWithAmount', { amount: deposit.formatPrice() })}</span>}
        </div>
      </button>
    );
  });

  return (
    <div className="flex h-screen flex-col gap-2">
      {/* Erste Zeile: Kombinierte Suche & Cocktails nach Karte (volle Breite, nur horizontal scrollend) */}
      <div className="flex max-h-[calc(50vh-2rem)] flex-1 flex-col overflow-hidden">
        <Card className="h-full bg-base-100 shadow-md">
          <CardBody className="flex h-full flex-col">
            {/* Header: Titel, Suche, Kartenauswahl */}
            <div className="flex flex-col items-start gap-2 md:flex-row md:justify-between">
              <div className={'h-full items-center'}>
                <CardTitle className="text-xl">{t('order:overview')}</CardTitle>
                <p className="text-sm text-base-content/70">{t('order:overviewHint')}</p>
              </div>
              <div className="flex w-full flex-row items-end gap-2 md:w-2/3">
                <div className="flex-1">
                  <Label className="flex-row items-baseline justify-between py-1">
                    <LabelText className="text-xs xl:text-base">{t('order:searchCocktail')}</LabelText>
                    <span className="text-xs text-base-content/60">
                      {cocktailsLoading ? t('common:loading') : filteredCocktails.length > 0 ? `${filteredCocktails.length}` : t('order:noCocktailsFound')}
                    </span>
                  </Label>
                  <ButtonGroup className="w-full">
                    <Input
                      joinItem
                      inputSize="sm"
                      className="w-full xl:h-10 xl:min-h-10"
                      placeholder={t('order:searchPlaceholder')}
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      joinItem
                      size="sm"
                      className={`border-primary text-primary hover:bg-primary/10 xl:h-10 xl:min-h-10 ${cocktailsLoading ? 'w-fit px-2' : 'aspect-square p-0'}`}
                      disabled={cocktailsLoading}
                    >
                      {cocktailsLoading ? <UiLoading size="xs" /> : <BsSearch />}
                    </Button>
                  </ButtonGroup>
                </div>
                <div className="flex-1">
                  <Label className="py-1">
                    <LabelText className="text-xs xl:text-base">{t('order:selectCard')}</LabelText>
                  </Label>
                  <Select selectSize="sm" className="w-full xl:h-10 xl:min-h-10" value={selectedCardId} onChange={(e) => setSelectedCardId(e.target.value)}>
                    <option value="all">{t('order:allCocktails')}</option>
                    {cocktailCards.map((card) => (
                      <option key={card.id} value={card.id}>
                        {card.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </div>

            {/* Inhalt: Gruppen & Cocktails horizontal */}
            <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
              {cocktailsLoading || selectedCardLoading ? (
                <div className="flex h-full items-center justify-center">
                  <Loading />
                </div>
              ) : selectedCardId === 'all' || !selectedCard ? (
                <>
                  {filteredCocktails.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-base-content/70">{t('order:noCocktailsFound')}</div>
                  ) : (
                    <div className="flex h-full items-stretch gap-2">
                      {/* Pseudo-Gruppe "Alle" */}
                      <div className="2 flex h-full w-full flex-col">
                        <h3 className="shrink-0 text-lg font-semibold">{t('order:allCocktails')}</h3>
                        <div className="min-h-0 flex-1 overflow-y-auto">
                          <div className="flex flex-row flex-wrap justify-between gap-2">
                            {filteredCocktails
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .map((cocktail) => (
                                <CocktailTile key={cocktail.id} cocktail={cocktail} />
                              ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex h-full items-stretch gap-2">
                  {selectedCard.groups
                    .sort((a, b) => (a.groupNumber ?? 0) - (b.groupNumber ?? 0))
                    .map((group) => {
                      const cocktailsInGroup = getCocktailsForGroup(group);
                      if (cocktailsInGroup.length === 0) {
                        return null;
                      }

                      return (
                        <div key={group.id ?? group.name} className={`flex h-full ${cocktailsInGroup.length > 1 ? 'min-w-[21rem]' : ''} flex-col gap-2`}>
                          <h3 className="shrink-0 text-lg font-semibold">{group.name}</h3>
                          <div className="min-h-0 flex-1 overflow-y-auto">
                            <div className="flex flex-row flex-wrap gap-2">
                              {cocktailsInGroup.map((cocktail) => (
                                <CocktailTile key={cocktail.id} cocktail={cocktail} cardStationId={group.stationIds?.[0] ?? null} />
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                  {additionalCocktailsForSearch.length > 0 && (
                    <div className="flex h-full w-full flex-col gap-2">
                      <h3 className="shrink-0 text-lg font-semibold">{t('order:moreCocktails')}</h3>
                      <div className="min-h-0 flex-1 overflow-y-auto">
                        <div className="flex flex-row flex-wrap gap-2">
                          {additionalCocktailsForSearch
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map((cocktail) => (
                              <CocktailTile key={cocktail.id} cocktail={cocktail} />
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </CardBody>
        </Card>
      </div>

      {/* Zweite Zeile: Gläser (1/2) & Bestellung (1/2) */}
      <div className="flex max-h-[calc(50vh-2rem)] flex-1 flex-col gap-2 overflow-y-auto md:flex-row md:overflow-hidden">
        {/* Gläser */}
        <div className="w-full md:w-1/2">
          <Card className="h-full">
            <CardBody className="flex h-full flex-col">
              <CardTitle className="text-xl">{t('order:glasses')}</CardTitle>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                {glassesLoading ? (
                  <Loading />
                ) : glasses.length === 0 ? (
                  <div className="py-8 text-center text-base-content/70">{t('order:noGlasses')}</div>
                ) : (
                  Object.entries(groupedGlasses)
                    .sort(([a], [b]) => parseFloat(b) - parseFloat(a))
                    .map(([deposit, glassesInGroup]) => (
                      <div key={deposit} className="">
                        <div className="p-4">
                          <div className="mb-2">
                            <CardTitle className="text-lg">{t('order:deposit', { amount: parseFloat(deposit).formatPrice() })}</CardTitle>
                          </div>
                          <div className="flex flex-wrap justify-between gap-2">
                            {glassesInGroup.map((glass) => (
                              <div
                                key={glass.id}
                                className="flex flex-col items-center gap-2 rounded-lg border border-base-300 bg-base-100/60 p-2 text-center text-xs transition hover:cursor-pointer hover:border-primary hover:bg-base-100"
                                onClick={() => addReturnedGlass(glass)}
                              >
                                <div className={`h-16 w-16 overflow-hidden rounded-full ${glass.hasImage ? GLASS_IMAGE_TILE_CLASS : 'bg-base-300'}`}>
                                  {!glass.hasImage ? (
                                    <DefaultGlassIcon />
                                  ) : (
                                    <AvatarImage
                                      src={glass.imageUrl ?? ''}
                                      alt={glass.name}
                                      altComponent={<DefaultGlassIcon />}
                                      className={GLASS_IMAGE_TILE_CLASS}
                                    />
                                  )}
                                </div>
                                <span className="max-w-[4rem] text-center text-xs break-words">{glass.name}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))
                )}
              </div>
            </CardBody>
          </Card>
        </div>

        {/* Bestellung */}
        <div className="w-full md:w-1/2">
          <Card className="h-full">
            <CardBody className="flex h-full flex-col">
              <div className="flex items-start justify-between gap-2">
                <CardTitle className="text-2xl">{t('order:order')}</CardTitle>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="border-error text-error hover:bg-error/10 xl:h-8 xl:min-h-8 xl:px-3"
                  onClick={() => {
                    clearOrder();
                    setGlobalNotes('');
                  }}
                  disabled={orderItems.length === 0}
                >
                  <FaTrash />
                  {t('order:clearOrder')}
                </Button>
              </div>
              {orderItems.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-8 text-center text-base-content/70">{t('order:emptyOrder')}</div>
              ) : (
                <>
                  <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto">
                    <Table zebra compact className="xl:text-base">
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>{t('order:item')}</TableHeaderCell>
                          <TableHeaderCell>{t('order:quantity')}</TableHeaderCell>
                          <TableHeaderCell>{t('order:price')}</TableHeaderCell>
                          <TableHeaderCell>{t('order:depositColumn')}</TableHeaderCell>
                          <TableHeaderCell className="text-right">{t('order:total')}</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {orderItems
                          .filter((item) => item.amount > 0 || item.returnedDeposit > 0)
                          .map((item, index) => {
                            const newDeposit = item.type === 'cocktail' && item.deposit > 0 ? item.deposit * item.amount : 0;
                            const returnedDeposit = item.deposit * item.returnedDeposit;
                            const itemTotal = item.type === 'cocktail' ? item.price * item.amount + newDeposit - returnedDeposit : -returnedDeposit;

                            return (
                              <TableRow key={`${item.type}-${item.id}-${index}`}>
                                <TableCell>
                                  {item.type === 'cocktail' && hasQueueTargets(queueTarget.targets) ? (
                                    <span className="inline-flex items-center gap-2">
                                      <OrderItemTargetMarker target={resolveTargetFields(itemTargetFields(item), queueTarget.targets)} />
                                      {item.name}
                                    </span>
                                  ) : (
                                    item.name
                                  )}
                                </TableCell>
                                <TableCell>
                                  {(item.amount > 0 || item.returnedDeposit > 0) && (
                                    <div className="flex">
                                      {item.amount > 0 && (
                                        <div className="flex flex-row justify-center gap-1">
                                          <ButtonGroup>
                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="xs"
                                              joinItem
                                              className="xl:h-8 xl:min-h-8"
                                              onClick={() => updateItemAmount(item, -1)}
                                            >
                                              <FaMinus />
                                            </Button>
                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="xs"
                                              joinItem
                                              className="pointer-events-none border-primary text-primary xl:h-8 xl:min-h-8"
                                            >
                                              {item.amount}
                                            </Button>
                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="xs"
                                              joinItem
                                              className="border-l-primary xl:h-8 xl:min-h-8"
                                              onClick={() => updateItemAmount(item, 1)}
                                            >
                                              <FaPlus />
                                            </Button>
                                          </ButtonGroup>
                                          {item.type === 'cocktail' && item.deposit > 0 && (
                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="xs"
                                              className="w-fit xl:h-8 xl:min-h-8"
                                              onClick={() => {
                                                const cocktail = cocktails.find((c) => c.id === item.id);
                                                if (cocktail?.glass) {
                                                  const glass = glasses.find((g) => g.id === cocktail.glass?.id);
                                                  if (glass) {
                                                    addReturnedGlass(glass);
                                                  }
                                                }
                                              }}
                                            >
                                              <FaReply /> {t('order:glass')}
                                            </Button>
                                          )}
                                        </div>
                                      )}
                                      {item.amount === 0 && item.returnedDeposit > 0 && (
                                        <ButtonGroup>
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="xs"
                                            joinItem
                                            className="xl:h-8 xl:min-h-8"
                                            onClick={() => removeReturnedDeposit(item, 1)}
                                          >
                                            <FaMinus />
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="xs"
                                            joinItem
                                            className="pointer-events-none border-primary text-primary xl:h-8 xl:min-h-8"
                                          >
                                            {item.returnedDeposit}
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="xs"
                                            joinItem
                                            className="border-l-primary xl:h-8 xl:min-h-8"
                                            onClick={() => addReturnedDeposit(item)}
                                          >
                                            <FaPlus />
                                          </Button>
                                        </ButtonGroup>
                                      )}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="text-nowrap">
                                  {item.type === 'cocktail' && item.amount > 0 ? (item.price * item.amount).formatPrice() : (0).formatPrice()} €
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-col gap-1">
                                    {newDeposit > 0 && <span className="text-nowrap">+{newDeposit.formatPrice()} €</span>}
                                    {returnedDeposit > 0 && <span className="text-nowrap text-success">-{returnedDeposit.formatPrice()} €</span>}
                                    {newDeposit === 0 && returnedDeposit === 0 && <span className="text-nowrap">{t('order:zeroEuro')}</span>}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-bold text-nowrap">{itemTotal.formatPrice()} €</TableCell>
                              </TableRow>
                            );
                          })}
                      </TableBody>
                    </Table>
                  </div>
                  <div className={'grid grid-cols-1 xl:grid-cols-2'}>
                    <div className="hidden xl:block"></div>
                    <div className="flex flex-col gap-1 text-xs xl:text-base">
                      <div className="flex justify-between">
                        <span className={'font-semibold'}>{t('order:totalCocktailPrice')}</span>
                        <span>{t('common:euroValue', { value: totalCocktailPrice.formatPrice() })}</span>
                      </div>
                      {totalNewDeposit > 0 && (
                        <div className="flex justify-between">
                          <span className={'font-semibold'}>{t('order:depositNew')}</span>
                          <span>+{totalNewDeposit.formatPrice()} €</span>
                        </div>
                      )}
                      {totalReturnedDeposit > 0 && (
                        <div className="flex justify-between">
                          <span className={'font-semibold'}>{t('order:depositReturned')}</span>
                          <span className="text-success">-{totalReturnedDeposit.formatPrice()} €</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold">
                        <span>{t('order:totalPrice')}</span>
                        <span className="text-right text-primary">{t('common:euroValue', { value: totalPrice.formatPrice() })}</span>
                      </div>
                    </div>
                  </div>
                  <div className="gap-2">
                    <CardActions className="flex gap-2">
                      {/* A row of its own: the note and the add button keep their room on a tablet. */}
                      <QueueTargetSelect
                        targets={queueTarget.targets}
                        value={queueTarget.target}
                        onChange={(target) => {
                          rememberFollowsCard(false);
                          queueTarget.setTarget(target);
                        }}
                        cardChoice={cardChoiceAvailable ? { checked: followsCard, onChoose: () => rememberFollowsCard(true) } : undefined}
                        ownDeviceId={queueTarget.ownDeviceId}
                        size="sm"
                        className="basis-full"
                        labelClassName="text-xs xl:text-base"
                      />
                      <FormControl className="flex-1">
                        <Label className="text-xs xl:text-base">
                          <LabelText>{t('order:noteForAll')}</LabelText>
                        </Label>
                        <Input
                          type="text"
                          inputSize="sm"
                          className="w-full xl:h-10 xl:min-h-10"
                          placeholder={t('order:notesPlaceholder')}
                          value={globalNotes}
                          onChange={(e) => setGlobalNotes(e.target.value)}
                        />
                      </FormControl>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="self-end xl:h-10 xl:min-h-10"
                        onClick={addToQueue}
                        disabled={submitting || orderItems.filter((item) => item.type === 'cocktail').length === 0}
                      >
                        {submitting ? <UiLoading size="sm" /> : t('order:addToQueue')}
                      </Button>
                    </CardActions>
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
});

/** Where a cocktail of the order goes: the station's colour dot, a tablet for a device, nothing for "Alle". */
function OrderItemTargetMarker({ target }: { target: ReturnType<typeof resolveTargetFields> }) {
  if (!target) return null;
  const name = target.kind === 'station' ? target.station.name : target.device.name;
  return (
    <span
      className="inline-flex shrink-0 items-center"
      title={name}
      data-order-item-target={target.kind === 'station' ? `station:${target.station.id}` : `device:${target.device.id}`}
    >
      {target.kind === 'station' ? <StationDot color={target.station.color} /> : <FaTabletAlt aria-hidden className="text-base-content/70" />}
      <span className="sr-only">{name}</span>
    </span>
  );
}
