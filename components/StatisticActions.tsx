import { addCocktailToQueue, addCocktailToStatistic } from '@lib/network/cocktailTracking';
import { MdPlaylistAdd } from 'react-icons/md';
import { FaCheck } from 'react-icons/fa';
import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { UserContext } from '@lib/context/UserContextProvider';
import { deviceCapabilities } from '@lib/devices/clientMode';
import AddCocktailToQueueModal from './modals/AddCocktailToQueueModal';
import SelectSpecifyCocktailForStatisticModal from './modals/SelectSpecifyCocktailForStatisticModal';
import { useOffline } from '@lib/context/OfflineContextProvider';
import { Button, Loading, Tooltip } from '@components/ui';
import { tourTarget } from '@lib/tours/targets';
import { useQueueTarget } from '@components/queue/useQueueTarget';

interface StatisticActionsProps {
  workspaceId: string;
  cocktailId: string;
  cocktailName: string;

  cardId?: string;
  actionSource: 'SEARCH_MODAL' | 'CARD' | 'DETAIL_MODAL' | 'QUEUE';
  notes?: string;
  disabled?: { list?: boolean; listWithNote?: boolean; markAsDone?: boolean };
  initData?: { comment?: string };
  onAddToQueue?: () => void;
  onMarkedAsDone?: () => void;
}

export default function StatisticActions({
  workspaceId,
  cocktailId,
  cardId,
  actionSource,
  disabled,
  notes,
  initData,
  onMarkedAsDone,
  onAddToQueue: _onAddToQueue,
  cocktailName,
}: StatisticActionsProps) {
  const { t } = useTranslation(['cocktail', 'common', 'entity']);
  const [submittingQueue, setSubmittingQueue] = useState(false);
  const [submittingStatistic, setSubmittingStatistic] = useState(false);

  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const { isOnline, isOfflineMode } = useOffline();

  const isOffline = !isOnline || isOfflineMode;
  const offlineTip = isOffline ? t('common:offlineUnavailable') : undefined;
  // A bar device offers what its access allows: queueing from `ORDER`, booking from `BAR`.
  const { canQueue, canWorkQueue } = userContext.device ? deviceCapabilities(userContext.device.device.access) : { canQueue: true, canWorkQueue: true };
  // The quick add goes where the "Für" choice of this browser says (the add dialog and the order view set it).
  const queueTarget = useQueueTarget(workspaceId, { enabled: canQueue && !isOffline });
  if (!canQueue) return null;

  return (
    <div className="@container">
      <div className={`grid grid-cols-2 gap-2 ${canWorkQueue ? '@md:grid-cols-3' : ''}`}>
        <Tooltip tip={offlineTip} className="w-full">
          <Button
            variant="outline"
            className="w-full flex-1"
            type="button"
            {...tourTarget('bar.addToQueue')}
            onClick={() =>
              addCocktailToQueue({
                workspaceId: workspaceId,
                cocktailId: cocktailId,
                target: queueTarget.fields,
                setSubmitting: setSubmittingQueue,
              })
            }
            disabled={submittingQueue || disabled?.list || isOffline}
          >
            <MdPlaylistAdd />
            {t('cocktail:list')}
            {submittingQueue ? <Loading size="sm" /> : null}
          </Button>
        </Tooltip>

        <Tooltip tip={offlineTip} className="w-full">
          <Button
            variant="outline"
            className="w-full flex-1"
            type="button"
            onClick={() =>
              modalContext.openModal(
                <AddCocktailToQueueModal
                  workspaceId={workspaceId}
                  cocktailId={cocktailId}
                  actionSource={actionSource}
                  cocktailName={cocktailName}
                  initComment={initData?.comment}
                />,
              )
            }
            disabled={submittingQueue || disabled?.listWithNote || isOffline}
          >
            <MdPlaylistAdd />
            {t('entity:withNote')}
            {submittingQueue ? <Loading size="sm" /> : null}
          </Button>
        </Tooltip>

        {canWorkQueue ? (
          <Tooltip tip={offlineTip} className="col-span-2 w-full @md:col-span-1">
            <Button
              variant="outline"
              className="w-full border-primary text-primary hover:bg-primary/10"
              type="button"
              onClick={() =>
                addCocktailToStatistic({
                  workspaceId: workspaceId,
                  cocktailId: cocktailId,
                  cardId: cardId,
                  actionSource: actionSource,
                  notes: notes,
                  setSubmitting: setSubmittingStatistic,
                  onSuccess: () => onMarkedAsDone?.(),
                  onNotDecidableError: (options) => {
                    modalContext.openModal(
                      <SelectSpecifyCocktailForStatisticModal
                        workspaceId={workspaceId}
                        cocktailId={cocktailId}
                        cardId={cardId}
                        actionSource={actionSource}
                        cocktailName={cocktailName}
                        options={options}
                        onMarkedAsDone={onMarkedAsDone}
                      />,
                    );
                  },
                })
              }
              disabled={submittingStatistic || disabled?.markAsDone || isOffline}
            >
              <FaCheck />
              {t('cocktail:markedDone')}
              {submittingStatistic ? <Loading size="sm" /> : null}
            </Button>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}
