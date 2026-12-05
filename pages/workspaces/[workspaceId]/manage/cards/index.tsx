import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { FaPlus } from 'react-icons/fa';
import Link from 'next/link';
import type { CardSummaryDto } from '@lib/schemas/cards';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { UserContext } from '@lib/context/UserContextProvider';
import { Role } from '@generated/prisma/client';
import CardOverviewItem from '../../../../../components/cards/CardOverviewItem';
import ListSearchField from '../../../../../components/ListSearchField';
import { NextPageWithPullToRefresh } from '../../../../../types/next';
import { Button, Divider, Skeleton } from '@components/ui';
import { formatDateLocal, getLogicalDate } from '@lib/dateHelpers';
import { apiV1FetchSafe } from '@lib/network/apiV1';
import { fetchWorkspaceSettingsSafe } from '@lib/network/workspaces';
import { tourTarget } from '@lib/tours/targets';
import type { RawWorkspaceSettings } from '@lib/workspace/workspaceLocaleSettings';

function cardFilter(filterString: string) {
  const normalizedFilter = filterString.trim().toLowerCase();
  return (card: CardSummaryDto) => normalizedFilter === '' || card.name.toLowerCase().includes(normalizedFilter);
}

const CardsOverviewPage: NextPageWithPullToRefresh = () => {
  const router = useRouter();
  const { t } = useTranslation(['manage', 'nav', 'errors']);
  const { workspaceId } = router.query;

  const userContext = useContext(UserContext);

  const [cards, setCards] = useState<CardSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterString, setFilterString] = useState('');
  const [dayStartTime, setDayStartTime] = useState<string | undefined>(undefined);

  const today = useMemo(() => formatDateLocal(getLogicalDate(new Date(), dayStartTime)), [dayStartTime]);

  const loadCards = useCallback(() => {
    if (!workspaceId) return;
    setLoading(true);
    apiV1FetchSafe<CardSummaryDto[]>(`/api/v1/workspaces/${workspaceId}/cards?withArchived=true`, undefined, t('errors:loadCards'))
      .then((data) => {
        if (data) setCards(data);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [workspaceId]);

  useEffect(() => {
    loadCards();
  }, [loadCards]);

  const deviceSettings = userContext.device?.workspace.settings;
  useEffect(() => {
    const apply = (settings: RawWorkspaceSettings) => {
      if (settings.statisticDayStartTime) {
        setDayStartTime(settings.statisticDayStartTime);
      }
    };
    // A device (with a MANAGER operator) reads the settings of its bar with its configuration (it may not read GET /settings).
    if (deviceSettings) apply(deviceSettings);
    else fetchWorkspaceSettingsSafe(workspaceId, apply);
  }, [workspaceId, deviceSettings]);

  CardsOverviewPage.pullToRefresh = () => {
    loadCards();
  };

  const activeCards = cards
    .filter((card) => !card.archived)
    .filter(cardFilter(filterString))
    .sort((a, b) => a.name.localeCompare(b.name));
  const archivedCards = cards
    .filter((card) => card.archived)
    .filter(cardFilter(filterString))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <ManageEntityLayout
      backLink={`/workspaces/${workspaceId}/manage`}
      title={t('nav:cards')}
      actions={
        userContext.isUserPermitted(Role.MANAGER) ? (
          <Link href={`/workspaces/${workspaceId}/manage/cards/create`} {...tourTarget('manage.cards.create')}>
            <Button variant="primary" shape="square" size="sm" className="md:h-10 md:min-h-10 md:w-10">
              <FaPlus />
            </Button>
          </Link>
        ) : undefined
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={`card-skeleton-${index}`} className="h-44 w-full rounded-2xl" />
          ))}
        </div>
      ) : cards.length == 0 ? (
        <div className={'text-center'}>{t('manage:noEntriesFound')}</div>
      ) : (
        <div className="flex flex-col gap-4">
          <ListSearchField onFilterChange={setFilterString} />
          {activeCards.length == 0 && archivedCards.length == 0 ? (
            <div className="text-center">{t('manage:noCardsFound')}</div>
          ) : (
            <div className={'grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-4'}>
              {activeCards.length == 0 ? (
                <div className="col-span-full text-center text-base-content/70">{t('manage:noActiveCardsFound')}</div>
              ) : (
                activeCards.map((card) => <CardOverviewItem key={'card-' + card.id} card={card} workspaceId={workspaceId as string} today={today} />)
              )}

              {archivedCards.length > 0 ? (
                <>
                  <Divider className="col-span-full">{t('manage:archived')}</Divider>
                  {archivedCards.map((card) => (
                    <CardOverviewItem key={'card-' + card.id} card={card} workspaceId={workspaceId as string} today={today} />
                  ))}
                </>
              ) : null}
            </div>
          )}
        </div>
      )}
    </ManageEntityLayout>
  );
};

export default CardsOverviewPage;
