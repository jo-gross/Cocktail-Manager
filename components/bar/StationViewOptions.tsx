import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaAngleDown, FaAngleUp } from 'react-icons/fa';
import { StationDot } from '@components/stations/StationChip';
import { Button, Checkbox, FormControl, Label, LabelText, Radio } from '@components/ui';
import type { StationGroupMode } from '@lib/stations/groupDisplay';
import type { StationView } from './useCardGroupDisplay';

const MODES: Array<{ mode: StationGroupMode; labelKey: 'modeAll' | 'modeHighlight' | 'modeOnly' }> = [
  { mode: 'ALL', labelKey: 'modeAll' },
  { mode: 'HIGHLIGHT', labelKey: 'modeHighlight' },
  { mode: 'ONLY', labelKey: 'modeOnly' },
];

/**
 * "Station" block of the view options in the bartender view: the stations of this browser and how their groups are
 * shown. Render it only for bars with stations. The choice is local, so it also works offline. On a bar device it
 * starts from the device's configuration and changes only this tablet's view (`onResetToDevice` brings it back).
 */
export function StationViewOptions({
  stations,
  preference,
  setPreference,
  onResetToDevice,
  customized = false,
}: Pick<StationView, 'stations' | 'preference' | 'setPreference'> & { onResetToDevice?: () => void; customized?: boolean }) {
  const { t } = useTranslation(['manage']);
  const [open, setOpen] = useState(false);
  const chosen = preference.stationIds.filter((id) => stations.some((station) => station.id === id));

  return (
    <div className={`flex flex-col gap-2`}>
      <div className={'flex cursor-pointer flex-row items-center justify-between'} onClick={() => setOpen(!open)}>
        <div className={'font-bold'}>{t('manage:overview.station.title')}</div>
        <div>{open ? <FaAngleUp /> : <FaAngleDown />}</div>
      </div>
      <div className={`flex flex-col gap-2 ${open ? '' : 'hidden'}`}>
        <FormControl>
          <div>{t('manage:overview.station.stations')}</div>
          {stations.map((station) => (
            <Label key={`station-${station.id}`} className="flex-row items-center justify-between">
              <LabelText className="flex min-w-0 items-center gap-2">
                <StationDot color={station.color} />
                <span className="truncate">{station.name}</span>
              </LabelText>
              <Checkbox
                checked={chosen.includes(station.id)}
                onChange={(event) =>
                  setPreference({
                    ...preference,
                    // Keeps the order of the station list and drops ids of deleted stations.
                    stationIds: stations
                      .filter((entry) => (entry.id === station.id ? event.target.checked : chosen.includes(entry.id)))
                      .map((entry) => entry.id),
                  })
                }
              />
            </Label>
          ))}
        </FormControl>
        <FormControl>
          <div>{t('manage:overview.station.groupDisplay')}</div>
          {MODES.map(({ mode, labelKey }) => (
            <Label key={`station-mode-${mode}`} className="flex-row items-center justify-between">
              <LabelText>{t(`manage:overview.station.${labelKey}`)}</LabelText>
              <Radio
                name="station-mode-radio"
                value={mode}
                checked={preference.mode === mode}
                readOnly={true}
                onClick={() => setPreference({ ...preference, mode })}
              />
            </Label>
          ))}
          {preference.mode !== 'ALL' && chosen.length === 0 ? (
            <span className="text-xs text-base-content/70">{t('manage:overview.station.chooseStation')}</span>
          ) : null}
        </FormControl>
        {onResetToDevice ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-base-content/70">
              {customized ? t('manage:overview.station.deviceCustomized') : t('manage:overview.station.deviceDefault')}
            </span>
            {customized ? (
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={onResetToDevice}>
                {t('manage:overview.station.resetToDevice')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
