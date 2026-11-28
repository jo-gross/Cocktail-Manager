import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { useRouter } from 'next/router';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeRange, TimeRangePicker } from '@components/statistics/TimeRangePicker';
import { getEndOfDay, getLogicalDate, getOrderedHourLabels, getStartOfWeek, reorderHourDistribution } from '@lib/dateHelpers';
import { DAY_NAMES_SHORT_MONDAY_FIRST, DAY_ORDER_MONDAY_FIRST, reorderDaysMondayFirst } from '@lib/dayConstants';
import { StatCard } from '@components/statistics/StatCard';
import { TimeSeriesChart } from '@components/statistics/TimeSeriesChart';
import { DistributionChart } from '@components/statistics/DistributionChart';
import { StackedDistributionChart } from '@components/statistics/StackedDistributionChart';
import { AnalysisCocktailTable } from '@components/statistics/AnalysisCocktailTable';
import { ListDetailLayout } from '@components/statistics/ListDetailLayout';
import { CocktailList } from '@components/statistics/CocktailList';
import { TagList } from '@components/statistics/TagList';
import { IngredientList } from '@components/statistics/IngredientList';
import { SavedSetSelector } from '@components/statistics/SavedSetSelector';
import { alertService } from '@lib/alertService';
import { Loading } from '@components/Loading';
import { SavedSetType } from '@generated/prisma/client';
import { FaSyncAlt } from 'react-icons/fa';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { UserContext } from '@lib/context/UserContextProvider';
import InputModal from '@components/modals/InputModal';
import { AnalysisCocktailSelector } from '@components/statistics/AnalysisCocktailSelector';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CocktailStatisticItemDto } from '@lib/schemas/statistics';
import type { CocktailSummaryDto } from '@lib/schemas/cocktails';
import { formatDateShort, formatDateNoYear } from '@lib/DateUtils';
import '@lib/StringUtils';
import { AmountWithUnit, calculateAggregatedIngredientAmount, IngredientVolumeInfo } from '@lib/CocktailRecipeCalculation';
import { toIntlLocale } from '@lib/i18n/format';
import { alertApiV1Error, apiV1FetchSafe } from '@lib/network/apiV1';
import { fetchAdvancedStatistics, listCocktailStatistics, mutateAdvancedStatisticsSet } from '@lib/network/statistics';
import { fetchWorkspaceSettingsSafe } from '@lib/network/workspaces';
import { formatNumber, formatPercent } from '@lib/NumberUtils';
import {
  Badge,
  Button,
  ButtonGroup,
  Card,
  CardBody,
  CardTitle,
  Divider,
  FormControl,
  Label,
  LabelText,
  Select,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Tabs,
  Toggle,
  Skeleton,
  Tooltip as UiTooltip,
} from '@components/ui';
import { useHydrated } from '@components/ui/useHydrated';

type Tab = 'overview' | 'cocktails' | 'comparisons' | 'analysis';

interface CocktailDetailData {
  cocktail: { name: string; tags?: string[] };
  total: number;
  delta: number;
  previousTotal: number;
  avgPerActiveHour: number;
  rank: number;
  revenue?: number;
  previousRevenue?: number;
  timeSeries: Array<{ date: string; count: number }>;
  hourDistribution: Array<{ hour: number; count: number }>;
  dayDistribution: Array<{ day: number; count: number }>;
  ingredients?: string[];
}

interface CocktailDetailSetData {
  set: { name: string };
  kpis: { total: number; cocktailCount: number; percentage: number };
  cocktails: Array<{ name: string; count: number }>;
}

interface SetDetailData {
  set: { name: string; type: string };
  kpis: {
    total: number;
    totalStats?: number;
    cocktailCount?: number;
    totalCocktailsInWorkspace?: number;
    cocktailPercentageAll?: number;
    revenue?: number;
    totalRevenue?: number;
  };
  cocktails: Array<{ name: string; count: number }>;
}

interface AnalysisCocktailDetail {
  total: number;
  delta: number;
  previousTotal: number;
  avgPerActiveHour: number;
  rank: number;
  revenue?: number;
  previousRevenue?: number;
  timeSeries: Array<{ date: string; count: number }>;
  hourDistribution: Array<{ hour: number; count: number }>;
  dayDistribution: Array<{ day: number; count: number }>;
}

interface OverviewData {
  kpis: {
    today: {
      total: number;
      delta: number;
      previousTotal: number;
      previousPeriodLabel: string;
      avgPerHour: number;
      peakHour: number;
      peakDay: number;
      topCocktail: { name: string; count: number } | null;
      revenue: number;
    };
    week: {
      total: number;
      delta: number;
      previousTotal: number;
      previousPeriodLabel: string;
      topCocktail: { name: string; count: number } | null;
      revenue: number;
    };
    month: {
      total: number;
      delta: number;
      previousTotal: number;
      previousPeriodLabel: string;
      topCocktail: { name: string; count: number } | null;
      revenue: number;
    };
    period: {
      total: number;
      topCocktail: { name: string; count: number } | null;
      revenue: number;
    };
    avgPerHour: {
      value: number;
      delta: number;
      previousValue: number;
      previousPeriodLabel: string;
    };
    allTime: {
      total: number;
      avgPerDay: number;
      daysActive: number;
      topCocktail: { name: string; count: number } | null;
      revenue: number;
    };
  };
  charts?: {
    today: {
      timeSeries: Array<{ date: string; count: number }>;
      topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
      hourDistribution: Array<{ hour: number; count: number }>;
    };
    week: {
      timeSeries: Array<{ date: string; count: number }>;
      topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
      hourDistribution: Array<{ hour: number; count: number }>;
    };
    month: {
      timeSeries: Array<{ date: string; count: number }>;
      topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
      hourDistribution: Array<{ hour: number; count: number }>;
    };
    period: {
      timeSeries: Array<{ date: string; count: number }>;
      topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
      hourDistribution: Array<{ hour: number; count: number }>;
    };
    allTime: {
      timeSeries: Array<{ date: string; count: number }>;
      topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
      hourDistribution: Array<{ hour: number; count: number }>;
    };
  };
  // Legacy fields for backward compatibility
  timeSeries: Array<{ date: string; count: number }>;
  topCocktails: Array<{ cocktailId: string; name: string; count: number }>;
  hourDistribution: Array<{ hour: number; count: number }>;
}

