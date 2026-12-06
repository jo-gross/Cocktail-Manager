import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { Role } from '@generated/prisma/client';
import { DndContext, DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FaArrowDown, FaArrowUp, FaGripVertical, FaPlus, FaTrashAlt } from 'react-icons/fa';
import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import { StationDot } from '@components/stations/StationChip';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { alertService } from '@lib/alertService';
import { alertApiV1Error } from '@lib/network/apiV1';
import { createStation, deleteStation, getStations, updateStation } from '@lib/network/stations';
import { STATION_COLORS, STATION_COLOR_NAMES, stationColorName, type StationColorName } from '@lib/stations/palette';
import { MAX_STATION_NAME_LENGTH, MAX_STATIONS } from '@lib/stations/stationRules';
import type { StationDto, StationUpdateInput } from '@lib/schemas/stations';
import { Badge, Button, Card, CardBody, Input, Loading, cn } from '@components/ui';
import { NextPageWithPullToRefresh } from '../../../../../types/next';

/** Radio group of the palette colours plus "no colour". */
function ColorPicker(props: { name: string; label: string; value: string | null; disabled?: boolean; onChange: (color: string | null) => void }) {
  const { t } = useTranslation(['manage']);
  const options: Array<{ key: StationColorName | 'none'; color: string | null }> = [
    { key: 'none', color: null },
    ...STATION_COLOR_NAMES.map((name) => ({ key: name, color: STATION_COLORS[name] })),
  ];
  return (
    <div role="radiogroup" aria-label={props.label} className="flex flex-wrap items-center gap-1.5">
      {options.map((option) => {
        const checked = props.value === option.color;
        const label = option.key === 'none' ? t('manage:stations.noColor') : t(`manage:stations.colors.${option.key}`);
        return (
          <label
            key={option.key}
            title={label}
            className={cn(
              'relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full pointer-coarse:h-9 pointer-coarse:w-9',
              'has-focus-visible:ring-2 has-focus-visible:ring-primary has-focus-visible:ring-offset-1 has-focus-visible:ring-offset-base-100',
              checked ? 'ring-2 ring-base-content ring-offset-1 ring-offset-base-100' : '',
              props.disabled ? 'cursor-not-allowed opacity-60' : '',
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={props.name}
              checked={checked}
              disabled={props.disabled}
              aria-label={label}
              onChange={() => props.onChange(option.color)}
            />
            <StationDot color={option.color} className="h-5 w-5 pointer-coarse:h-6 pointer-coarse:w-6" />
          </label>
        );
      })}
    </div>
  );
}

function DeleteStationModal(props: { station: StationDto; onApprove: () => Promise<void> }) {
  const { t } = useTranslation(['manage', 'entity']);
  const modalContext = useContext(ModalContext);
  const [deleting, setDeleting] = useState(false);
  const { station } = props;
  return (
    <div className="flex flex-col space-y-4">
      <div className="text-2xl font-bold">{t('manage:stations.deleteTitle')}</div>
      <div className="max-w-xl">
        <p>{t('manage:stations.deleteQuestion', { name: station.name })}</p>
        <p className="mt-2 font-bold">
          {station.groupCount > 0 ? t('manage:stations.deleteGroups', { count: station.groupCount }) : t('manage:stations.deleteNoGroups')}
        </p>
      </div>
      <div className="flex flex-row justify-end space-x-4">
        <Button disabled={deleting} variant="outline" onClick={() => modalContext.closeModal()}>
          {t('entity:abort')}
        </Button>
        <Button
          disabled={deleting}
          variant="error"
          onClick={async () => {
            setDeleting(true);
            try {
              await props.onApprove();
              modalContext.closeModal();
            } finally {
              setDeleting(false);
            }
          }}
        >
          {deleting ? <Loading size="sm" /> : null}
          {t('entity:delete')}
        </Button>
      </div>
    </div>
  );
}

function StationRow(props: {
  station: StationDto;
  index: number;
  count: number;
  busy: boolean;
  canEdit: boolean;
  onUpdate: (station: StationDto, patch: StationUpdateInput) => Promise<boolean>;
  onDelete: (station: StationDto) => void;
}) {
  const { t } = useTranslation(['manage']);
  const { station, index, count, busy, canEdit } = props;
  // The row is keyed by id and name, so a renamed station starts with its saved name.
  const [name, setName] = useState(station.name);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: station.id, disabled: busy || !canEdit });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 };

  const commitName = async () => {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed === station.name) {
      setName(station.name);
      return;
    }
    if (!(await props.onUpdate(station, { name: trimmed }))) setName(station.name);
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-base-300/60 bg-base-100 p-2"
    >
      {canEdit && (
        <button
          type="button"
          className="cursor-grab touch-none p-1 text-base-content/60"
          aria-label={`${t('manage:stations.dragToReorder')}: ${station.name}`}
          {...attributes}
          {...listeners}
        >
          <FaGripVertical aria-hidden />
        </button>
      )}
      <div className={canEdit ? 'min-w-0' : 'col-span-2 min-w-0'}>
        <Input
          inputSize="sm"
          value={name}
          maxLength={MAX_STATION_NAME_LENGTH}
          autoComplete="off"
          readOnly={!canEdit}
          aria-label={t('manage:stations.name')}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => void commitName()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') setName(station.name);
          }}
        />
      </div>
      <div className="flex items-center gap-1">
        <Badge size="sm" variant="ghost" className="whitespace-nowrap">
          {t('manage:stations.groupCount', { count: station.groupCount })}
        </Badge>
        {canEdit && (
          <div className="flex gap-1">
            <Button
              type="button"
              variant="ghost"
              shape="square"
              size="sm"
              disabled={busy || index === 0}
              onClick={() => void props.onUpdate(station, { sortOrder: index - 1 })}
              aria-label={t('manage:stations.moveUp', { name: station.name })}
            >
              <FaArrowUp aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              shape="square"
              size="sm"
              disabled={busy || index === count - 1}
              onClick={() => void props.onUpdate(station, { sortOrder: index + 1 })}
              aria-label={t('manage:stations.moveDown', { name: station.name })}
            >
              <FaArrowDown aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              shape="square"
              size="sm"
              className="text-error"
              disabled={busy}
              onClick={() => props.onDelete(station)}
              aria-label={t('manage:stations.delete', { name: station.name })}
            >
              <FaTrashAlt aria-hidden />
            </Button>
          </div>
        )}
      </div>
      <div className="col-start-2 col-end-4">
        <ColorPicker
          name={`station-color-${station.id}`}
          label={t('manage:stations.colorOf', { name: station.name })}
          value={stationColorName(station.color) ? station.color : null}
          disabled={busy || !canEdit}
          onChange={(color) => void props.onUpdate(station, { color: color as StationUpdateInput['color'] })}
        />
      </div>
    </li>
  );
}

