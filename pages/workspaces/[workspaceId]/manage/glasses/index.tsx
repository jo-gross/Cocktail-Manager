import { Role } from '@generated/prisma/client';
import Link from 'next/link';
import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { ManageColumn } from '@components/ManageColumn';
import { EntityNameLink } from '@components/manage/EntityNameLink';
import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { UserContext } from '@lib/context/UserContextProvider';
import DefaultGlassIcon, { GLASS_IMAGE_TILE_CLASS } from '../../../../../components/DefaultGlassIcon';
import { FaChevronDown, FaFileDownload, FaFileUpload, FaPlus } from 'react-icons/fa';
import ListSearchField from '../../../../../components/ListSearchField';
import { GlassModel } from '../../../../../models/GlassModel';
import AvatarImage from '../../../../../components/AvatarImage';
import { fetchGlasses } from '@lib/network/glasses';
import ImageModal from '../../../../../components/modals/ImageModal';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertService } from '@lib/alertService';
import EntityImportModal from '../../../../../components/modals/EntityImportModal';
import '../../../../../lib/NumberUtils';
import { NextPageWithPullToRefresh } from '../../../../../types/next';
import {
  Button,
  Card,
  CardBody,
  Checkbox,
  DataTable,
  Dropdown,
  DropdownContent,
  Loading as UiLoading,
  Menu,
  SkeletonTableRows,
  SortableHeaderCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableImageCell,
  TableRow,
  toggleSort,
  useSortableData,
} from '@components/ui';
import type { SortDirection } from '@components/ui';
import { AddFromTemplatesButton } from '@components/onboarding/AddFromTemplatesButton';

