import type { CocktailDto } from '@lib/schemas/cocktails';
import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'next/router';
import { UserContext } from '@lib/context/UserContextProvider';
import Image, { ImageProps } from 'next/image';
import { ModalContext } from '@lib/context/ModalContextProvider';
import ImageModal from '../modals/ImageModal';
import StarsComponent from '../StarsComponent';
import type { RatingDto } from '@lib/schemas/ratings';
import { Badge, Skeleton } from '@components/ui';
import { isCocktailUnavailable } from '@lib/cocktails/availability';
import { numberLocale } from '../../lib/NumberUtils';
import { GLASS_IMAGE_TILE_CLASS } from '@components/DefaultGlassIcon';

interface CompactCocktailRecipeInstructionProps {
  cocktailRecipe: CocktailDto;
  showPrice?: boolean;
  specialPrice?: number;
  showImage?: boolean;
  image?: string;
  /** Replaces the image column (always shown), e.g. with an editable image in the recipe form. */
  imageSlot?: React.ReactNode;

  showRating?: { ratings: RatingDto[]; loading: boolean; error: boolean };
}

interface ImageWithSkeletonProps extends Omit<ImageProps, 'onLoad' | 'onError'> {
  skeletonClassName?: string;
}

function ImageWithSkeleton({ skeletonClassName, className, onClick, ...imageProps }: ImageWithSkeletonProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return null;
  }

  return (
    <div className={`relative ${onClick ? 'cursor-pointer' : ''}`} onClick={onClick}>
      {!loaded ? <Skeleton className={skeletonClassName ?? 'h-full w-full rounded-xl'} aria-hidden /> : null}
      <Image
        {...imageProps}
        className={`${className ?? ''} ${loaded ? 'opacity-100' : 'absolute inset-0 opacity-0'}`}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export function CompactCocktailRecipeInstruction(props: CompactCocktailRecipeInstructionProps) {
  const { t } = useTranslation(['cocktail', 'common']);
  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const router = useRouter();
  const workspaceId = router.query.workspaceId as string;

  return (
    // Price and glass columns take their content's width, so the price stays on one line next to the glass.
    <div className={'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] gap-1'}>
      <div className={`${props.showPrice ? 'col-span-2' : 'col-span-3'} min-w-0 text-xl font-bold break-words hyphens-auto`}>
        {props.cocktailRecipe.name == '' ? '<Name>' : props.cocktailRecipe.name}
        {isCocktailUnavailable(props.cocktailRecipe.unavailableUntil) ? (
          <Badge variant="error" size="sm" className="ml-2 align-middle" title={t('cocktail:unavailableTodayTip')}>
            {t('cocktail:unavailableToday')}
          </Badge>
        ) : null}
      </div>
      {props.showPrice == true ? (
        <div className={'col-span-1 text-right text-xl font-bold whitespace-nowrap'}>
          {(props.specialPrice ?? props.cocktailRecipe.price) != undefined
            ? `${(props.specialPrice ?? props.cocktailRecipe.price)!.formatPriceEfficent()}\u00a0€`
            : ''}
        </div>
      ) : (
        <></>
      )}
      {props.cocktailRecipe.glass && props.cocktailRecipe.glass.hasImage && (
        <div className={`${props.showRating ? 'row-span-3' : 'row-span-2'} flex h-full items-center justify-center`}>
          <ImageWithSkeleton
            className={`h-16 w-fit rounded-lg object-contain p-1 ${GLASS_IMAGE_TILE_CLASS}`}
            skeletonClassName="h-16 w-12 rounded-lg"
            src={`/api/v1/workspaces/${workspaceId}/glasses/${props.cocktailRecipe.glass?.id}/image`}
            alt={props.cocktailRecipe.glass?.name ?? t('cocktail:cocktailGlassAlt')}
            onClick={() => modalContext.openModal(<ImageModal image={`/api/v1/workspaces/${workspaceId}/glasses/${props.cocktailRecipe.glass?.id}/image`} />)}
            width={200}
            height={200}
            unoptimized={true}
          />
        </div>
      )}
      {props.showRating && (
        <div className={'col-span-3 flex flex-row items-center gap-2'}>
          {props.showRating.error ? (
            <>
              <div>{t('cocktail:error.loadRatings')}</div>
            </>
          ) : (
            <>
              {props.showRating.loading ? (
                <>
                  <Skeleton className="h-4 w-8" />
                  <div className="flex flex-row items-center gap-0.5">
                    {Array.from({ length: 5 }).map((_, index) => (
                      <Skeleton key={`rating-star-skeleton-${index}`} circle className="h-4 w-4" />
                    ))}
                  </div>
                  <Skeleton className="h-4 w-6" />
                </>
              ) : (
                <>
                  {(props.showRating.ratings.length > 0
                    ? props.showRating.ratings.reduce((acc, rating) => acc + rating.rating, 0) / props.showRating.ratings.length
                    : 0
                  ).toLocaleString(numberLocale(), {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                  <StarsComponent
                    rating={
                      props.showRating.ratings.length > 0
                        ? props.showRating.ratings.reduce((acc, rating) => acc + rating.rating, 0) / props.showRating.ratings.length
                        : 0
                    }
                  />
                  ({props.showRating.ratings.length})
                </>
              )}
            </>
          )}
        </div>
      )}
      <div className={'col-span-3 flex flex-row justify-between space-x-2 font-thin'}>
        <div>{t('cocktail:glassLabel', { name: props.cocktailRecipe.glass?.name ?? '-' })}</div>
        <div>{t('cocktail:iceLabel', { name: userContext.getTranslation(props.cocktailRecipe.ice?.name ?? '-') })}</div>
      </div>
      <div className={'col-span-4 border-b border-base-100'}></div>
      <div className={`col-span-4 grid grid-cols-5 gap-1`}>
        <div className={`${props.imageSlot != undefined || (props.showImage == true && props.cocktailRecipe.hasImage) ? 'col-span-3' : 'col-span-5'}`}>
          {props.cocktailRecipe.steps
            ?.sort((a, b) => a.stepNumber - b.stepNumber)
            ?.map((step, _index) => (
              <div key={`step-${step.id}`} className={'pb-2 break-words'}>
                <span className={`font-bold ${step.optional && 'italic'}`}>
                  {userContext.getTranslation(step.action?.name ?? '')}
                  {step.optional ? ` ${t('cocktail:optional')}` : ''}
                </span>
                {step.ingredients
                  ?.sort((a, b) => a.ingredientNumber - b.ingredientNumber)
                  .map((stepIngredient, indexIngredient) => (
                    <div
                      key={`cocktail-${props.cocktailRecipe.id}-step-${step.id}-ingredient-${stepIngredient.id}-index-${indexIngredient}`}
                      className={`flex flex-row gap-2 pl-2 ${stepIngredient.optional && 'italic'}`}
                    >
                      <div className={'flex flex-row gap-1'}>
                        <div>
                          {stepIngredient.amount?.toLocaleString(numberLocale(), {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          }) ?? ''}
                        </div>
                        <div>{userContext.getTranslation(stepIngredient?.unit?.name ?? '')}</div>
                      </div>
                      <div>
                        {stepIngredient.ingredient?.shortName ?? stepIngredient.ingredient?.name ?? ''}
                        {stepIngredient.optional ? ` ${t('cocktail:optional')}` : ''}
                      </div>
                    </div>
                  ))}
              </div>
            ))}

          {props.cocktailRecipe.garnishes.length == 0 ? <></> : <div className={`mb-1 border-b border-base-100`}></div>}
          <div>
            {props.cocktailRecipe.garnishes.length == 0 ? <></> : <div className={'font-bold'}>{t('cocktail:garnish')}</div>}
            <div>
              {props.cocktailRecipe.garnishes
                ?.sort((a, b) => a.garnishNumber - b.garnishNumber)
                .map((garnish) => (
                  <div
                    key={`cocktail-${props.cocktailRecipe.id}-garnish-${garnish.garnishNumber}-garnishId-${garnish.garnishId}`}
                    className={`pl-2 ${garnish.optional ? 'italic' : ''}`}
                  >
                    {garnish.isAlternative && <span className="font-bold">{t('cocktail:orPrefix')}</span>}
                    {garnish?.garnish?.name}
                    {garnish.optional ? ` ${t('cocktail:optional')}` : ''}
                  </div>
                )) ?? t('cocktail:noGarnishes')}
            </div>
          </div>
        </div>
        {props.imageSlot != undefined ? (
          <div className={'col-span-2 w-full self-start'}>{props.imageSlot}</div>
        ) : props.showImage && props.cocktailRecipe.hasImage ? (
          <div className={'relative col-span-2 h-full w-full items-start self-start justify-self-center'}>
            <ImageWithSkeleton
              onClick={() =>
                modalContext.openModal(<ImageModal image={props.image ?? props.cocktailRecipe.imageUrl ?? ''} credit={props.cocktailRecipe.imageCredit} />)
              }
              src={props.image ?? props.cocktailRecipe.imageUrl ?? ''}
              className="h-full w-full flex-grow rounded-xl object-cover"
              skeletonClassName="aspect-9/16 h-full w-full rounded-xl"
              alt=""
              width={300}
              height={534}
              unoptimized={true}
            />
          </div>
        ) : (
          <></>
        )}
      </div>
    </div>
  );
}