const ManageStationsPage: NextPageWithPullToRefresh = () => {
  const router = useRouter();
  const workspaceId = router.query.workspaceId as string | undefined;
  const { t } = useTranslation(['manage']);
  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const canEdit = userContext.isUserPermitted(Role.MANAGER);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [stations, setStations] = useState<StationDto[]>([]);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setStations(await getStations(workspaceId));
    } catch (error) {
      alertApiV1Error(error, t('manage:stations.errors.load'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  ManageStationsPage.pullToRefresh = () => {
    void load();
  };

  /** Every change is saved right away; afterwards the list comes from the server (positions of all stations may change). */
  const run = useCallback(
    async (action: () => Promise<unknown>, errorMessage: string, successMessage?: string): Promise<boolean> => {
      if (!workspaceId) return false;
      setBusy(true);
      try {
        await action();
        if (successMessage) alertService.success(successMessage);
        return true;
      } catch (error) {
        alertApiV1Error(error, errorMessage);
        return false;
      } finally {
        await load();
        setBusy(false);
      }
    },
    [workspaceId, load],
  );

  const handleCreate = async () => {
    const name = newName.trim();
    if (!workspaceId || name === '') return;
    const created = await run(
      () => createStation(workspaceId, { name, color: newColor as StationUpdateInput['color'] }),
      t('manage:stations.errors.save'),
      t('manage:stations.created'),
    );
    if (created) {
      setNewName('');
      setNewColor(null);
    }
  };

  const handleUpdate = (station: StationDto, patch: StationUpdateInput) =>
    run(
      () => updateStation(workspaceId!, station.id, patch),
      t('manage:stations.errors.save'),
      patch.sortOrder === undefined ? t('manage:stations.saved') : undefined,
    );

  const handleDelete = (station: StationDto) =>
    modalContext.openModal(
      <DeleteStationModal
        station={station}
        onApprove={async () => {
          await run(() => deleteStation(workspaceId!, station.id), t('manage:stations.errors.delete'), t('manage:stations.deleted'));
        }}
      />,
    );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = stations.findIndex((station) => station.id === active.id);
    const to = stations.findIndex((station) => station.id === over.id);
    if (from < 0 || to < 0) return;
    const moved = stations[from]!;
    // Show the new order at once; `run` replaces it with the server's list.
    setStations((previous) => arrayMove(previous, from, to));
    void handleUpdate(moved, { sortOrder: to });
  };

  const limitReached = stations.length >= MAX_STATIONS;

  return (
    <ManageEntityLayout backLink={`/workspaces/${workspaceId}/manage`} title={t('manage:stations.title')}>
      {
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
          <p className="text-sm text-base-content/70">{t('manage:stations.intro')}</p>
          <Card>
            <CardBody>
              {loading ? (
                <div className="flex justify-center p-4">
                  <Loading />
                </div>
              ) : stations.length === 0 ? (
                <div className="p-4 text-center text-sm text-base-content/70">{t('manage:stations.empty')}</div>
              ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={stations.map((station) => station.id)} strategy={verticalListSortingStrategy}>
                    <ul className="flex flex-col gap-2">
                      {stations.map((station, index) => (
                        <StationRow
                          key={`${station.id}:${station.name}`}
                          station={station}
                          index={index}
                          count={stations.length}
                          busy={busy}
                          canEdit={canEdit}
                          onUpdate={handleUpdate}
                          onDelete={handleDelete}
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </DndContext>
              )}
            </CardBody>
          </Card>
          {canEdit && (
            <Card>
              <CardBody>
                <form
                  className="flex flex-wrap items-center gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleCreate();
                  }}
                >
                  <div className="min-w-40 flex-1">
                    <Input
                      value={newName}
                      maxLength={MAX_STATION_NAME_LENGTH}
                      autoComplete="off"
                      disabled={limitReached}
                      aria-label={t('manage:stations.newName')}
                      placeholder={t('manage:stations.newName')}
                      onChange={(event) => setNewName(event.target.value)}
                    />
                  </div>
                  <ColorPicker name="station-color-new" label={t('manage:stations.color')} value={newColor} disabled={limitReached} onChange={setNewColor} />
                  <Button type="submit" variant="primary" disabled={busy || limitReached || newName.trim() === ''}>
                    <FaPlus aria-hidden />
                    {t('manage:stations.add')}
                  </Button>
                </form>
                {limitReached && <p className="text-sm text-base-content/70">{t('manage:stations.limitReached', { count: MAX_STATIONS })}</p>}
              </CardBody>
            </Card>
          )}
        </div>
      }
    </ManageEntityLayout>
  );
};

export default ManageStationsPage;
