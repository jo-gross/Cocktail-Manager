import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchOwnBookings } from '@lib/network/devices';
import { formatTime } from '@lib/DateUtils';
import type { OwnBookingDto } from '@lib/schemas/statistics';
import { Alert, Loading } from '@components/ui';

/** The bookings of this device in the current bar day (newest first), without names of persons. */
export function OwnBookingsModal({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation(['devices']);
  const [bookings, setBookings] = useState<OwnBookingDto[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchOwnBookings(workspaceId)
      .then((items) => !cancelled && setBookings(items))
      .catch((error) => {
        console.error('OwnBookingsModal', error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  return (
    <div className="flex w-full max-w-lg flex-col gap-3">
      <div className="text-2xl font-bold">{t('devices:bookings.title')}</div>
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
              <li key={booking.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="font-semibold">{booking.cocktail.name}</span>
                  {booking.cocktailCard ? <span className="block truncate text-sm text-base-content/60">{booking.cocktailCard.name}</span> : null}
                </span>
                <span className="shrink-0 font-mono text-sm">{formatTime(new Date(booking.date))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