const ManageGlassesOverviewPage: NextPageWithPullToRefresh = () => {
  const router = useRouter();
  const { t } = useTranslation(['manage', 'common', 'nav', 'entity', 'errors']);
  const { workspaceId } = router.query;

  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const canEdit = userContext.isUserPermitted(Role.MANAGER);

  const [glasses, setGlasses] = useState<GlassModel[]>([]);
  const [loading, setLoading] = useState(true);

  const [filterString, setFilterString] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [exportingJson, setExportingJson] = useState(false);
  const [exportingSingleId, setExportingSingleId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const handleSort = useCallback(
    (key: string) => {
      const next = toggleSort(sortKey, sortDirection, key);
      setSortKey(next.key);
      setSortDirection(next.direction);
    },
    [sortKey, sortDirection],
  );

  const getGlassSortValue = useCallback((glass: GlassModel, key: string) => (key === 'deposit' ? glass.deposit : glass.name), []);

  const filteredGlasses = glasses.filter((glass) => glass.name.toLowerCase().includes(filterString.toLowerCase()));
  const sortedGlasses = useSortableData(filteredGlasses, { key: sortKey, direction: sortDirection }, getGlassSortValue);

  useEffect(() => {
    fetchGlasses(workspaceId, setGlasses, setLoading);
  }, [workspaceId]);

  ManageGlassesOverviewPage.pullToRefresh = () => {
    fetchGlasses(workspaceId, setGlasses, setLoading);
  };

  const handleToggleSelect = useCallback(
    (id: string) => {
      const newSelected = new Set(selectedIds);
      if (newSelected.has(id)) {
        newSelected.delete(id);
      } else {
        newSelected.add(id);
      }
      setSelectedIds(newSelected);
    },
    [selectedIds],
  );

  const handleToggleSelectAll = useCallback(() => {
    const allSelected = sortedGlasses.every((g) => selectedIds.has(g.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedGlasses.map((g) => g.id)));
    }
  }, [selectedIds, sortedGlasses]);

  const handleExportJson = useCallback(async () => {
    if (!workspaceId || selectedIds.size === 0) return;
    setExportingJson(true);
    try {
      const response = await fetch(`/api/v1/workspaces/${workspaceId}/glasses/export/json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: t('errors:export') }));
        alertService.error(error.message ?? t('errors:export'));
        return;
      }

      const exportData = await response.json();
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `glasses-export-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      alertService.success(t('entity:jsonExported'));
      setSelectedIds(new Set());
    } catch (error) {
      console.error('JSON export error:', error);
      alertService.error(t('errors:export'));
    } finally {
      setExportingJson(false);
    }
  }, [workspaceId, selectedIds]);

  const handleExportSingleJson = useCallback(
    async (id: string) => {
      if (!workspaceId) return;
      setExportingSingleId(id);
      try {
        const response = await fetch(`/api/v1/workspaces/${workspaceId}/glasses/export/json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [id] }),
        });

        if (!response.ok) {
          const error = await response.json().catch(() => ({ message: t('errors:export') }));
          alertService.error(error.message ?? t('errors:export'));
          return;
        }

        const exportData = await response.json();
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const glassName = glasses.find((g) => g.id === id)?.name || 'glass';
        a.download = `${glassName}-export-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
        alertService.success(t('entity:jsonExported'));
      } catch (error) {
        console.error('JSON export error:', error);
        alertService.error(t('errors:export'));
      } finally {
        setExportingSingleId(null);
      }
    },
    [workspaceId, glasses],
  );

  return (
    <ManageEntityLayout
      backLink={`/workspaces/${workspaceId}/manage`}
      title={t('nav:glasses')}
      actions={
        <div className={'flex items-center gap-2'}>
          {selectedIds.size > 0 && !userContext.device && (
            <Dropdown align="end">
              <Button type="button" variant="outline" size="sm" className="md:h-10 md:min-h-10 md:px-4" tabIndex={0}>
                <FaFileDownload />
                {t('manage:selectedCount', { count: selectedIds.size })}
                <FaChevronDown />
              </Button>
              <DropdownContent tabIndex={0} className="z-[1] mt-2 block w-64">
                <Menu
                  size="sm"
                  className="gap-1 [&_button]:flex [&_button]:w-full [&_button]:items-center [&_button]:gap-2 [&_button]:rounded-field [&_button]:px-3 [&_button]:py-2 [&_button]:text-left [&_button]:hover:bg-base-200"
                >
                  <li>
                    <button type="button" onClick={handleExportJson} disabled={exportingJson}>
                      {exportingJson ? <UiLoading size="sm" /> : <FaFileDownload />}
                      {t('manage:exportAsJsonCount', { count: selectedIds.size })}
                    </button>
                  </li>
                </Menu>
              </DropdownContent>
            </Dropdown>
          )}
          {userContext.device ? null : (
            <Dropdown align="end">
              <Button type="button" variant="outline" size="sm" className="md:h-10 md:min-h-10 md:px-4" tabIndex={0}>
                <FaFileUpload />
                {t('manage:importExport')}
                <FaChevronDown />
              </Button>
              <DropdownContent tabIndex={0} className="z-[1] mt-2 block w-52">
                <Menu
                  size="sm"
                  className="gap-1 [&_button]:flex [&_button]:w-full [&_button]:items-center [&_button]:gap-2 [&_button]:rounded-field [&_button]:px-3 [&_button]:py-2 [&_button]:text-left [&_button]:hover:bg-base-200"
                >
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        if (!workspaceId) return;
                        modalContext.openModal(
                          <EntityImportModal
                            workspaceId={workspaceId as string}
                            entityType="glasses"
                            onImportComplete={() => fetchGlasses(workspaceId, setGlasses, setLoading)}
                          />,
                        );
                      }}
                    >
                      <FaFileUpload />
                      {t('manage:importFromJson')}
                    </button>
                  </li>
                </Menu>
              </DropdownContent>
            </Dropdown>
          )}
          {userContext.isUserPermitted(Role.MANAGER) && (
            <Link href={`/workspaces/${workspaceId}/manage/glasses/create`}>
              <Button variant="primary" shape="square" size="sm" className="md:h-10 md:min-h-10 md:w-10">
                <FaPlus />
              </Button>
            </Link>
          )}
        </div>
      }
      fullHeight
    >
      <Card className="flex min-h-0 flex-1 flex-col">
        <CardBody className="min-h-0 flex-1">
          <DataTable fillHeight toolbar={<ListSearchField onFilterChange={(filterString) => setFilterString(filterString)} />}>
            <Table zebra className="w-full">
              <TableHead>
                <TableRow>
                  <TableHeaderCell className="w-0">
                    <Checkbox
                      checkboxSize="sm"
                      checked={sortedGlasses.length > 0 && sortedGlasses.every((g) => selectedIds.has(g.id))}
                      onChange={handleToggleSelectAll}
                      aria-label={t('common:selectAll')}
                    />
                  </TableHeaderCell>
                  <TableHeaderCell className="w-0"></TableHeaderCell>
                  <SortableHeaderCell sortKey="name" activeSortKey={sortKey} direction={sortDirection} onSort={handleSort}>
                    {t('common:name')}
                  </SortableHeaderCell>
                  <SortableHeaderCell sortKey="deposit" activeSortKey={sortKey} direction={sortDirection} onSort={handleSort}>
                    {t('manage:deposit')}
                  </SortableHeaderCell>
                  <TableHeaderCell></TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loading ? (
                  <SkeletonTableRows columns={5} avatarColumn={1} />
                ) : sortedGlasses.length == 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className={'text-center'}>
                      <div className="flex flex-col items-center gap-2">
                        <span>{t('manage:noEntriesFound')}</span>
                        {glasses.length == 0 && <AddFromTemplatesButton onApplied={() => fetchGlasses(workspaceId, setGlasses, setLoading)} />}
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  sortedGlasses.map((glass) => (
                    <TableRow key={glass.id}>
                      <TableCell className="w-0">
                        <Checkbox checkboxSize="sm" checked={selectedIds.has(glass.id)} onChange={() => handleToggleSelect(glass.id)} />
                      </TableCell>
                      <TableImageCell
                        hasImage={glass.hasImage}
                        onImageClick={() => modalContext.openModal(<ImageModal image={glass.imageUrl ?? ''} />)}
                        className="[&>div]:rounded-[30%]"
                      >
                        <AvatarImage
                          src={glass.imageUrl ?? ''}
                          alt={t('entity:singular.glass')}
                          altComponent={<DefaultGlassIcon />}
                          className={GLASS_IMAGE_TILE_CLASS}
                        />
                      </TableImageCell>
                      <TableCell>
                        <EntityNameLink className="font-bold" href={canEdit ? `/workspaces/${workspaceId}/manage/glasses/${glass.id}` : undefined}>
                          {glass.name}
                        </EntityNameLink>
                      </TableCell>
                      <TableCell>{glass.deposit.formatPrice()} €</TableCell>
                      <ManageColumn
                        entity={'glasses'}
                        id={glass.id}
                        name={glass.name}
                        onRefresh={() => fetchGlasses(workspaceId, setGlasses, setLoading)}
                        onExportJson={handleExportSingleJson}
                        exportingJson={exportingSingleId === glass.id}
                      />
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </DataTable>
        </CardBody>
      </Card>
    </ManageEntityLayout>
  );
};

export default ManageGlassesOverviewPage;
