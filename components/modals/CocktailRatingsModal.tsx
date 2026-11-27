import React, { useCallback, useContext, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { useRouter } from 'next/router';
import StarsComponent from '../StarsComponent';
import { FaPlus, FaTrashAlt } from 'react-icons/fa';
import { Role } from '@generated/prisma/client';
import { DeleteConfirmationModal } from './DeleteConfirmationModal';
import { alertService } from '@lib/alertService';
import { apiV1FetchSafe, apiV1Mutate, ApiV1RequestError } from '@lib/network/apiV1';
import type { RatingDto } from '@lib/schemas/ratings';
import AddCocktailRatingModal from './AddCocktailRatingModal';
import { formatDate, formatDateTime } from '@lib/DateUtils';
import { Button, Input } from '@components/ui';
import { numberLocale } from '@lib/NumberUtils';

interface CocktailRatingModalProps {
  cocktailId: string;
  cocktailName: string;
  onUpdate?: () => void;
}

export default function CocktailRatingsModal(props: CocktailRatingModalProps) {
  const userContext = useContext(UserContext);
  // Ratings are deleted with a personal sign-in only (bar devices do not reach that operation).
  const canDeleteRatings = userContext.isUserPermitted(Role.MANAGER) && userContext.device === undefined;
  const modalContext = useContext(ModalContext);
  const { t } = useTranslation(['cocktail', 'common', 'errors']);

  const [cocktailRatings, setCocktailRatings] = React.useState<RatingDto[]>([]);

  const router = useRouter();

  const { workspaceId } = router.query;

  const avgRating = (cocktailRatings ?? []).reduce((acc, rating) => acc + (rating.rating ?? 0), 0) / (cocktailRatings ?? []).length;

  const [search, setSearch] = React.useState<string>('');

  const fetchCocktailRating = useCallback(async () => {
    const ratings = await apiV1FetchSafe<RatingDto[]>(
      `/api/v1/workspaces/${workspaceId}/cocktails/${props.cocktailId}/ratings`,
      undefined,
      t('cocktail:error.loadRatings'),
    );
    if (ratings) setCocktailRatings(ratings);
  }, [props.cocktailId, workspaceId, t]);

  const handleDelete = useCallback(
    async (ratingId: string) => {
      try {
        await apiV1Mutate(`/api/v1/workspaces/${workspaceId}/cocktails/${props.cocktailId}/ratings/${ratingId}`, 'DELETE');
        await fetchCocktailRating();
        props.onUpdate?.();
        alertService.success(t('common:success.deleted'));
      } catch (error) {
        console.error(`CocktailRatingModal[${ratingId}] -> delete`, error);
        alertService.error(error instanceof ApiV1RequestError ? error.message : t('errors:delete'));
      }
    },
    [fetchCocktailRating, props, workspaceId, t],
  );

  useEffect(() => {
    fetchCocktailRating();
  }, [fetchCocktailRating]);

  return (
    <div className={'flex flex-col gap-2'}>
      <div className={'flex flex-row items-center gap-1 text-2xl font-bold'}>
        {props.cocktailName} -{' '}
        {cocktailRatings.length > 0
          ? avgRating.toLocaleString(numberLocale(), {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            })
          : 'N/A'}{' '}
        <StarsComponent rating={avgRating} /> ({cocktailRatings.length})<div className={'flex-grow'}></div>
        <Button
          type={'button'}
          variant="outline"
          size="sm"
          className="print:hidden"
          onClick={() =>
            modalContext.openModal(<AddCocktailRatingModal cocktailId={props.cocktailId} cocktailName={props.cocktailName} onCreated={fetchCocktailRating} />)
          }
        >
          <FaPlus /> {t('cocktail:addRating')}
        </Button>
      </div>

      <Input inputSize="sm" placeholder={t('cocktail:searchPersonPlaceholder')} value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className={'flex flex-col divide-y'}>
        {cocktailRatings.filter(
          (rating) => (rating.name ?? '').toLowerCase().includes(search.toLowerCase()) || (rating.comment ?? '').toLowerCase().includes(search.toLowerCase()),
        )?.length === 0 && <div className={'text-center text-gray-500 italic'}>{t('cocktail:noRatings')}</div>}
        {cocktailRatings
          .filter(
            (rating) => (rating.name ?? '').toLowerCase().includes(search.toLowerCase()) || (rating.comment ?? '').toLowerCase().includes(search.toLowerCase()),
          )
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .map((rating) => (
            <div key={rating.id} className={'flex w-full flex-col p-1'}>
              {rating.name && (
                <div className={'flex flex-row justify-between gap-2'}>
                  <div className={'font-bold'}>{rating.name}</div>
                  <div className={'flex flex-row items-center gap-2 font-thin italic'}>
                    <div className={'font-thin italic'}>{formatDate(new Date(rating.createdAt))}</div>
                    {canDeleteRatings && (
                      <Button
                        type={'button'}
                        variant="outline"
                        size="xs"
                        shape="square"
                        className="border-error text-error hover:bg-error/10"
                        onClick={() =>
                          modalContext.openModal(
                            <DeleteConfirmationModal
                              spelling={'DELETE'}
                              entityName={t('cocktail:ratingDeleteEntity', {
                                rating: rating.rating,
                                byName: rating.name ? t('cocktail:ratingByName', { name: rating.name }) : '',
                                date: formatDateTime(new Date(rating.createdAt)),
                              })}
                              onApprove={async () => handleDelete(rating.id)}
                            />,
                          )
                        }
                      >
                        <FaTrashAlt />
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div className={'flex flex-row items-center justify-between gap-2'}>
                <StarsComponent rating={rating.rating} />
                {!rating.name && (
                  <div className={'flex flex-row items-center gap-2 font-thin italic'}>
                    {formatDate(new Date(rating.createdAt))}
                    {canDeleteRatings && (
                      <Button
                        type={'button'}
                        variant="outline"
                        size="xs"
                        shape="square"
                        className="border-error text-error hover:bg-error/10"
                        onClick={() =>
                          modalContext.openModal(
                            <DeleteConfirmationModal
                              spelling={'DELETE'}
                              entityName={t('cocktail:ratingDeleteEntity', {
                                rating: rating.rating,
                                byName: rating.name ? t('cocktail:ratingByName', { name: rating.name }) : '',
                                date: formatDateTime(new Date(rating.createdAt)),
                              })}
                              onApprove={async () => handleDelete(rating.id)}
                            />,
                          )
                        }
                      >
                        <FaTrashAlt />
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {rating.comment && <div className={'text-justify italic'}>&quot;{rating.comment}&quot;</div>}
            </div>
          ))}
      </div>
    </div>
  );
}
