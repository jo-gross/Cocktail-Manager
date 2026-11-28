import React from 'react';
import { useTranslation } from 'react-i18next';
import CocktailRecipeCardItem, { CocktailRecipeOverviewItemRef } from '@components/cocktails/CocktailRecipeCardItem';
import { PageCenter } from '@components/layout/PageCenter';
import { StationChip } from '@components/stations/StationChip';
import { Button, Collapse, CollapseContent, CollapseTitle } from '@components/ui';
import { GUEST_MENU_EXTRAS_GROUP_ID, type DisplayedGroup } from '@lib/stations/groupDisplay';
import type { CardDto, CardGroupDto } from '@lib/schemas/cards';
import type { GuestMenuExtrasDto } from '@lib/schemas/guestMenus';
import type { StationDto } from '@lib/schemas/stations';
import { tintedSurface } from '@lib/stations/palette';
import type { CardGroupDisplayState } from './useCardGroupDisplay';
import '@lib/NumberUtils';

/** Display options of the cocktail tiles (user settings of the bartender view). */
export interface CardGroupItemOptions {
  showImage: boolean;
  showTags: boolean;
  showStatisticActions: boolean;
  showDescription: boolean;
  showNotes: boolean;
  showHistory: boolean;
  showRating: boolean;
}

interface CardGroupListProps {
  card: CardDto;
  /** Cocktails that are only on the active guest menu; rendered as the last group. */
  guestMenuExtras?: GuestMenuExtrasDto;
  stations: readonly StationDto[];
  state: CardGroupDisplayState;
  lessItems: boolean;
  itemOptions: CardGroupItemOptions;
  /** Tile handles by cocktail id (refresh after a rating, re-clamp after a layout change). */
  itemRefs: React.RefObject<{ [cocktailId: string]: CocktailRecipeOverviewItemRef | null }>;
}

/**
 * Groups of a card in the bartender view, with the guest-menu extras as the last group. Which groups are shown, their
 * order and marking come from `state.display` (lib/stations/groupDisplay.ts); with mode `ALL` the output is the same
 * as before stations existed.
 */
