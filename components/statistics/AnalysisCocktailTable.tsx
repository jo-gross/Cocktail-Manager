import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '@lib/StringUtils';
import { FaInfoCircle } from 'react-icons/fa';
import { ModalContext } from '@lib/context/ModalContextProvider';
import CocktailOrderTimesModal from '@components/modals/CocktailOrderTimesModal';
import { toIntlLocale } from '@lib/i18n/format';
import { Button, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '@components/ui';
import { formatPercent } from '@lib/NumberUtils';

interface AnalysisCocktailDetail {
  total: number;
  previousTotal?: number;
  rank: number;
  avgPerActiveHour: number;
  revenue?: number;
  previousRevenue?: number;
  delta?: number;
}

interface AnalysisCocktail {
  id: string;
  name: string;
}

interface AnalysisCocktailTableProps {
  cocktails: AnalysisCocktail[];
  details: Map<string, AnalysisCocktailDetail>;
  totalRevenue: number;
  previousTotalRevenue?: number;
  workspaceId?: string;
  startDate?: Date;
  endDate?: Date;
}

export function AnalysisCocktailTable({
  cocktails,
  details,
  totalRevenue,
  previousTotalRevenue = 0,
  workspaceId,
  startDate,
  endDate,
}: AnalysisCocktailTableProps) {
  const { t, i18n } = useTranslation('statistics');
  const intlLocale = toIntlLocale(i18n.language);
  const [sortBy, setSortBy] = useState<'name' | 'total' | 'rank' | 'revenue' | 'revenuePercentage' | 'delta'>('total');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const modalContext = useContext(ModalContext);

  const handleSort = (newSortBy: typeof sortBy) => {
    if (sortBy === newSortBy) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(newSortBy);
      setSortDirection('desc');
    }
  };

  const sortedCocktails = [...cocktails].sort((a, b) => {
    const detailA = details.get(a.id);
    const detailB = details.get(b.id);
    if (!detailA || !detailB) return 0;

    let comparison = 0;
    switch (sortBy) {
      case 'name':
        comparison = a.name.localeCompare(b.name);
        break;
      case 'total':
        comparison = detailA.total - detailB.total;
        break;
      case 'rank':
        comparison = (detailA.rank || 0) - (detailB.rank || 0);
        break;
      case 'revenue':
        comparison = (detailA.revenue || 0) - (detailB.revenue || 0);
        break;
      case 'revenuePercentage':
        const percentageA = totalRevenue > 0 ? ((detailA.revenue || 0) / totalRevenue) * 100 : 0;
        const percentageB = totalRevenue > 0 ? ((detailB.revenue || 0) / totalRevenue) * 100 : 0;
        comparison = percentageA - percentageB;
        break;
      case 'delta':
        comparison = (detailA.delta || 0) - (detailB.delta || 0);
        break;
    }
    return sortDirection === 'asc' ? comparison : -comparison;
  });

  const getSortIcon = (column: typeof sortBy) => {
    if (sortBy !== column) return '';
    return sortDirection === 'asc' ? '↑' : '↓';
  };

  return (
    <div className="overflow-x-auto">
      <Table compact>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('color')}</TableHeaderCell>
            <TableHeaderCell>
              <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('name')}>
                {t('cocktail')} {getSortIcon('name')}
              </Button>
            </TableHeaderCell>
            <TableHeaderCell>
              <div className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('total')}>
                  {t('orders')} {getSortIcon('total')}
                </Button>
              </div>
            </TableHeaderCell>
            <TableHeaderCell>
              <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('rank')}>
                {t('rank')} {getSortIcon('rank')}
              </Button>
            </TableHeaderCell>
            <TableHeaderCell>
              <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('revenue')}>
                {t('revenue')} {getSortIcon('revenue')}
              </Button>
            </TableHeaderCell>
            <TableHeaderCell>
              <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('revenuePercentage')}>
                {t('share')} {getSortIcon('revenuePercentage')}
              </Button>
            </TableHeaderCell>
            <TableHeaderCell>
              <Button type="button" variant="ghost" size="xs" onClick={() => handleSort('delta')}>
                {t('delta')} {getSortIcon('delta')}
              </Button>
            </TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedCocktails.map((cocktail) => {
            const detail = details.get(cocktail.id);
            if (!detail) return null;

            const revenue = detail.revenue || 0;
            const previousRevenue = detail.previousRevenue || 0;
            const revenueDifference = revenue - previousRevenue;
            const revenuePercentage = totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0;
            const previousRevenuePercentage = previousTotalRevenue > 0 ? (previousRevenue / previousTotalRevenue) * 100 : 0;
            const revenuePercentageDifference = revenuePercentage - previousRevenuePercentage;

            const total = detail.total || 0;
            const previousTotal = detail.previousTotal || 0;
            const totalDifference = total - previousTotal;

            return (
              <TableRow key={cocktail.id}>
                <TableCell>
                  <div className="h-4 w-4 rounded" style={{ backgroundColor: cocktail.name.string2color() }} title={cocktail.name} />
                </TableCell>
                <TableCell className="font-semibold">{cocktail.name}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span>
                      {total || '-'}
                      {previousTotal !== undefined && previousTotal !== null && (
                        <span className="ml-1 text-xs text-base-content/70">
                          ({totalDifference > 0 ? '+' : ''}
                          {totalDifference.toLocaleString(intlLocale)})
                        </span>
                      )}
                    </span>
                    {workspaceId && total > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        shape="circle"
                        size="xs"
                        onClick={() => {
                          modalContext.openModal(
                            <CocktailOrderTimesModal
                              workspaceId={workspaceId}
                              cocktailId={cocktail.id}
                              cocktailName={cocktail.name}
                              startDate={startDate}
                              endDate={endDate}
                            />,
                            true,
                          );
                        }}
                        title={t('showOrderTimes')}
                      >
                        <FaInfoCircle />
                      </Button>
                    )}
                  </div>
                </TableCell>
                <TableCell>{detail.rank ? `#${detail.rank}` : '-'}</TableCell>
                <TableCell>
                  {revenue > 0 ? revenue.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : '-'}
                  {previousRevenue !== undefined && previousRevenue !== null && previousRevenue !== 0 && (
                    <span className="ml-1 text-xs text-base-content/70">
                      ({revenueDifference > 0 ? '+' : ''}
                      {revenueDifference.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' })})
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {revenuePercentage > 0 ? formatPercent(revenuePercentage) + '%' : '-'}
                  {previousTotalRevenue > 0 && previousRevenue !== undefined && previousRevenue !== null && (
                    <span className="ml-1 text-xs text-base-content/70">
                      {t('ppDiff', {
                        sign: revenuePercentageDifference > 0 ? '+' : '',
                        value: formatPercent(revenuePercentageDifference),
                      })}
                    </span>
                  )}
                </TableCell>
                <TableCell>{detail.delta !== undefined ? (detail.delta > 0 ? '+' : '') + formatPercent(detail.delta) + '%' : '-'}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