const StatisticsAdvancedPage = () => {
  const router = useRouter();
  const { workspaceId } = router.query;
  const modalContext = useContext(ModalContext);
  const userContext = useContext(UserContext);
  const { t, i18n } = useTranslation(['manage', 'common', 'nav', 'cocktail', 'statistics', 'errors']);
  const intlLocale = toIntlLocale(i18n.language);
  // The subtitle shows the range of the moment of rendering; the prerendered page holds the build day.
  const hydrated = useHydrated();

  // Initialize timeRange with defaults
  // Note: dayStartTime will be loaded asynchronously, so initial calculation may not include it
  // It will be updated once dayStartTime is loaded
  const getInitialTimeRange = useCallback((dayStartTimeParam?: string): TimeRange => {
    // Default to this week
    const now = new Date();
    const weekStart = getStartOfWeek(now, dayStartTimeParam);
    const todayEnd = getEndOfDay(now, dayStartTimeParam);
    return {
      startDate: weekStart,
      endDate: todayEnd,
      preset: 'thisWeek',
    };
  }, []);

  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [timeRange, setTimeRange] = useState<TimeRange>(getInitialTimeRange());
  const rangeStartMs = timeRange.startDate.getTime();
  const rangeEndMs = timeRange.endDate.getTime();
  const [comparisonsDataLoaded, setComparisonsDataLoaded] = useState(false);
  const [overviewPeriodTab, setOverviewPeriodTab] = useState<'today' | 'week' | 'month' | 'period' | 'allTime'>('today');
  const [dayStartTime, setDayStartTime] = useState<string | undefined>(undefined);

  // Load workspace settings for day start time
  useEffect(() => {
    fetchWorkspaceSettingsSafe(workspaceId, (settings) => {
      if (settings.statisticDayStartTime) {
        setDayStartTime(settings.statisticDayStartTime);
      }
    });
  }, [workspaceId]);

  // Update timeRange when dayStartTime is loaded
  useEffect(() => {
    if (dayStartTime !== undefined) {
      const newRange = getInitialTimeRange(dayStartTime);
      setTimeRange(newRange);
    }
  }, [dayStartTime, getInitialTimeRange]);

  const [overviewData, setOverviewData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(false);

  // Tab 2: Cocktails
  const [cocktailsData, setCocktailsData] = useState<
    Array<{
      cocktailId: string;
      name: string;
      tags?: string[];
      count: number;
      percentage: number;
      delta: number;
      rank: number;
      ingredients?: Array<{
        ingredientId: string;
        ingredientName: string;
        ingredientPrice: number;
        amount: number;
        unitId: string;
        unitName: string;
        availableUnits: Array<{
          unitId: string;
          unitName: string;
          volume: number;
        }>;
      }>;
    }>
  >([]);
  const [selectedCocktailId, setSelectedCocktailId] = useState<string | undefined>();
  const [cocktailDetailData, setCocktailDetailData] = useState<CocktailDetailData | null>(null);
  const [hiddenCocktailIds, setHiddenCocktailIds] = useState<Set<string>>(new Set());
  const [cocktailsLoading, setCocktailsLoading] = useState(false);
  const [cocktailDetailLoading, setCocktailDetailLoading] = useState(false);
  const [selectedCocktailDetailSetId, setSelectedCocktailDetailSetId] = useState<string | undefined>();
  const [cocktailDetailSetData, _setCocktailDetailSetData] = useState<CocktailDetailSetData | null>(null);
  const [cocktailDetailSetLoading, _setCocktailDetailSetLoading] = useState(false);

  // Tab 2: Grouped statistics
  const [cocktailStatisticItems, setCocktailStatisticItems] = useState<CocktailStatisticItemDto[]>([]);
  const [cocktailPriceById, setCocktailPriceById] = useState<Map<string, number>>(new Map());
  const [groupBy, setGroupBy] = useState<'hour' | 'day'>('hour');
  const [showAllDays, setShowAllDays] = useState(false);

  // Tab 3: Comparisons
  const [comparisonMode, setComparisonMode] = useState<'tags' | 'ingredients'>('tags');
  const [tagsData, setTagsData] = useState<Array<{ tag: string; count: number; cocktailCount: number; percentage: number }>>([]);
  const [ingredientsData, setIngredientsData] = useState<Array<{ ingredient: string; count: number; cocktailCount: number; percentage: number }>>([]);
  // aggregatedIngredientsData is now calculated via useMemo from cocktailsData
  const [selectedOutputUnits, setSelectedOutputUnits] = useState<Record<string, string>>({});
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [selectedIngredients, setSelectedIngredients] = useState<Set<string>>(new Set());
  const [comparisonLogic, setComparisonLogic] = useState<'AND' | 'OR'>('AND');
  const [selectedSetId, setSelectedSetId] = useState<string | undefined>();
  const [originalComparisonSetItems, setOriginalComparisonSetItems] = useState<Set<string>>(new Set()); // Original items from selected set
  const [originalComparisonSetLogic, setOriginalComparisonSetLogic] = useState<'AND' | 'OR'>('AND'); // Original logic from selected set
  const [setDetailData, setSetDetailData] = useState<SetDetailData | null>(null);
  const [comparisonsLoading, setComparisonsLoading] = useState(false);
  const [setDetailLoading, setSetDetailLoading] = useState(false);
  const [savedSetsRefreshKey, setSavedSetsRefreshKey] = useState(0);

  // Tab 4: Analysis
  const [selectedAnalysisCocktailIds, setSelectedAnalysisCocktailIds] = useState<Set<string>>(new Set()); // Current selection (from checkboxes or set)
  const [originalAnalysisSetItems, setOriginalAnalysisSetItems] = useState<Set<string>>(new Set()); // Original items from selected set
  const [analysisCocktailDetails, setAnalysisCocktailDetails] = useState<Map<string, AnalysisCocktailDetail>>(new Map());
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [allCocktails, setAllCocktails] = useState<Array<{ id: string; name: string; count: number }>>([]);
  const [allCocktailsLoading, setAllCocktailsLoading] = useState(false);
  const [selectedAnalysisSetId, setSelectedAnalysisSetId] = useState<string | undefined>(undefined);
  const [analysisSetsRefreshKey, setAnalysisSetsRefreshKey] = useState(0);

  const loadOverviewData = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setLoading(true);
      const startDate = timeRange.startDate.toISOString();
      const endDate = timeRange.endDate.toISOString();
      const data = await fetchAdvancedStatistics<OverviewData>(workspaceId, `overview?startDate=${startDate}&endDate=${endDate}`);
      setOverviewData(data);
    } catch (error) {
      alertApiV1Error(error, t('errors:loadOverview'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, rangeStartMs, rangeEndMs, t]);

  const loadCocktailsData = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setCocktailsLoading(true);
      const startDate = timeRange.startDate.toISOString();
      const endDate = timeRange.endDate.toISOString();
      const data = await fetchAdvancedStatistics<typeof cocktailsData>(workspaceId, `cocktails?startDate=${startDate}&endDate=${endDate}`);
      setCocktailsData(data);
    } catch (error) {
      alertApiV1Error(error, t('errors:loadCocktailData'));
    } finally {
      setCocktailsLoading(false);
    }
  }, [workspaceId, rangeStartMs, rangeEndMs, t]);

  const loadCocktailStatisticItems = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setCocktailsLoading(true);
      const startDate = timeRange.startDate.toISOString();
      const endDate = timeRange.endDate.toISOString();
      const [stats, cocktails] = await Promise.all([
        listCocktailStatistics(workspaceId, startDate, endDate),
        apiV1FetchSafe<CocktailSummaryDto[]>(`/api/v1/workspaces/${workspaceId}/cocktails`),
      ]);

      setCocktailStatisticItems(stats);

      if (cocktails) {
        const prices = new Map<string, number>();
        for (const cocktail of cocktails) {
          if (typeof cocktail.price === 'number') {
            prices.set(cocktail.id, cocktail.price);
          }
        }
        setCocktailPriceById(prices);
      }
    } catch (error) {
      alertApiV1Error(error, t('errors:loadStatisticItems'));
    } finally {
      setCocktailsLoading(false);
    }
  }, [workspaceId, rangeStartMs, rangeEndMs, t]);

  // Helper function to calculate aggregated amount with unit conversion
  // Uses the shared helper from CocktailRecipeCalculation
  const calculateAggregatedAmount = useCallback(
    (
      ingredient: {
        ingredientId: string;
        units: Array<{ unitId: string; unitName: string; amount: number }>;
        availableUnits: Array<{ unitId: string; unitName: string; volume: number }>;
      },
      targetUnitId: string | undefined,
    ): { amount: number; unitName: string } => {
      // Convert to the format expected by the helper function
      const amounts: AmountWithUnit[] = ingredient.units.map((u) => ({
        amount: u.amount,
        unitId: u.unitId,
        unitName: u.unitName,
      }));

      const availableUnits: IngredientVolumeInfo[] = ingredient.availableUnits.map((u) => ({
        unitId: u.unitId,
        unitName: u.unitName,
        volume: u.volume,
      }));

      const result = calculateAggregatedIngredientAmount(amounts, availableUnits, targetUnitId);
      return {
        amount: result.amount,
        unitName: result.unitName,
      };
    },
    [],
  );

  // Helper function to calculate ingredient cost
  // Cost = ingredientPrice * totalInBaseUnit (where baseUnit = 1 purchase unit of ingredient)
  const calculateIngredientCost = useCallback(
    (ingredient: {
      ingredientPrice: number;
      units: Array<{ unitId: string; unitName: string; amount: number }>;
      availableUnits: Array<{ unitId: string; unitName: string; volume: number }>;
    }): number => {
      // Calculate total in base unit by converting all unit amounts
      let totalInBaseUnit = 0;
      ingredient.units.forEach((unitData) => {
        const sourceVolume = ingredient.availableUnits.find((u) => u.unitId === unitData.unitId);
        if (sourceVolume && sourceVolume.volume > 0) {
          // Convert to base unit: amount / volume
          totalInBaseUnit += unitData.amount / sourceVolume.volume;
        }
      });
      // Cost = price per base unit * total base units
      return ingredient.ingredientPrice * totalInBaseUnit;
    },
    [],
  );

  // Process data for grouped chart
  interface ProcessedData {
    labels: string[];
    datasets: {
      label: string;
      data: number[];
      backgroundColor: string;
    }[];
  }

  const processDataGroupByHourly = useCallback((data: CocktailStatisticItemDto[], hiddenIds: Set<string>): ProcessedData => {
    const hourlyCocktails: Record<string, Record<string, number>> = {};

    data
      .filter((item) => !hiddenIds.has(item.cocktail.id))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .forEach((entry) => {
        const date = new Date(entry.date);
        const hour = date.getHours();
        const dateString = formatDateShort(date);
        const formattedHour = `${dateString} ${hour}:00 - ${hour + 1}:00`;
        const cocktailName = entry.cocktail.name;

        if (!hourlyCocktails[formattedHour]) {
          hourlyCocktails[formattedHour] = {};
        }
        if (!hourlyCocktails[formattedHour][cocktailName]) {
          hourlyCocktails[formattedHour][cocktailName] = 0;
        }

        hourlyCocktails[formattedHour][cocktailName]++;
      });

    const labels = Object.keys(hourlyCocktails);
    const cocktailNames = new Set<string>();

    Object.values(hourlyCocktails).forEach((cocktails) => {
      Object.keys(cocktails).forEach((name) => cocktailNames.add(name));
    });

    const datasets = Array.from(cocktailNames).map((cocktailName) => ({
      label: cocktailName,
      data: labels.map((hour) => hourlyCocktails[hour][cocktailName] || 0),
      backgroundColor: cocktailName.string2color(),
    }));

    return { labels, datasets };
  }, []);

  const processDataGroupByDaily = useCallback(
    (
      data: CocktailStatisticItemDto[],
      showEmptyDays: boolean,
      hiddenIds: Set<string>,
      startDate: Date,
      endDate: Date,
      dayStartTime?: string,
    ): ProcessedData => {
      const dailyCocktails: Record<string, Record<string, number>> = {};

      data
        .filter((item) => !hiddenIds.has(item.cocktail.id))
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .forEach((entry) => {
          const date = new Date(entry.date);
          const adjustedDate = getLogicalDate(date, dayStartTime);

          const nextDate = new Date(adjustedDate);
          nextDate.setDate(adjustedDate.getDate() + 1);

          const sameYear = adjustedDate.getFullYear() === nextDate.getFullYear();
          const dateString = sameYear
            ? `${formatDateNoYear(adjustedDate)}/${formatDateShort(nextDate)}`
            : `${formatDateShort(adjustedDate)}/${formatDateShort(nextDate)}`;
          const cocktailName = entry.cocktail.name;

          if (!dailyCocktails[dateString]) {
            dailyCocktails[dateString] = {};
          }
          if (!dailyCocktails[dateString][cocktailName]) {
            dailyCocktails[dateString][cocktailName] = 0;
          }

          dailyCocktails[dateString][cocktailName]++;
        });

      let labels = Object.keys(dailyCocktails);
      const cocktailNames = new Set<string>();

      if (showEmptyDays) {
        labels = [];
        const loopStartDate = new Date(startDate);
        const loopEndDate = new Date(endDate);
        const allDates: string[] = [];

        while (loopStartDate <= loopEndDate) {
          const nextDate = new Date(loopStartDate);
          nextDate.setDate(loopStartDate.getDate() + 1);
          const sameYear = loopStartDate.getFullYear() === nextDate.getFullYear();
          const dateString = sameYear
            ? `${formatDateNoYear(loopStartDate)}/${formatDateShort(nextDate)}`
            : `${formatDateShort(loopStartDate)}/${formatDateShort(nextDate)}`;
          allDates.push(dateString);
          loopStartDate.setDate(loopStartDate.getDate() + 1);
        }

        allDates.forEach((dateString) => {
          labels.push(dateString);
          if (!dailyCocktails[dateString]) {
            dailyCocktails[dateString] = {};
          }
        });
      }

      Object.values(dailyCocktails).forEach((cocktails) => {
        Object.keys(cocktails).forEach((name) => cocktailNames.add(name));
      });

      const datasets = Array.from(cocktailNames).map((cocktailName) => ({
        label: cocktailName,
        data: labels.map((day) => dailyCocktails[day][cocktailName] || 0),
        backgroundColor: cocktailName.string2color(),
      }));

      return { labels, datasets };
    },
    [],
  );

  const loadCocktailDetail = useCallback(
    async (cocktailId: string) => {
      if (!workspaceId || !cocktailId) return;

      try {
        setCocktailDetailLoading(true);
        const startDate = timeRange.startDate.toISOString();
        const endDate = timeRange.endDate.toISOString();
        const data = await fetchAdvancedStatistics<CocktailDetailData>(workspaceId, `cocktails/${cocktailId}?startDate=${startDate}&endDate=${endDate}`);
        setCocktailDetailData(data);
      } catch (error) {
        alertApiV1Error(error, t('errors:loadCocktailDetails'));
      } finally {
        setCocktailDetailLoading(false);
      }
    },
    [workspaceId, rangeStartMs, rangeEndMs, t],
  );

  const loadTagsData = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setComparisonsLoading(true);
      const startDate = timeRange.startDate.toISOString();
      const endDate = timeRange.endDate.toISOString();
      const data = await fetchAdvancedStatistics<typeof tagsData>(workspaceId, `tags?startDate=${startDate}&endDate=${endDate}`);
      setTagsData(data);
    } catch (error) {
      alertApiV1Error(error, t('errors:loadTagData'));
    } finally {
      setComparisonsLoading(false);
    }
  }, [workspaceId, timeRange, t]);

  const loadIngredientsData = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setComparisonsLoading(true);
      const startDate = timeRange.startDate.toISOString();
      const endDate = timeRange.endDate.toISOString();
      const data = await fetchAdvancedStatistics<typeof ingredientsData>(workspaceId, `ingredients?startDate=${startDate}&endDate=${endDate}`);
      setIngredientsData(data);
    } catch (error) {
      alertApiV1Error(error, t('errors:loadIngredientData'));
    } finally {
      setComparisonsLoading(false);
    }
  }, [workspaceId, timeRange, t]);

  // Calculate aggregated ingredients from comparison cocktails (count * ingredient amount)
  // Only includes cocktails that are part of the selected set/comparison
  // Aggregates all amounts per ingredient, grouped by unit, for later conversion
  const aggregatedIngredientsData = useMemo(() => {
    const aggregated: Record<
      string,
      {
        ingredientId: string;
        ingredientName: string;
        ingredientPrice: number; // Price for cost calculation
        // Store raw amounts per unit for conversion
        units: Record<
          string,
          {
            unitId: string;
            unitName: string;
            amount: number;
          }
        >;
        // Available units for conversion (from IngredientVolume)
        availableUnits: Array<{
          unitId: string;
          unitName: string;
          volume: number;
        }>;
      }
    > = {};

    // Get cocktail IDs and counts from setDetailData
    const comparisonCocktails = setDetailData?.cocktails as Array<{ id?: string; cocktailId?: string; name: string; count: number }> | undefined;
    if (!comparisonCocktails || comparisonCocktails.length === 0) {
      return [];
    }

    // Create a map of cocktailId -> count from the comparison data
    const comparisonCountMap = new Map<string, number>();
    comparisonCocktails.forEach((c) => {
      const id = c.id || c.cocktailId;
      if (id) {
        comparisonCountMap.set(id, c.count);
      }
    });

    // Filter cocktailsData to only include cocktails from the comparison
    // Aggregate: for each ingredient, sum (amount * cocktailCount) per unit
    cocktailsData
      .filter((cocktail) => comparisonCountMap.has(cocktail.cocktailId))
      .forEach((cocktail) => {
        if (!cocktail.ingredients) return;

        const comparisonCount = comparisonCountMap.get(cocktail.cocktailId) || 0;

        cocktail.ingredients.forEach((ing) => {
          const ingredientId = ing.ingredientId;
          // Total amount = recipe amount * number of cocktails ordered
          const totalAmount = ing.amount * comparisonCount;

          if (!aggregated[ingredientId]) {
            aggregated[ingredientId] = {
              ingredientId: ing.ingredientId,
              ingredientName: ing.ingredientName,
              ingredientPrice: ing.ingredientPrice || 0,
              units: {},
              availableUnits: [],
            };
          }

          // Aggregate amounts per unit
          if (!aggregated[ingredientId].units[ing.unitId]) {
            aggregated[ingredientId].units[ing.unitId] = {
              unitId: ing.unitId,
              unitName: ing.unitName,
              amount: 0,
            };
          }
          aggregated[ingredientId].units[ing.unitId].amount += totalAmount;

          // Merge availableUnits from IngredientVolume (for unit conversion)
          if (ing.availableUnits) {
            ing.availableUnits.forEach((au) => {
              if (!aggregated[ingredientId].availableUnits.find((u) => u.unitId === au.unitId)) {
                aggregated[ingredientId].availableUnits.push({
                  unitId: au.unitId,
                  unitName: au.unitName,
                  volume: au.volume,
                });
              }
            });
          }
        });
      });

    const result = Object.values(aggregated)
      .map((item) => ({
        ingredientId: item.ingredientId,
        ingredientName: item.ingredientName,
        ingredientPrice: item.ingredientPrice,
        // All aggregated amounts per unit
        units: Object.values(item.units).sort((a, b) => a.unitName.localeCompare(b.unitName)),
        // Available units for conversion (from IngredientVolume)
        availableUnits: item.availableUnits.sort((a, b) => a.unitName.localeCompare(b.unitName)),
      }))
      .sort((a, b) => a.ingredientName.localeCompare(b.ingredientName));

    return result;
  }, [cocktailsData, setDetailData]);

  // Default newly seen ingredients to their first available unit.
  useEffect(() => {
    setSelectedOutputUnits((prev) => {
      const newUnits = { ...prev };
      let changed = false;
      aggregatedIngredientsData.forEach((ingredient) => {
        if (!newUnits[ingredient.ingredientId] && ingredient.availableUnits.length > 0) {
          newUnits[ingredient.ingredientId] = ingredient.availableUnits[0].unitId;
          changed = true;
        }
      });
      return changed ? newUnits : prev;
    });
  }, [aggregatedIngredientsData]);

  const loadComparisonDetail = useCallback(
    async (items: Set<string>, type: 'TAG_SET' | 'INGREDIENT_SET') => {
      if (!workspaceId || items.size === 0) {
        setSetDetailData(null);
        return;
      }

      try {
        setSetDetailLoading(true);
        const startDate = timeRange.startDate.toISOString();
        const endDate = timeRange.endDate.toISOString();
        const itemsArray = Array.from(items);
        const logic = comparisonLogic;

        // Build URL with proper encoding
        const params = new URLSearchParams({
          type,
          items: JSON.stringify(itemsArray),
          logic,
          startDate,
          endDate,
        });

        const data = await fetchAdvancedStatistics<SetDetailData>(workspaceId, `compare?${params.toString()}`);
        setSetDetailData(data);
      } catch (error) {
        alertApiV1Error(error, t('errors:loadComparisonData'));
      } finally {
        setSetDetailLoading(false);
      }
    },
    [workspaceId, timeRange, comparisonLogic, t],
  );

  const handleSaveSet = () => {
    if (!workspaceId) return;

    const items = comparisonMode === 'tags' ? Array.from(selectedTags) : Array.from(selectedIngredients);
    if (items.length === 0) {
      alertService.error(t('errors:selectAtLeastOne'));
      return;
    }

    modalContext.openModal(
      <InputModal
        title={t('manage:statistics.saveSet')}
        description={comparisonMode === 'tags' ? t('manage:statistics.setNamePromptTag') : t('manage:statistics.setNamePromptIngredient')}
        onInputSubmit={async (name) => {
          try {
            await mutateAdvancedStatisticsSet(workspaceId, 'POST', {
              name,
              type: comparisonMode === 'tags' ? 'TAG_SET' : 'INGREDIENT_SET',
              logic: comparisonLogic,
              items,
            });
            alertService.success(t('manage:statistics.setSaved'));
            setSelectedTags(new Set());
            setSelectedIngredients(new Set());
            // Refresh saved sets
            setSavedSetsRefreshKey((prev) => prev + 1);
          } catch (error) {
            alertApiV1Error(error, t('errors:saveSet'));
          }
        }}
      />,
    );
  };

  const handleSaveAnalysisSet = () => {
    if (!workspaceId) return;

    const items = Array.from(selectedAnalysisCocktailIds);
    if (items.length === 0) {
      alertService.error(t('errors:selectAtLeastOneCocktail'));
      return;
    }

    modalContext.openModal(
      <InputModal
        title={t('manage:statistics.saveCocktailSet')}
        description={t('manage:statistics.cocktailSetNamePrompt')}
        onInputSubmit={async (name) => {
          try {
            await mutateAdvancedStatisticsSet(workspaceId, 'POST', {
              name,
              type: 'COCKTAIL_SET',
              logic: 'AND',
              items,
            });
            alertService.success(t('manage:statistics.cocktailSetSaved'));
            // Clear selection and refresh
            setSelectedAnalysisSetId(undefined);
            setOriginalAnalysisSetItems(new Set());
            setAnalysisSetsRefreshKey((prev) => prev + 1);
          } catch (error) {
            alertApiV1Error(error, t('errors:saveSet'));
          }
        }}
      />,
    );
  };

  // Update existing analysis set
  const handleUpdateAnalysisSet = async () => {
    if (!workspaceId || !selectedAnalysisSetId) return;

    const items = Array.from(selectedAnalysisCocktailIds);
    try {
      await mutateAdvancedStatisticsSet(workspaceId, 'PUT', {
        id: selectedAnalysisSetId,
        items,
      });
      setOriginalAnalysisSetItems(new Set(selectedAnalysisCocktailIds));
      setAnalysisSetsRefreshKey((prev) => prev + 1);
      alertService.success(t('manage:statistics.setUpdated'));
    } catch (error) {
      alertApiV1Error(error, t('errors:updateSet'));
    }
  };

  // Reset analysis selection to original set items
  const handleResetAnalysisSet = () => {
    setSelectedAnalysisCocktailIds(new Set(originalAnalysisSetItems));
  };

  // Update existing comparison set (tags or ingredients)
  const handleUpdateComparisonSet = async () => {
    if (!workspaceId || !selectedSetId) return;

    const items = comparisonMode === 'tags' ? Array.from(selectedTags) : Array.from(selectedIngredients);
    try {
      await mutateAdvancedStatisticsSet(workspaceId, 'PUT', {
        id: selectedSetId,
        items,
        logic: comparisonLogic,
      });
      setOriginalComparisonSetItems(new Set(items));
      setOriginalComparisonSetLogic(comparisonLogic);
      setSavedSetsRefreshKey((prev) => prev + 1);
      alertService.success(t('manage:statistics.setUpdated'));
    } catch (error) {
      alertApiV1Error(error, t('errors:updateSet'));
    }
  };

  // Reset comparison selection to original set items and logic
  const handleResetComparisonSet = () => {
    if (comparisonMode === 'tags') {
      setSelectedTags(new Set(originalComparisonSetItems));
    } else {
      setSelectedIngredients(new Set(originalComparisonSetItems));
    }
    setComparisonLogic(originalComparisonSetLogic);
  };

  useEffect(() => {
    if (activeTab === 'overview') {
      loadOverviewData();
    } else if (activeTab === 'cocktails') {
      loadCocktailsData();
      loadCocktailStatisticItems();
    } else if (activeTab === 'comparisons') {
      setComparisonsDataLoaded(false);
      // Load cocktailsData for aggregated ingredients calculation + tags/ingredients data
      const loadPromises: Promise<void>[] = [loadCocktailsData()];
      if (comparisonMode === 'tags') {
        loadPromises.push(loadTagsData());
      } else {
        loadPromises.push(loadIngredientsData());
      }
      Promise.all(loadPromises).then(() => setComparisonsDataLoaded(true));
    } else {
      setComparisonsDataLoaded(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, comparisonMode]);

  // Reload comparisons data when timeRange changes (only if already loaded)
  useEffect(() => {
    if (activeTab === 'comparisons' && comparisonsDataLoaded) {
      loadCocktailsData(); // For aggregated ingredients calculation
      if (comparisonMode === 'tags') {
        loadTagsData();
      } else {
        loadIngredientsData();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStartMs, rangeEndMs, activeTab, comparisonMode, comparisonsDataLoaded]);

  // Reload cocktails data when timeRange changes (only if already on cocktails tab)
  useEffect(() => {
    if (activeTab === 'cocktails') {
      loadCocktailsData();
      loadCocktailStatisticItems();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStartMs, rangeEndMs, activeTab]);

  // Reload overview data when timeRange changes (preset or custom dates)
  useEffect(() => {
    if (activeTab === 'overview') {
      loadOverviewData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStartMs, rangeEndMs, activeTab]);

  // Update groupBy when time range is less than 24 hours
  useEffect(() => {
    if (activeTab === 'cocktails' && rangeEndMs - rangeStartMs < 24 * 3600 * 1000) {
      setGroupBy('hour');
    }
  }, [activeTab, rangeStartMs, rangeEndMs]);

  // Auto-select first cocktail when data loads and none is selected
  useEffect(() => {
    if (activeTab === 'cocktails' && cocktailsData.length > 0 && !selectedCocktailId) {
      setSelectedCocktailId(cocktailsData[0].cocktailId);
    }
  }, [activeTab, cocktailsData, selectedCocktailId]);

  // Load cocktail detail when selection or timeRange changes
  useEffect(() => {
    if (activeTab === 'cocktails' && selectedCocktailId) {
      loadCocktailDetail(selectedCocktailId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedCocktailId, rangeStartMs, rangeEndMs]);

  // Convert Sets to strings for stable dependency tracking
  const selectedTagsString = useMemo(() => Array.from(selectedTags).sort().join(','), [selectedTags]);
  const selectedIngredientsString = useMemo(() => Array.from(selectedIngredients).sort().join(','), [selectedIngredients]);
  const selectedAnalysisCocktailIdsString = useMemo(() => Array.from(selectedAnalysisCocktailIds).sort().join(','), [selectedAnalysisCocktailIds]);

  useEffect(() => {
    if (activeTab === 'comparisons') {
      // Always use current selection (whether from set or manually selected)
      if (comparisonMode === 'tags' && selectedTags.size > 0) {
        loadComparisonDetail(selectedTags, 'TAG_SET');
      } else if (comparisonMode === 'ingredients' && selectedIngredients.size > 0) {
        loadComparisonDetail(selectedIngredients, 'INGREDIENT_SET');
      } else {
        setSetDetailData(null);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedTagsString, selectedIngredientsString, comparisonMode, rangeStartMs, rangeEndMs, comparisonLogic, loadComparisonDetail]);

  // Change detection for Tab 4 (cocktail analysis): Check if selection differs from original set
  const hasAnalysisSetChanges = useMemo(() => {
    if (!selectedAnalysisSetId) return false;
    const original = Array.from(originalAnalysisSetItems).sort().join(',');
    const current = Array.from(selectedAnalysisCocktailIds).sort().join(',');
    return original !== current;
  }, [selectedAnalysisSetId, originalAnalysisSetItems, selectedAnalysisCocktailIds]);

  // Change detection for Tab 3 (comparisons): Check if selection or logic differs from original set
  const hasComparisonSetChanges = useMemo(() => {
    if (!selectedSetId) return false;
    const currentItems = comparisonMode === 'tags' ? selectedTags : selectedIngredients;
    const original = Array.from(originalComparisonSetItems).sort().join(',');
    const current = Array.from(currentItems).sort().join(',');
    const itemsChanged = original !== current;
    const logicChanged = comparisonLogic !== originalComparisonSetLogic;
    return itemsChanged || logicChanged;
  }, [selectedSetId, originalComparisonSetItems, selectedTags, selectedIngredients, comparisonMode, comparisonLogic, originalComparisonSetLogic]);

  useEffect(() => {
    if (activeTab === 'analysis' && selectedAnalysisCocktailIds.size > 0 && workspaceId) {
      const loadDetails = async () => {
        setAnalysisLoading(true);
        const details = new Map<string, AnalysisCocktailDetail>();

        const cocktailIds = Array.from(selectedAnalysisCocktailIds);
        for (const cocktailId of cocktailIds) {
          try {
            const startDate = timeRange.startDate.toISOString();
            const endDate = timeRange.endDate.toISOString();
            const data = await fetchAdvancedStatistics<AnalysisCocktailDetail>(
              workspaceId,
              `cocktails/${cocktailId}?startDate=${startDate}&endDate=${endDate}`,
            );
            details.set(cocktailId, data);
          } catch (error) {
            console.error('StatisticsAdvancedPage -> loadAnalysisDetails', error);
          }
        }

        setAnalysisCocktailDetails(details);
        setAnalysisLoading(false);
      };

      loadDetails();
    }
  }, [activeTab, selectedAnalysisCocktailIdsString, workspaceId, rangeStartMs, rangeEndMs]);

  useEffect(() => {
    if (activeTab === 'cocktails' && selectedCocktailId) {
      loadCocktailDetail(selectedCocktailId);
    }
  }, [activeTab, selectedCocktailId, loadCocktailDetail]);

  const loadAllCocktails = useCallback(async () => {
    if (!workspaceId) return;

    try {
      setAllCocktailsLoading(true);
      const params = new URLSearchParams({
        startDate: timeRange.startDate.toISOString(),
        endDate: timeRange.endDate.toISOString(),
      });
      const data = await fetchAdvancedStatistics<typeof allCocktails>(workspaceId, `cocktails/all?${params}`);
      setAllCocktails(data);
    } catch (error) {
      console.error('StatisticsAdvancedPage -> loadAllCocktails', error);
    } finally {
      setAllCocktailsLoading(false);
    }
  }, [workspaceId, rangeStartMs, rangeEndMs]);

  useEffect(() => {
    if (activeTab === 'analysis') {
      loadAllCocktails();
    }
  }, [activeTab, loadAllCocktails]);

  const handleTabChange = (newTab: Tab) => {
    setActiveTab(newTab);
  };

  const handleTimeRangeChange = useCallback((range: TimeRange) => {
    setTimeRange(range);
  }, []);

  // Format time range with time for subtitle
  const formatTimeRangeWithTime = useCallback(
    (range: TimeRange): string => {
      const formatDateTime = (date: Date) => {
        return date.toLocaleString(intlLocale, {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      };

      const start = formatDateTime(range.startDate);
      const end = formatDateTime(range.endDate);

      // If same day, show only one date with time range
      if (range.startDate.toDateString() === range.endDate.toDateString()) {
        const startTime = range.startDate.toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' });
        const endTime = range.endDate.toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' });
        return `${start} (${startTime} - ${endTime})`;
      }

      return `${start} - ${end}`;
    },
    [intlLocale],
  );

  const handleRefresh = () => {
    if (activeTab === 'overview') {
      loadOverviewData();
    } else if (activeTab === 'cocktails') {
      loadCocktailsData();
    } else if (activeTab === 'comparisons') {
      loadCocktailsData(); // For aggregated ingredients calculation
      if (comparisonMode === 'tags') {
        loadTagsData();
        if (selectedTags.size > 0) {
          loadComparisonDetail(selectedTags, 'TAG_SET');
        }
      } else {
        loadIngredientsData();
        if (selectedIngredients.size > 0) {
          loadComparisonDetail(selectedIngredients, 'INGREDIENT_SET');
        }
      }
    } else if (activeTab === 'analysis') {
      if (selectedAnalysisCocktailIds.size > 0 && workspaceId) {
        const loadDetails = async () => {
          setAnalysisLoading(true);
          const details = new Map<string, AnalysisCocktailDetail>();

          const cocktailIds = Array.from(selectedAnalysisCocktailIds);
          for (const cocktailId of cocktailIds) {
            try {
              const startDate = timeRange.startDate.toISOString();
              const endDate = timeRange.endDate.toISOString();
              const data = await fetchAdvancedStatistics<AnalysisCocktailDetail>(
                workspaceId,
                `cocktails/${cocktailId}?startDate=${startDate}&endDate=${endDate}`,
              );
              details.set(cocktailId, data);
            } catch (error) {
              console.error('StatisticsAdvancedPage -> loadAnalysisDetails', error);
            }
          }

          setAnalysisCocktailDetails(details);
          setAnalysisLoading(false);
        };
        loadDetails();
      }
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'overview', label: t('manage:statistics.overview') },
    { id: 'cocktails', label: t('manage:statistics.periodAndCocktails') },
    { id: 'comparisons', label: t('manage:statistics.comparisons') },
    { id: 'analysis', label: t('manage:statistics.cocktailAnalysis') },
  ];

  // Convert Chart.js data format to Tremor format
  // Convert to Recharts format: [{ name: 'label1', cocktail1: value1, cocktail2: value2, ... }, ...]
  const convertToRechartsData = useCallback((chartData: ProcessedData | null): Array<Record<string, string | number>> | null => {
    if (!chartData || chartData.labels.length === 0 || chartData.datasets.length === 0) {
      return null;
    }

    return chartData.labels.map((label) => {
      const dataPoint: Record<string, string | number> = { name: label };
      chartData.datasets.forEach((dataset) => {
        const labelIndex = chartData.labels.indexOf(label);
        dataPoint[dataset.label] = dataset.data[labelIndex] || 0;
      });
      return dataPoint;
    });
  }, []);

  // Memoize chart data for Tab 2 (Recharts format)
  const groupedChartData = useMemo(() => {
    if (activeTab !== 'cocktails') return null;

    const chartData =
      rangeEndMs - rangeStartMs >= 24 * 3600 * 1000 && groupBy == 'day'
        ? processDataGroupByDaily(cocktailStatisticItems, showAllDays, hiddenCocktailIds, timeRange.startDate, timeRange.endDate, dayStartTime)
        : processDataGroupByHourly(cocktailStatisticItems, hiddenCocktailIds);

    return convertToRechartsData(chartData);
  }, [
    activeTab,
    groupBy,
    rangeStartMs,
    rangeEndMs,
    timeRange.startDate,
    timeRange.endDate,
    showAllDays,
    hiddenCocktailIds,
    processDataGroupByDaily,
    processDataGroupByHourly,
    cocktailStatisticItems,
    convertToRechartsData,
  ]);

  // Get cocktail names (categories) for Recharts
  const groupedChartCategories = useMemo(() => {
    if (!groupedChartData || groupedChartData.length === 0) return [];
    // Get all categories (cocktail names) from the first data point and sort them
    const firstPoint = groupedChartData[0];
    const categories = Object.keys(firstPoint).filter((key) => key !== 'name');
    // Sort categories to ensure consistent ordering
    return categories.sort();
  }, [groupedChartData]);

  // Generate colors for each cocktail
  const groupedChartColors = useMemo(() => {
    if (activeTab !== 'cocktails' || !groupedChartCategories || groupedChartCategories.length === 0) return new Map<string, string>();

    // Create a map of cocktail name to color
    const colorMap = new Map<string, string>();
    groupedChartCategories.forEach((categoryName) => {
      colorMap.set(categoryName, categoryName.string2color());
    });
    return colorMap;
  }, [activeTab, groupedChartCategories]);

  return (
    <ManageEntityLayout
      backLink={`/workspaces/${workspaceId}/manage`}
      title={t('nav:advancedStatistics')}
      subtitle={hydrated ? formatTimeRangeWithTime(timeRange) : undefined}
      actions={
        <div className="flex items-center gap-2">
          <TimeRangePicker value={timeRange} onChange={handleTimeRangeChange} compact dayStartTime={dayStartTime} />
          <UiTooltip tip={t('common:update')}>
            <Button type="button" shape="square" variant="primary" size="sm" className="md:h-10 md:w-10" onClick={handleRefresh}>
              <FaSyncAlt />
            </Button>
          </UiTooltip>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        {/* Tab Navigation - Sticky with offset for header */}
        <div className="sticky top-16 z-10 bg-base-100 py-2">
          <Tabs variant="boxed" fullWidth>
            {tabs.map((tab) => (
              <Tab key={tab.id} active={activeTab === tab.id} variant="boxed" onClick={() => handleTabChange(tab.id)}>
                {tab.label}
              </Tab>
            ))}
          </Tabs>
        </div>

        {/* Tab Content */}
        {activeTab === 'overview' && (
          <div className="flex animate-fade-in-up flex-col gap-4 motion-reduce:animate-none">
            {/* Period Tabs */}
            <Tabs variant="bordered" fullWidth>
              <Tab active={overviewPeriodTab === 'today'} variant="bordered" onClick={() => setOverviewPeriodTab('today')}>
                {t('manage:statistics.today')}
              </Tab>
              <Tab active={overviewPeriodTab === 'week'} variant="bordered" onClick={() => setOverviewPeriodTab('week')}>
                {t('manage:statistics.week')}
              </Tab>
              <Tab active={overviewPeriodTab === 'month'} variant="bordered" onClick={() => setOverviewPeriodTab('month')}>
                {t('manage:statistics.month')}
              </Tab>
              <Tab active={overviewPeriodTab === 'period'} variant="bordered" onClick={() => setOverviewPeriodTab('period')}>
                {t('manage:statistics.period')}
              </Tab>
              <Tab active={overviewPeriodTab === 'allTime'} variant="bordered" onClick={() => setOverviewPeriodTab('allTime')}>
                {t('manage:statistics.allTime')}
              </Tab>
            </Tabs>

            {/* Stats Cards */}
            {overviewData ? (
              <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                {overviewPeriodTab === 'today' && (
                  <>
                    <StatCard
                      title={t('statistics:count')}
                      value={overviewData.kpis.today.total}
                      delta={overviewData.kpis.today.delta}
                      previousValue={overviewData.kpis.today.previousTotal}
                      previousPeriodLabel={overviewData.kpis.today.previousPeriodLabel}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:topCocktail')}
                      value={overviewData.kpis.today.topCocktail?.name || '-'}
                      desc={overviewData.kpis.today.topCocktail ? t('statistics:orderCount', { count: overviewData.kpis.today.topCocktail.count }) : undefined}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:revenue')}
                      value={overviewData.kpis.today.revenue}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                      loading={loading}
                    />
                  </>
                )}
                {overviewPeriodTab === 'week' && (
                  <>
                    <StatCard
                      title={t('statistics:count')}
                      value={overviewData.kpis.week.total}
                      delta={overviewData.kpis.week.delta}
                      previousValue={overviewData.kpis.week.previousTotal}
                      previousPeriodLabel={overviewData.kpis.week.previousPeriodLabel}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:topCocktail')}
                      value={overviewData.kpis.week.topCocktail?.name || '-'}
                      desc={overviewData.kpis.week.topCocktail ? t('statistics:orderCount', { count: overviewData.kpis.week.topCocktail.count }) : undefined}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:revenue')}
                      value={overviewData.kpis.week.revenue}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                      loading={loading}
                    />
                  </>
                )}
                {overviewPeriodTab === 'month' && (
                  <>
                    <StatCard
                      title={t('statistics:count')}
                      value={overviewData.kpis.month.total}
                      delta={overviewData.kpis.month.delta}
                      previousValue={overviewData.kpis.month.previousTotal}
                      previousPeriodLabel={overviewData.kpis.month.previousPeriodLabel}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:topCocktail')}
                      value={overviewData.kpis.month.topCocktail?.name || '-'}
                      desc={overviewData.kpis.month.topCocktail ? t('statistics:orderCount', { count: overviewData.kpis.month.topCocktail.count }) : undefined}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:revenue')}
                      value={overviewData.kpis.month.revenue}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                      loading={loading}
                    />
                  </>
                )}
                {overviewPeriodTab === 'period' && (
                  <>
                    <StatCard title={t('statistics:count')} value={overviewData.kpis.period.total} loading={loading} />
                    <StatCard
                      title={t('statistics:topCocktail')}
                      value={overviewData.kpis.period.topCocktail?.name || '-'}
                      desc={
                        overviewData.kpis.period.topCocktail ? t('statistics:orderCount', { count: overviewData.kpis.period.topCocktail.count }) : undefined
                      }
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:revenue')}
                      value={overviewData.kpis.period.revenue}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                      loading={loading}
                    />
                  </>
                )}
                {overviewPeriodTab === 'allTime' && (
                  <>
                    <StatCard
                      title={t('statistics:count')}
                      value={overviewData.kpis.allTime.total}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale) : String(val))}
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:topCocktail')}
                      value={overviewData.kpis.allTime.topCocktail?.name || '-'}
                      desc={
                        overviewData.kpis.allTime.topCocktail ? t('statistics:orderCount', { count: overviewData.kpis.allTime.topCocktail.count }) : undefined
                      }
                      loading={loading}
                    />
                    <StatCard
                      title={t('statistics:revenue')}
                      value={overviewData.kpis.allTime.revenue}
                      formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                      loading={loading}
                    />
                  </>
                )}
              </div>
            ) : (
              <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                <StatCard title={t('statistics:count')} value={0} loading={true} />
                <StatCard title={t('statistics:topCocktail')} value="-" loading={true} />
                <StatCard title={t('statistics:revenue')} value={0} loading={true} />
              </div>
            )}

            {overviewData && (
              <>
                {/* Charts */}
                {(() => {
                  // Get chart data based on selected period tab
                  const chartData = overviewData.charts
                    ? overviewData.charts[overviewPeriodTab]
                    : {
                        timeSeries: overviewData.timeSeries,
                        topCocktails: overviewData.topCocktails,
                        hourDistribution: overviewData.hourDistribution,
                      };

                  return (
                    <>
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        <Card variant="elevated">
                          <CardBody>
                            <CardTitle className="text-lg">{t('manage:statistics.cocktailsOverTime')}</CardTitle>
                            {loading ? (
                              <Skeleton className="h-[260px] w-full" />
                            ) : chartData.timeSeries.length > 0 ? (
                              <TimeSeriesChart data={chartData.timeSeries} label={t('statistics:orders')} height={260} />
                            ) : (
                              <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                            )}
                          </CardBody>
                        </Card>

                        <Card variant="elevated">
                          <CardBody>
                            <CardTitle className="text-lg">{t('manage:statistics.cocktailsByHour')}</CardTitle>
                            {loading ? (
                              <Skeleton className="h-[260px] w-full" />
                            ) : chartData.hourDistribution.some((d) => d.count > 0) ? (
                              <DistributionChart
                                data={reorderHourDistribution(chartData.hourDistribution, dayStartTime).map((d) => ({
                                  label: `${d.hour}:00`,
                                  value: d.count,
                                }))}
                                height={260}
                                xLabel={t('statistics:hourAxis')}
                                yLabel={t('statistics:count')}
                              />
                            ) : (
                              <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                            )}
                          </CardBody>
                        </Card>
                      </div>

                      <Card variant="elevated">
                        <CardBody>
                          <CardTitle className="text-lg">{t('manage:statistics.topCocktails')}</CardTitle>
                          {loading ? (
                            <Skeleton className="h-[200px] w-full" />
                          ) : chartData.topCocktails.length > 0 ? (
                            <DistributionChart
                              data={chartData.topCocktails.map((c) => ({
                                label: c.name,
                                value: c.count,
                              }))}
                              horizontal
                              height={Math.max(200, chartData.topCocktails.length * 40)}
                              yLabel={t('statistics:cocktail')}
                              xLabel={t('statistics:count')}
                            />
                          ) : (
                            <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                          )}
                        </CardBody>
                      </Card>
                    </>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {activeTab === 'cocktails' && (
          <div className="flex animate-fade-in-up flex-col gap-4 motion-reduce:animate-none">
            {cocktailsLoading ? (
              <Loading />
            ) : (
              <ListDetailLayout
                list={
                  <CocktailList
                    items={cocktailsData}
                    selectedId={selectedCocktailId}
                    onSelect={setSelectedCocktailId}
                    hiddenIds={hiddenCocktailIds}
                    onToggleHidden={(id) => {
                      const newHidden = new Set(hiddenCocktailIds);
                      if (newHidden.has(id)) {
                        newHidden.delete(id);
                      } else {
                        newHidden.add(id);
                      }
                      setHiddenCocktailIds(newHidden);
                    }}
                    loading={cocktailsLoading}
                  />
                }
                detail={
                  <div className="flex flex-col gap-4">
                    {/* Calculate KPIs for Info Cards */}
                    {(() => {
                      const visibleItems = cocktailStatisticItems.filter((item) => !hiddenCocktailIds.has(item.cocktail.id));
                      const totalCount = visibleItems.length;

                      // Menu price is not on CocktailStatisticItemDto — look up from cocktail summaries when loaded.
                      const revenue = visibleItems.reduce((sum, item) => sum + (cocktailPriceById.get(item.cocktail.id) ?? 0), 0);

                      // Find top cocktail
                      const cocktailCounts: Record<string, { count: number; name: string }> = {};
                      visibleItems.forEach((item) => {
                        const id = item.cocktail.id;
                        const name = item.cocktail.name;
                        if (!cocktailCounts[id]) {
                          cocktailCounts[id] = { count: 0, name };
                        }
                        cocktailCounts[id].count++;
                      });
                      const topCocktail = Object.values(cocktailCounts).sort((a, b) => b.count - a.count)[0];

                      // Find peak hour
                      const hourCounts: Record<number, number> = {};
                      visibleItems.forEach((item) => {
                        const hour = new Date(item.date).getHours();
                        hourCounts[hour] = (hourCounts[hour] || 0) + 1;
                      });
                      let peakHour = 0;
                      let peakHourCount = 0;
                      Object.entries(hourCounts).forEach(([hour, count]) => {
                        if (count > peakHourCount) {
                          peakHourCount = count;
                          peakHour = parseInt(hour);
                        }
                      });

                      return (
                        <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                          <StatCard
                            title={t('statistics:totalCount')}
                            value={totalCount}
                            formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale) : String(val))}
                            loading={cocktailsLoading}
                          />
                          <StatCard
                            title={t('statistics:revenue')}
                            value={revenue}
                            formatValue={(val) =>
                              typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val)
                            }
                            loading={cocktailsLoading}
                          />
                          <StatCard title={t('statistics:topCocktail')} value={topCocktail ? topCocktail.name : '-'} loading={cocktailsLoading} />
                          <StatCard
                            title={t('statistics:peakHour')}
                            value={peakHourCount > 0 ? t('statistics:peakHourValue', { hour: peakHour }) : '-'}
                            loading={cocktailsLoading}
                          />
                        </div>
                      );
                    })()}

                    <Card variant="elevated">
                      <CardBody>
                        <CardTitle className="flex items-center justify-between">
                          <div>{t('manage:statistics.groupedView')}</div>
                          <div className="flex items-center gap-2">
                            <FormControl className={groupBy != 'day' ? 'hidden' : ''}>
                              <Label className="cursor-pointer flex-row items-center gap-2">
                                <LabelText className="text-sm">{t('manage:statistics.showAllDays')}</LabelText>
                                <Toggle
                                  toggleSize="sm"
                                  disabled={groupBy != 'day'}
                                  checked={showAllDays}
                                  readOnly
                                  onClick={() => setShowAllDays(!showAllDays)}
                                />
                              </Label>
                            </FormControl>
                            <FormControl>
                              <Select selectSize="sm" value={groupBy} onChange={(event) => setGroupBy(event.target.value as 'day' | 'hour')}>
                                <option value="hour">{t('manage:statistics.hours')}</option>
                                <option value="day" disabled={rangeEndMs - rangeStartMs < 24 * 3600 * 1000}>
                                  {t('manage:statistics.days')}
                                </option>
                              </Select>
                            </FormControl>
                          </div>
                        </CardTitle>

                        {/* Chart: X = period, Y = count. X-axis labels fixed at 60° tilt */}
                        {groupedChartData && groupedChartData.length > 0 && groupedChartCategories.length > 0 ? (
                          <div className="h-[50vh] w-full lg:h-[70vh]">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={groupedChartData} margin={{ top: 20, right: 30, left: 20, bottom: 100 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0, 0, 0, 0.05)" />
                                <XAxis
                                  dataKey="name"
                                  axisLine={false}
                                  tickLine={false}
                                  interval={0}
                                  height={85}
                                  tick={(props: Record<string, unknown>) => {
                                    const { x, y, payload } = props as { x: number; y: number; payload: { value: string } };
                                    const label = payload?.value ?? '';
                                    const yOffset = 28;
                                    return (
                                      <g transform={`translate(${x}, ${y + yOffset})`}>
                                        <text textAnchor="end" fill="currentColor" fontSize={12} transform="rotate(-60, 0, 0)">
                                          {label}
                                        </text>
                                      </g>
                                    );
                                  }}
                                />
                                <YAxis tick={{ fontSize: 12 }} width={36} />
                                <Tooltip
                                  content={(contentProps: Record<string, unknown>) => {
                                    const { active, payload } = contentProps as {
                                      active?: boolean;
                                      payload?: Array<{ value: number; dataKey: string; payload?: { name: string } }>;
                                    };
                                    if (!active || !payload || !payload.length) return null;

                                    const filteredPayload = payload
                                      .filter((entry: { value: number; dataKey: string }) => entry.value && entry.value > 0)
                                      .sort((a: { value: number }, b: { value: number }) => (b.value || 0) - (a.value || 0));

                                    if (filteredPayload.length === 0) return null;

                                    const total = filteredPayload.reduce((sum: number, entry: { value: number }) => sum + (entry.value || 0), 0);
                                    const label = payload[0]?.payload?.name || '';

                                    return (
                                      <div className="rounded-lg border border-base-300 bg-base-100 p-3 shadow-lg">
                                        <p className="mb-2 text-sm font-semibold text-base-content">{label}</p>
                                        <div className="space-y-1">
                                          {filteredPayload.map((entry: { value: number; dataKey: string }, index: number) => {
                                            const percentage = total > 0 ? formatPercent((entry.value / total) * 100) : formatPercent(0);
                                            const entryColor = groupedChartColors.get(entry.dataKey) || '#000';
                                            return (
                                              <div key={index} className="flex items-center justify-between gap-4">
                                                <div className="flex items-center gap-2">
                                                  <div className="h-3 w-3 rounded" style={{ backgroundColor: entryColor }} />
                                                  <span className="text-sm text-base-content">{entry.dataKey}</span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                  <span className="text-sm font-semibold text-base-content">{entry.value}</span>
                                                  <span className="text-xs text-base-content/70">({percentage}%)</span>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                        <div className="mt-2 border-t border-base-300 pt-2">
                                          <div className="flex items-center justify-between">
                                            <span className="text-sm font-semibold text-base-content">{t('manage:total')}</span>
                                            <span className="text-sm font-semibold text-base-content">{total}</span>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  }}
                                />
                                {groupedChartCategories.map((categoryName) => {
                                  const color = groupedChartColors.get(categoryName) || '#000';
                                  return <Bar key={categoryName} dataKey={categoryName} stackId="a" fill={color} />;
                                })}
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        ) : (
                          <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                        )}
                      </CardBody>
                    </Card>
                  </div>
                }
              />
            )}
          </div>
        )}

        {activeTab === 'cocktails' && false && (
          <div className="flex flex-col gap-4">
            {cocktailsLoading ? (
              <Loading />
            ) : (
              <ListDetailLayout
                list={
                  <CocktailList
                    items={cocktailsData}
                    selectedId={selectedCocktailId}
                    onSelect={setSelectedCocktailId}
                    hiddenIds={hiddenCocktailIds}
                    onToggleHidden={(id) => {
                      const newHidden = new Set(hiddenCocktailIds);
                      if (newHidden.has(id)) {
                        newHidden.delete(id);
                      } else {
                        newHidden.add(id);
                      }
                      setHiddenCocktailIds(newHidden);
                    }}
                    loading={cocktailsLoading}
                  />
                }
                detail={
                  cocktailDetailLoading ? (
                    <Card variant="elevated">
                      <CardBody>
                        <Loading />
                      </CardBody>
                    </Card>
                  ) : cocktailDetailData ? (
                    <Card variant="elevated">
                      <CardBody>
                        <CardTitle className="mb-4 text-lg">{t('manage:statistics.detailView', { name: cocktailDetailData?.cocktail?.name ?? '' })}</CardTitle>

                        <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                          <StatCard
                            title={t('statistics:orders')}
                            value={cocktailDetailData?.total ?? 0}
                            delta={cocktailDetailData?.delta}
                            previousValue={cocktailDetailData?.previousTotal}
                            loading={cocktailDetailLoading}
                          />
                          <StatCard
                            title={t('statistics:avgPerActiveHour')}
                            value={formatNumber(cocktailDetailData?.avgPerActiveHour ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                            desc={t('statistics:perHour')}
                            loading={cocktailDetailLoading}
                          />
                          <StatCard title={t('statistics:rank')} value={`#${cocktailDetailData?.rank ?? 0}`} loading={cocktailDetailLoading} />
                        </div>

                        <div className="mb-4">
                          <h4 className="text-md mb-2 font-semibold">{t('manage:statistics.distributionOverTime')}</h4>
                          {cocktailDetailLoading ? (
                            <Skeleton className="h-[200px] w-full" />
                          ) : (cocktailDetailData?.timeSeries?.length ?? 0) > 0 ? (
                            <TimeSeriesChart data={cocktailDetailData?.timeSeries ?? []} label={t('statistics:orders')} height={200} />
                          ) : (
                            <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                          )}
                        </div>

                        <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                          <div>
                            <h4 className="text-md mb-2 font-semibold">{t('manage:statistics.distributionByHour')}</h4>
                            {cocktailDetailLoading ? (
                              <Skeleton className="h-[200px] w-full" />
                            ) : cocktailDetailData?.hourDistribution?.some((d: { hour: number; count: number }) => d.count > 0) ? (
                              <DistributionChart
                                data={reorderHourDistribution(cocktailDetailData?.hourDistribution ?? [], dayStartTime).map((d) => ({
                                  label: `${d.hour}:00`,
                                  value: d.count || 0,
                                }))}
                                height={200}
                                xLabel={t('statistics:hourAxis')}
                                yLabel={t('statistics:count')}
                              />
                            ) : (
                              <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                            )}
                          </div>
                          <div>
                            <h4 className="text-md mb-2 font-semibold">{t('manage:statistics.distributionByWeekday')}</h4>
                            {cocktailDetailLoading ? (
                              <Skeleton className="h-[200px] w-full" />
                            ) : cocktailDetailData?.dayDistribution?.some((d: { day: number; count: number }) => d.count > 0) ? (
                              <DistributionChart
                                data={reorderDaysMondayFirst(cocktailDetailData?.dayDistribution ?? []).map((d: { day: number; count?: number }) => {
                                  const displayIndex = DAY_ORDER_MONDAY_FIRST.indexOf(d.day as (typeof DAY_ORDER_MONDAY_FIRST)[number]);
                                  return {
                                    label: DAY_NAMES_SHORT_MONDAY_FIRST[displayIndex] || '',
                                    value: d.count || 0,
                                  };
                                })}
                                height={200}
                                xLabel={t('statistics:weekdayAxis')}
                                yLabel={t('statistics:count')}
                              />
                            ) : (
                              <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                            )}
                          </div>
                        </div>

                        {(cocktailDetailData?.cocktail?.tags?.length ?? 0) > 0 && (
                          <div className="mb-4">
                            <h4 className="text-md mb-2 font-semibold">{t('common:tags')}</h4>
                            <div className="flex flex-wrap gap-2">
                              {(cocktailDetailData?.cocktail?.tags ?? []).map((tag: string) => (
                                <Badge key={tag} variant="primary">
                                  {tag}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}

                        {(cocktailDetailData?.ingredients?.length ?? 0) > 0 && (
                          <div className="mb-4">
                            <h4 className="text-md mb-2 font-semibold">{t('cocktail:ingredients')}</h4>
                            <div className="flex flex-wrap gap-2">
                              {(cocktailDetailData?.ingredients ?? []).map((ingredient: string) => (
                                <Badge key={ingredient} variant="secondary">
                                  {ingredient}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}

                        <Divider>{t('manage:statistics.savedSets')}</Divider>
                        <SavedSetSelector
                          workspaceId={workspaceId as string}
                          type="COCKTAIL_SET"
                          selectedSetId={selectedCocktailDetailSetId}
                          onSelect={setSelectedCocktailDetailSetId}
                        />

                        {selectedCocktailDetailSetId && cocktailDetailSetLoading ? (
                          <div className="mt-4">
                            <Loading />
                          </div>
                        ) : selectedCocktailDetailSetId && cocktailDetailSetData ? (
                          <div className="mt-4">
                            <h4 className="text-md mb-2 font-semibold">{cocktailDetailSetData?.set?.name ?? ''}</h4>
                            <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                              <StatCard title={t('statistics:orders')} value={cocktailDetailSetData?.kpis?.total ?? 0} loading={cocktailDetailSetLoading} />
                              <StatCard
                                title={t('statistics:cocktails')}
                                value={cocktailDetailSetData?.kpis?.cocktailCount ?? 0}
                                loading={cocktailDetailSetLoading}
                              />
                              <StatCard
                                title={t('statistics:share')}
                                value={`${formatPercent(cocktailDetailSetData?.kpis?.percentage ?? 0)}%`}
                                loading={cocktailDetailSetLoading}
                              />
                            </div>
                            <div className="mb-4">
                              <h5 className="mb-2 text-sm font-semibold">{t('manage:statistics.cocktailsInSet')}</h5>
                              {(cocktailDetailSetData?.cocktails?.length ?? 0) > 0 ? (
                                <DistributionChart
                                  data={(cocktailDetailSetData?.cocktails ?? []).map((c: { name: string; count: number }) => ({
                                    label: c.name,
                                    value: c.count,
                                  }))}
                                  horizontal
                                  height={Math.max(200, (cocktailDetailSetData?.cocktails ?? []).length * 40)}
                                  yLabel={t('statistics:cocktail')}
                                  xLabel={t('statistics:count')}
                                />
                              ) : (
                                <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                              )}
                            </div>
                          </div>
                        ) : null}
                      </CardBody>
                    </Card>
                  ) : (
                    <Card variant="elevated">
                      <CardBody>
                        <div className="text-center text-base-content/70">{t('manage:statistics.selectCocktail')}</div>
                      </CardBody>
                    </Card>
                  )
                }
              />
            )}
          </div>
        )}

        {activeTab === 'comparisons' && (
          <div className="flex animate-fade-in-up flex-col gap-4 motion-reduce:animate-none">
            <ListDetailLayout
              list={
                <div className="w-full space-y-4">
                  {/* Saved Sets - Shows both TAG_SET and INGREDIENT_SET */}
                  <SavedSetSelector
                    workspaceId={workspaceId as string}
                    showAllTypes={true}
                    selectedSetId={selectedSetId}
                    refreshKey={savedSetsRefreshKey}
                    onSelect={async (setIdValue, setType) => {
                      setSelectedSetId(setIdValue);

                      if (setIdValue) {
                        // Ensure data is loaded first
                        if (setType === 'TAG_SET' && tagsData.length === 0) {
                          await loadTagsData();
                        } else if (setType === 'INGREDIENT_SET' && ingredientsData.length === 0) {
                          await loadIngredientsData();
                        }

                        // Load set and select items in the list
                        try {
                          if (!workspaceId) return;
                          const data = await fetchAdvancedStatistics<{
                            set: { items: string[]; logic: 'AND' | 'OR' | null };
                          }>(workspaceId, `sets/${setIdValue}`);
                          if (data?.set) {
                            const items = data.set.items;
                            const logic = data.set.logic;

                            // Switch to the correct mode based on set type
                            if (setType === 'TAG_SET') {
                              setComparisonMode('tags');
                              setSelectedTags(new Set(items));
                              setSelectedIngredients(new Set());
                            } else if (setType === 'INGREDIENT_SET') {
                              setComparisonMode('ingredients');
                              setSelectedIngredients(new Set(items));
                              setSelectedTags(new Set());
                            }

                            // Set logic if present
                            const setLogic = logic || 'AND';
                            setComparisonLogic(setLogic);

                            // Track original items and logic for change detection
                            setOriginalComparisonSetItems(new Set(items));
                            setOriginalComparisonSetLogic(setLogic);
                          }
                        } catch (error) {
                          console.error('StatisticsAdvancedPage -> loadSet', error);
                        }
                      } else {
                        // Clear selection when deselecting set
                        setSelectedTags(new Set());
                        setSelectedIngredients(new Set());
                        setOriginalComparisonSetItems(new Set());
                        setOriginalComparisonSetLogic('AND');
                      }
                    }}
                  />

                  <Divider>{t('manage:statistics.resultsInPeriod')}</Divider>

                  {/* Mode Selector */}
                  <div className="flex w-full flex-col gap-2">
                    {/* Tags / Ingredients - full width, equal size */}
                    <ButtonGroup className="w-full">
                      <Button
                        type="button"
                        joinItem
                        size="sm"
                        className="flex-1"
                        variant={comparisonMode === 'tags' ? 'primary' : 'outline'}
                        onClick={() => setComparisonMode('tags')}
                        disabled={!!selectedSetId}
                      >
                        {t('common:tags')}
                      </Button>
                      <Button
                        type="button"
                        joinItem
                        size="sm"
                        className="flex-1"
                        variant={comparisonMode === 'ingredients' ? 'primary' : 'outline'}
                        onClick={() => setComparisonMode('ingredients')}
                        disabled={!!selectedSetId}
                      >
                        {t('cocktail:ingredients')}
                      </Button>
                    </ButtonGroup>

                    {/* AND/OR and Save - shown when items are selected */}
                    {((comparisonMode === 'tags' && selectedTags.size > 0) || (comparisonMode === 'ingredients' && selectedIngredients.size > 0)) && (
                      <div className="flex w-full flex-col gap-2">
                        <div className="flex gap-2">
                          <ButtonGroup>
                            <Button
                              type="button"
                              joinItem
                              size="sm"
                              variant={comparisonLogic === 'AND' ? 'secondary' : 'outline'}
                              onClick={() => setComparisonLogic('AND')}
                            >
                              AND
                            </Button>
                            <Button
                              type="button"
                              joinItem
                              size="sm"
                              variant={comparisonLogic === 'OR' ? 'secondary' : 'outline'}
                              onClick={() => setComparisonLogic('OR')}
                            >
                              OR
                            </Button>
                          </ButtonGroup>
                          {/* Reset and Update buttons - only when set is selected AND changed */}
                          {selectedSetId && hasComparisonSetChanges && (
                            <>
                              <Button type="button" variant="warning" size="sm" onClick={handleResetComparisonSet}>
                                {t('common:reset')}
                              </Button>
                              <Button type="button" variant="primary" size="sm" className="flex-1" onClick={handleUpdateComparisonSet}>
                                {t('common:update')}
                              </Button>
                            </>
                          )}
                        </div>
                        {/* Save as new set button */}
                        <Button type="button" variant="secondary" size="sm" wide onClick={handleSaveSet}>
                          {selectedSetId ? t('manage:statistics.saveAsNewSet') : t('manage:statistics.saveSet')}
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Tag or Ingredient List */}
                  {comparisonMode === 'tags' ? (
                    <TagList
                      items={tagsData}
                      selectedIds={selectedTags}
                      onToggleSelect={(tag) => {
                        const newSelected = new Set(selectedTags);
                        if (newSelected.has(tag)) {
                          newSelected.delete(tag);
                        } else {
                          newSelected.add(tag);
                        }
                        setSelectedTags(newSelected);
                        // Keep set selected, changes will be detected via hasComparisonSetChanges
                      }}
                      onClear={() => {
                        setSelectedTags(new Set());
                        if (selectedSetId) {
                          setSelectedSetId(undefined);
                          setOriginalComparisonSetItems(new Set());
                          setOriginalComparisonSetLogic('AND');
                        }
                      }}
                      loading={comparisonsLoading}
                    />
                  ) : (
                    <IngredientList
                      items={ingredientsData}
                      selectedIds={selectedIngredients}
                      onToggleSelect={(ingredient) => {
                        const newSelected = new Set(selectedIngredients);
                        if (newSelected.has(ingredient)) {
                          newSelected.delete(ingredient);
                        } else {
                          newSelected.add(ingredient);
                        }
                        setSelectedIngredients(newSelected);
                        // Keep set selected, changes will be detected via hasComparisonSetChanges
                      }}
                      onClear={() => {
                        setSelectedIngredients(new Set());
                        if (selectedSetId) {
                          setSelectedSetId(undefined);
                          setOriginalComparisonSetItems(new Set());
                          setOriginalComparisonSetLogic('AND');
                        }
                      }}
                      loading={comparisonsLoading}
                    />
                  )}
                </div>
              }
              detail={
                setDetailLoading ? (
                  <Card variant="elevated">
                    <CardBody>
                      <Loading />
                    </CardBody>
                  </Card>
                ) : setDetailData ? (
                  <div className="flex flex-col gap-4">
                    {/* Header outside cards */}
                    <h3 className="text-xl font-bold">{setDetailData.set.name}</h3>

                    {/* Stats Card */}
                    <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                      <StatCard
                        title={t('statistics:cocktails')}
                        value={setDetailData.cocktails ? setDetailData.cocktails.filter((c: { count: number }) => c.count > 0).length : 0}
                        desc={setDetailData.kpis.cocktailCount ? t('manage:statistics.ofCombination', { count: setDetailData.kpis.cocktailCount }) : undefined}
                        loading={setDetailLoading}
                      />
                      <StatCard
                        title={t('statistics:orders')}
                        value={setDetailData.kpis.total}
                        desc={
                          setDetailData.kpis.totalStats
                            ? t('manage:statistics.ofPeriodTotal', { count: setDetailData.kpis.totalStats.toLocaleString(intlLocale) })
                            : undefined
                        }
                        loading={setDetailLoading}
                      />
                      <StatCard
                        title={t('statistics:share')}
                        value={setDetailData.kpis.cocktailPercentageAll !== undefined ? `${formatPercent(setDetailData.kpis.cocktailPercentageAll)}%` : '-'}
                        desc={
                          setDetailData.kpis.cocktailCount && setDetailData.kpis.totalCocktailsInWorkspace
                            ? t('manage:statistics.ofAllCocktails', {
                                count: setDetailData.kpis.cocktailCount,
                                total: setDetailData.kpis.totalCocktailsInWorkspace,
                              })
                            : undefined
                        }
                        loading={setDetailLoading}
                      />
                      <StatCard
                        title={t('statistics:revenue')}
                        value={setDetailData.kpis.revenue !== undefined ? setDetailData.kpis.revenue : 0}
                        formatValue={(val) => (typeof val === 'number' ? val.toLocaleString(intlLocale, { style: 'currency', currency: 'EUR' }) : String(val))}
                        desc={
                          setDetailData.kpis.totalRevenue !== undefined && setDetailData.kpis.totalRevenue > 0
                            ? t('manage:statistics.ofTotalRevenue', {
                                percent: formatPercent(((setDetailData.kpis.revenue || 0) / setDetailData.kpis.totalRevenue) * 100),
                              })
                            : undefined
                        }
                        loading={setDetailLoading}
                      />
                    </div>

                    {/* Cocktails Card */}
                    <Card variant="elevated">
                      <CardBody>
                        <CardTitle className="text-lg">{t('nav:cocktails')}</CardTitle>
                        {setDetailData.cocktails && setDetailData.cocktails.length > 0 ? (
                          <DistributionChart
                            data={setDetailData.cocktails
                              .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))
                              .map((c: { name: string; count: number }) => ({
                                label: c.name,
                                value: c.count,
                              }))}
                            horizontal
                            height={Math.max(200, setDetailData.cocktails.length * 40)}
                            yLabel={t('statistics:cocktail')}
                            xLabel={t('statistics:count')}
                          />
                        ) : (
                          <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noCocktails')}</div>
                        )}
                      </CardBody>
                    </Card>

                    {/* Aggregated Ingredients Card - Only for TAG_SETs */}
                    {setDetailData.set.type === 'TAG_SET' && (
                      <Card variant="elevated">
                        <CardBody>
                          <CardTitle className="text-lg">{t('manage:statistics.ingredientsAggregated')}</CardTitle>
                          {cocktailsLoading ? (
                            <Loading />
                          ) : aggregatedIngredientsData.length === 0 ? (
                            <div className="py-4 text-center text-base-content/70">{t('manage:statistics.noIngredientsInPeriod')}</div>
                          ) : (
                            <div className="overflow-x-auto">
                              <Table compact className="w-full">
                                <TableHead>
                                  <TableRow>
                                    <TableHeaderCell>{t('common:ingredientLabel')}</TableHeaderCell>
                                    <TableHeaderCell>{t('manage:statistics.outputUnit')}</TableHeaderCell>
                                    <TableHeaderCell className="text-right">{t('manage:amount')}</TableHeaderCell>
                                    <TableHeaderCell className="text-right">{t('manage:statistics.cost')}</TableHeaderCell>
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {aggregatedIngredientsData.map((ingredient) => {
                                    const selectedUnit = selectedOutputUnits[ingredient.ingredientId];
                                    const calculated = calculateAggregatedAmount(ingredient, selectedUnit);
                                    const cost = calculateIngredientCost(ingredient);

                                    return (
                                      <TableRow key={ingredient.ingredientId}>
                                        <TableCell className="font-medium">{ingredient.ingredientName}</TableCell>
                                        <TableCell>
                                          {ingredient.availableUnits.length > 0 ? (
                                            <Select
                                              selectSize="sm"
                                              value={selectedUnit || ''}
                                              onChange={(e) => {
                                                setSelectedOutputUnits((prev) => ({
                                                  ...prev,
                                                  [ingredient.ingredientId]: e.target.value,
                                                }));
                                              }}
                                            >
                                              {ingredient.availableUnits.map((unit) => (
                                                <option key={unit.unitId} value={unit.unitId}>
                                                  {userContext.getTranslation(unit.unitName)}
                                                </option>
                                              ))}
                                            </Select>
                                          ) : (
                                            <span className="text-base-content/50">-</span>
                                          )}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {calculated.amount.toLocaleString(intlLocale, {
                                            minimumFractionDigits: 0,
                                            maximumFractionDigits: 2,
                                          })}{' '}
                                          {userContext.getTranslation(calculated.unitName)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {cost.toLocaleString(intlLocale, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}{' '}
                                          €
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                                <tfoot>
                                  <TableRow className="font-bold">
                                    <TableCell colSpan={3} className="text-right">
                                      {t('manage:totalColon')}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      {aggregatedIngredientsData
                                        .reduce((sum, ing) => sum + calculateIngredientCost(ing), 0)
                                        .toLocaleString(intlLocale, {
                                          minimumFractionDigits: 2,
                                          maximumFractionDigits: 2,
                                        })}{' '}
                                      €
                                    </TableCell>
                                  </TableRow>
                                </tfoot>
                              </Table>
                            </div>
                          )}
                        </CardBody>
                      </Card>
                    )}
                  </div>
                ) : (
                  <Card variant="elevated">
                    <CardBody>
                      <div className="text-center text-base-content/70">{t('manage:statistics.selectSet')}</div>
                    </CardBody>
                  </Card>
                )
              }
            />
          </div>
        )}

        {activeTab === 'analysis' && (
          <div className="flex animate-fade-in-up flex-col gap-4 motion-reduce:animate-none">
            <ListDetailLayout
              list={
                <div className="w-full space-y-4">
                  {/* Saved Sets */}
                  <SavedSetSelector
                    workspaceId={workspaceId as string}
                    type={SavedSetType.COCKTAIL_SET}
                    selectedSetId={selectedAnalysisSetId}
                    refreshKey={analysisSetsRefreshKey}
                    onSelect={async (setId) => {
                      setSelectedAnalysisSetId(setId);
                      if (setId) {
                        // Ensure allCocktails is loaded first
                        if (allCocktails.length === 0) {
                          await loadAllCocktails();
                        }
                        // Load set and select cocktails in the list
                        try {
                          if (!workspaceId) return;
                          const data = await fetchAdvancedStatistics<{
                            set: { items: string[] };
                          }>(workspaceId, `sets/${setId}`);
                          if (data?.set) {
                            const items = data.set.items;
                            setSelectedAnalysisCocktailIds(new Set(items));
                            setOriginalAnalysisSetItems(new Set(items));
                          }
                        } catch (error) {
                          console.error('StatisticsAdvancedPage -> loadSet', error);
                        }
                      } else {
                        // Clear selection when deselecting set
                        setSelectedAnalysisCocktailIds(new Set());
                        setOriginalAnalysisSetItems(new Set());
                      }
                    }}
                  />

                  <Divider>{t('manage:statistics.selectCocktails')}</Divider>

                  {/* Set Action Buttons - shown when items are selected */}
                  {selectedAnalysisCocktailIds.size > 0 && (
                    <div className="flex w-full flex-col gap-2">
                      <div className="flex gap-2">
                        {/* Reset and Update buttons - only when set is selected AND changed */}
                        {selectedAnalysisSetId && hasAnalysisSetChanges && (
                          <>
                            <Button type="button" variant="warning" size="sm" onClick={handleResetAnalysisSet}>
                              {t('common:reset')}
                            </Button>
                            <Button type="button" variant="primary" size="sm" className="flex-1" onClick={handleUpdateAnalysisSet}>
                              {t('common:update')}
                            </Button>
                          </>
                        )}
                      </div>
                      {/* Save as new set button */}
                      <Button type="button" variant="secondary" size="sm" wide onClick={handleSaveAnalysisSet}>
                        {selectedAnalysisSetId ? t('manage:statistics.saveAsNewSet') : t('manage:statistics.saveSet')}
                      </Button>
                    </div>
                  )}

                  {/* Cocktail Selector */}
                  <AnalysisCocktailSelector
                    items={allCocktails}
                    selectedIds={selectedAnalysisCocktailIds}
                    loading={allCocktailsLoading}
                    onToggleSelect={(cocktailId) => {
                      const newSelected = new Set(selectedAnalysisCocktailIds);
                      if (newSelected.has(cocktailId)) {
                        newSelected.delete(cocktailId);
                      } else {
                        newSelected.add(cocktailId);
                      }
                      setSelectedAnalysisCocktailIds(newSelected);
                      // Keep set selected, changes will be detected via hasAnalysisSetChanges
                    }}
                    onClear={() => {
                      setSelectedAnalysisCocktailIds(new Set());
                      if (selectedAnalysisSetId) {
                        setSelectedAnalysisSetId(undefined);
                        setOriginalAnalysisSetItems(new Set());
                      }
                    }}
                  />
                </div>
              }
              detail={
                selectedAnalysisCocktailIds.size > 0 ? (
                  <div className="space-y-4">
                    {analysisLoading ? (
                      <Card variant="elevated">
                        <CardBody>
                          <Loading />
                        </CardBody>
                      </Card>
                    ) : analysisCocktailDetails.size > 0 ? (
                      <>
                        {/* Overview Card */}
                        <Card variant="elevated">
                          <CardBody>
                            <CardTitle className="text-lg">{t('manage:statistics.overview')}</CardTitle>
                            {(() => {
                              // Calculate previous period for comparison
                              const periodLength = rangeEndMs - rangeStartMs;
                              const previousEnd = new Date(timeRange.startDate);
                              previousEnd.setTime(previousEnd.getTime() - 1);
                              const previousStart = new Date(previousEnd);
                              previousStart.setTime(previousStart.getTime() - periodLength);

                              // Calculate number of days
                              const daysDiff = Math.ceil(periodLength / (1000 * 60 * 60 * 24));
                              const daysText = t('manage:statistics.day', { count: daysDiff });

                              // Format previous period for description
                              const formatDateTime = (date: Date) => {
                                return date.toLocaleString(intlLocale, {
                                  day: '2-digit',
                                  month: '2-digit',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                });
                              };

                              const comparisonPeriodText = `${t('statistics:comparisonRange', {
                                start: formatDateTime(previousStart),
                                end: formatDateTime(previousEnd),
                              })} (${daysText})`;

                              const totalRevenue = Array.from(selectedAnalysisCocktailIds).reduce((sum, id) => {
                                const detail = analysisCocktailDetails.get(id);
                                return sum + (detail?.revenue || 0);
                              }, 0);

                              const previousTotalRevenue = Array.from(selectedAnalysisCocktailIds).reduce((sum, id) => {
                                const detail = analysisCocktailDetails.get(id);
                                return sum + (detail?.previousRevenue || 0);
                              }, 0);

                              const cocktails = Array.from(selectedAnalysisCocktailIds)
                                .map((id) => {
                                  const cocktail = allCocktails.find((c) => c.id === id);
                                  return cocktail ? { id: cocktail.id, name: cocktail.name } : null;
                                })
                                .filter((c): c is { id: string; name: string } => c !== null);

                              return (
                                <>
                                  <p className="mb-4 text-sm text-base-content/70">{comparisonPeriodText}</p>
                                  <AnalysisCocktailTable
                                    cocktails={cocktails}
                                    details={analysisCocktailDetails}
                                    totalRevenue={totalRevenue}
                                    previousTotalRevenue={previousTotalRevenue}
                                    workspaceId={workspaceId as string}
                                    startDate={timeRange.startDate}
                                    endDate={timeRange.endDate}
                                  />
                                </>
                              );
                            })()}
                          </CardBody>
                        </Card>

                        {/* Time Series Card */}
                        <Card variant="elevated">
                          <CardBody>
                            <CardTitle className="text-lg">{t('manage:statistics.timeline')}</CardTitle>
                            {(() => {
                              const datasets = Array.from(selectedAnalysisCocktailIds)
                                .map((id) => {
                                  const detail = analysisCocktailDetails.get(id);
                                  const cocktail = allCocktails.find((c) => c.id === id);
                                  if (!detail || !cocktail || !detail.timeSeries || detail.timeSeries.length === 0) return null;
                                  return {
                                    label: cocktail.name,
                                    data: detail.timeSeries,
                                    color: cocktail.name.string2color(),
                                  };
                                })
                                .filter((ds): ds is { label: string; data: Array<{ date: string; count: number }>; color: string } => ds !== null);

                              if (datasets.length > 0) {
                                return <TimeSeriesChart datasets={datasets} height={300} />;
                              }
                              return <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noData')}</div>;
                            })()}
                          </CardBody>
                        </Card>

                        {/* Distribution Cards */}
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          <Card variant="elevated">
                            <CardBody>
                              <CardTitle className="text-lg">{t('manage:statistics.distributionByHour')}</CardTitle>
                              {(() => {
                                const orderedHourLabels = getOrderedHourLabels(dayStartTime);
                                const datasets = Array.from(selectedAnalysisCocktailIds)
                                  .map((id) => {
                                    const detail = analysisCocktailDetails.get(id);
                                    const cocktail = allCocktails.find((c) => c.id === id);
                                    if (!detail || !cocktail || !detail.hourDistribution) return null;

                                    const reordered = reorderHourDistribution(detail.hourDistribution, dayStartTime);
                                    const data = reordered.map((d) => d.count || 0);

                                    const hasData = data.some((v) => v > 0);
                                    if (!hasData) return null;

                                    return {
                                      label: cocktail.name,
                                      data,
                                      color: cocktail.name.string2color(),
                                    };
                                  })
                                  .filter((ds): ds is { label: string; data: number[]; color: string } => ds !== null);

                                if (datasets.length > 0) {
                                  return (
                                    <StackedDistributionChart
                                      labels={orderedHourLabels}
                                      datasets={datasets}
                                      height={300}
                                      xLabel={t('statistics:hourAxis')}
                                      yLabel={t('statistics:count')}
                                    />
                                  );
                                }
                                return <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noData')}</div>;
                              })()}
                            </CardBody>
                          </Card>
                          <Card variant="elevated">
                            <CardBody>
                              <CardTitle className="text-lg">{t('manage:statistics.distributionByWeekday')}</CardTitle>
                              {(() => {
                                const labels = Array.from(DAY_NAMES_SHORT_MONDAY_FIRST);

                                const datasets = Array.from(selectedAnalysisCocktailIds)
                                  .map((id) => {
                                    const detail = analysisCocktailDetails.get(id);
                                    const cocktail = allCocktails.find((c) => c.id === id);
                                    if (!detail || !cocktail || !detail.dayDistribution) return null;

                                    // Reorder data: start with Monday (day 1), end with Sunday (day 0)
                                    const reordered = reorderDaysMondayFirst(detail.dayDistribution);
                                    const data = reordered.map((d: { day: number; count?: number }) => d.count || 0);

                                    const hasData = data.some((v) => v > 0);
                                    if (!hasData) return null;

                                    return {
                                      label: cocktail.name,
                                      data,
                                      color: cocktail.name.string2color(),
                                    };
                                  })
                                  .filter((ds): ds is { label: string; data: number[]; color: string } => ds !== null);

                                if (datasets.length > 0) {
                                  return (
                                    <StackedDistributionChart
                                      labels={labels}
                                      datasets={datasets}
                                      height={300}
                                      xLabel={t('statistics:weekdayAxis')}
                                      yLabel={t('statistics:count')}
                                    />
                                  );
                                }
                                return <div className="py-8 text-center text-base-content/70">{t('manage:statistics.noData')}</div>;
                              })()}
                            </CardBody>
                          </Card>
                        </div>
                      </>
                    ) : (
                      <Card variant="elevated">
                        <CardBody>
                          <div className="text-center text-base-content/70">{t('manage:statistics.loadingData')}</div>
                        </CardBody>
                      </Card>
                    )}
                  </div>
                ) : (
                  <Card variant="elevated">
                    <CardBody>
                      <div className="text-center text-base-content/70">{t('manage:statistics.selectCocktailsOrSet')}</div>
                    </CardBody>
                  </Card>
                )
              }
            />
          </div>
        )}
      </div>
    </ManageEntityLayout>
  );
};

export default StatisticsAdvancedPage;
