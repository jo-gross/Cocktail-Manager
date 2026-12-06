import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaTrashAlt } from 'react-icons/fa';
import { fetchOwnBookings } from '@lib/network/devices';
import { deleteStatisticLog } from '@lib/network/statistics';
import { alertApiV1Error } from '@lib/network/apiV1';
import { alertService } from '@lib/alertService';
import { formatTime } from '@lib/DateUtils';
import type { OwnBookingDto } from '@lib/schemas/statistics';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { DeleteConfirmationModal } from '@components/modals/DeleteConfirmationModal';
import { Alert, Button, Loading } from '@components/ui';

/**
 * The bookings of this device in the current bar day (newest first), without names of persons. An operator whose role
 * on the device is MANAGER deletes a wrong booking here after a confirmation (`DELETE statistics/logs/{id}`, like the
 * booking logs); anonymous devices and other operators only see the list.
 */
export function OwnBookingsModal({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation(['devices', 'entity', 'errors']);
  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);
  const [bookings, setBookings] = useState<OwnBookingDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The effective role of the operator (capped by the device), as for "Verwaltung" in the device menu.
  const canDelete = userContext.device?.operator?.role === 'MANAGER';

  const load = useCallback(
    () =>
      fetchOwnBookings(workspaceId)
        .then((items) => {
          setBookings(items);
          setFailed(false);
        })
        .catch((error) => {
          console.error('OwnBookingsModal', error);
          setFailed(true);
        }),
    [workspaceId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const confirmDelete = (booking: OwnBookingDto) =>
    modalContext.openModal(
      <DeleteConfirmationModal
        spelling="DELETE"
        entityName={`${booking.cocktail.name} (${formatTime(new Date(booking.date))})`}
        onApprove={async () => {
          try {
            await deleteStatisticLog(workspaceId, booking.id);
            alertService.success(t('entity:logDeleted'));
          } catch (error) {
            alertApiV1Error(error, t('errors:deleteLog'));
          }
          // Also after a failure (e.g. deleted elsewhere meanwhile): the list shows what the bar has now.
          await load();
        }}
      />,
    );

  return (
    <div className="flex w-full max-w-lg flex-col gap-3">
      {/* Room for the modal's close button (top right). */}
      <div className="pr-10 text-2xl font-bold">{t('devices:bookings.title')}</div>
      {failed ? (
        <Alert variant="error">{t('devices:bookings.error')}</Alert>
      ) : bookings === null ? (
        <Loading />
      ) : bookings.length === 0 ? (
        <p className="text-base-content/70">{t('devices:bookings.empty')}</p>
      ) : (
        <>
          <p className="text-sm text-base-content/70">{t('devices:bookings.count', { count: bookings.length })}</p>
          <ul className="flex max-h-[60vh] flex-col divide-y divide-base-300 overflow-y-auto">
            {bookings.map((booking) => (
              <li key={booking.id} className="flex items-center justify-between gap-3 py-2" data-booking-id={booking.id}>
                <span className="min-w-0">
                  <span className="font-semibold">{booking.cocktail.name}</span>
                  {booking.cocktailCard ? <span className="block truncate text-sm text-base-content/60">{booking.cocktailCard.name}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-sm">{formatTime(new Date(booking.date))}</span>
                  {canDelete ? (
                    <Button
                      type="button"
                      variant="error"
                      size="sm"
                      shape="square"
                      className="min-h-11 min-w-11"
                      aria-label={t('devices:bookings.delete', { name: booking.cocktail.name, time: formatTime(new Date(booking.date)) })}
                      onClick={() => confirmDelete(booking)}
                    >
                      <FaTrashAlt aria-hidden />
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