export function CardGroupList({ card, guestMenuExtras, stations, state, lessItems, itemOptions, itemRefs }: CardGroupListProps) {
  const { t, i18n } = useTranslation(['common', 'manage', 'entity']);
  const { display, collapsedGroupIds, toggleGroup, setShowAll } = state;

  const gridClassName = `grid ${lessItems ? '2xl:grid-cols-5' : '2xl:grid-cols-6'} ${lessItems ? 'xl:grid-cols-3' : 'xl:grid-cols-4'} ${lessItems ? 'md:grid-cols-2' : 'md:grid-cols-3'} ${lessItems ? 'xs:grid-cols-1' : 'xs:grid-cols-2'} grid-cols-1 gap-3 p-0`;

  const renderGroup = ({ group, highlighted, stationIds }: DisplayedGroup<CardGroupDto>) => {
    const groupStations = highlighted ? stations.filter((station) => stationIds.includes(station.id)) : [];
    const title = (
      <>
        {group.name}
        {group.groupPrice != undefined ? t('common:groupPriceSuffix', { price: group.groupPrice.formatPrice({ locale: i18n.language }) }) : ''}
      </>
    );
    return (
      <Collapse
        key={`card-${card.id}-group-${group.id}`}
        arrow
        open={!collapsedGroupIds.has(group.id)}
        className="rounded-xl print:p-1"
        // A marked group keeps the card shape and gets a light tint of its station's colour.
        style={highlighted ? { backgroundColor: tintedSurface(groupStations[0]?.color) } : undefined}
        data-station-group={highlighted ? 'true' : undefined}
      >
        <CollapseTitle className="text-center text-2xl font-bold" onClick={() => toggleGroup(group.id)}>
          {highlighted ? (
            <>
              <span>{title}</span>
              <span
                className="flex flex-wrap justify-end gap-1"
                aria-label={t('manage:overview.station.groupOf', { stations: groupStations.map((s) => s.name).join(', ') })}
              >
                {groupStations.map((station) => (
                  <StationChip key={station.id} station={station} />
                ))}
              </span>
            </>
          ) : (
            title
          )}
        </CollapseTitle>
        <CollapseContent>
          <div className={gridClassName}>
            {group.items.length == 0 ? (
              <div className={'col-span-full text-center'}>{t('common:emptyEntriesPresent')}</div>
            ) : (
              group.items
                ?.sort((a, b) => a.itemNumber - b.itemNumber)
                .map((groupItem, index) => {
                  const cocktailId = groupItem.cocktail?.id;
                  if (cocktailId != undefined) {
                    return (
                      <CocktailRecipeCardItem
                        key={`card-${card.id}-group-${group.id}-cocktail-${cocktailId}-${index}`}
                        ref={(el) => {
                          itemRefs.current[cocktailId] = el;
                        }}
                        showImage={itemOptions.showImage}
                        showTags={itemOptions.showTags}
                        showDetailsOnClick={true}
                        showPrice={groupItem.specialPrice == undefined && group.groupPrice == undefined}
                        specialPrice={groupItem.specialPrice ?? group.groupPrice ?? undefined}
                        cocktailRecipe={cocktailId}
                        showStatisticActions={itemOptions.showStatisticActions}
                        showDescription={itemOptions.showDescription}
                        showNotes={itemOptions.showNotes}
                        showHistory={itemOptions.showHistory}
                        showRating={itemOptions.showRating}
                      />
                    );
                  } else {
                    return (
                      <div key={`card-${card.id}-group-${group.id}-cocktail-missing-${index}`} className="text-center text-sm opacity-70">
                        {t('manage:overview.cocktailUnavailable')}
                      </div>
                    );
                  }
                })
            )}
          </div>
        </CollapseContent>
      </Collapse>
    );
  };

  return (
    <>
      {card.groups.length == 0 ? (
        <PageCenter>
          <div className={'text-center'}>{t('entity:noGroupsOnCard')}</div>
        </PageCenter>
      ) : (
        display.groups.map(renderGroup)
      )}
      {card.groups.length > 0 && display.mode === 'ONLY' && (display.noMatch || display.hiddenCount > 0 || display.showingAll) ? (
        <div className="flex flex-wrap items-center justify-center gap-3 py-2 text-center print:hidden" role="status">
          {display.showingAll ? null : (
            <span className="text-base-content/70">
              {display.noMatch ? t('manage:overview.station.noMatch') : t('manage:overview.station.hiddenGroups', { count: display.hiddenCount })}
            </span>
          )}
          {display.canShowAll ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAll(!display.showingAll)}>
              {display.showingAll ? t('manage:overview.station.showOnlyStation') : t('manage:overview.station.showAll')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {guestMenuExtras && display.showExtras ? (
        <Collapse arrow open={!collapsedGroupIds.has(GUEST_MENU_EXTRAS_GROUP_ID)} className="rounded-xl print:p-1">
          <CollapseTitle className="text-center text-2xl font-bold" onClick={() => toggleGroup(GUEST_MENU_EXTRAS_GROUP_ID)}>
            {t('manage:overview.guestMenuExtras')}
            <div className="text-sm font-normal opacity-70">
              {t('manage:overview.guestMenuExtrasHint', { menu: guestMenuExtras.menus.map((menu) => menu.name).join(', ') })}
            </div>
          </CollapseTitle>
          <CollapseContent>
            <div className={gridClassName}>
              {guestMenuExtras.cocktailIds.map((cocktailId) => (
                <CocktailRecipeCardItem
                  key={`card-${card.id}-guest-menu-extra-${cocktailId}`}
                  ref={(el) => {
                    itemRefs.current[cocktailId] = el;
                  }}
                  showImage={itemOptions.showImage}
                  showTags={itemOptions.showTags}
                  showDetailsOnClick={true}
                  showPrice={true}
                  cocktailRecipe={cocktailId}
                  showStatisticActions={itemOptions.showStatisticActions}
                  showDescription={itemOptions.showDescription}
                  showNotes={itemOptions.showNotes}
                  showHistory={itemOptions.showHistory}
                  showRating={itemOptions.showRating}
                />
              ))}
            </div>
          </CollapseContent>
        </Collapse>
      ) : null}
    </>
  );
}
