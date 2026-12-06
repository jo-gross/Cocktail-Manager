import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaAngleDown, FaAngleUp } from 'react-icons/fa';
import { FormControl, Label, LabelText, Radio, Toggle } from '@components/ui';
import type { QueueGrouping } from '@lib/queue/view';
import type { QueueViewState } from './useQueueView';

const GROUPING_OPTIONS = [
  { value: 'ALPHABETIC', labelKey: 'nav:groupByCocktailName' },
  { value: 'NONE', labelKey: 'nav:groupNoneChronological' },
  { value: 'ORIGIN', labelKey: 'nav:groupByOrigin' },
] as const satisfies ReadonlyArray<{ value: QueueGrouping; labelKey: string }>;

/** The "Warteschlange" block of the bar view options: grouping and the fast "done" button. */
export function QueueViewOptions({ view, isOffline }: { view: QueueViewState; isOffline: boolean }) {
  const { t } = useTranslation(['nav', 'common', 'settings']);
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={`flex flex-col gap-2`}>
      <div className={'flex cursor-pointer flex-row items-center justify-between'} onClick={() => setExpanded(!expanded)}>
        <div className={'font-bold'}>{t('nav:queue')}</div>
        <div>{expanded ? <FaAngleUp /> : <FaAngleDown />}</div>
      </div>
      <div className={`flex flex-col gap-2 ${expanded ? '' : 'hidden'}`}>
        {isOffline && <span className="text-xs text-warning">{t('common:offlineUnavailable')}</span>}
        <FormControl>
          <div className={`${isOffline ? 'opacity-50' : ''}`}>{t('nav:grouping')}</div>
          <FormControl>
            {GROUPING_OPTIONS.map((option) => (
              <Label key={option.value} className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
                <LabelText>{t(option.labelKey)}</LabelText>
                <Radio
                  name="queue-radio"
                  value={option.value}
                  checked={view.grouping == option.value}
                  readOnly={true}
                  disabled={isOffline}
                  onClick={() => {
                    if (!isOffline) view.setGrouping(option.value);
                  }}
                />
              </Label>
            ))}
          </FormControl>
        </FormControl>
        <FormControl>
          <Label className={`flex-row items-center justify-between ${isOffline ? 'opacity-50' : ''}`}>
            {t('settings:showFastQueueCheck')}
            <Toggle
              checked={view.showFastQueueCheck}
              readOnly={true}
              disabled={isOffline}
              onClick={() => {
                if (!isOffline) view.toggleFastQueueCheck();
              }}
            />
          </Label>
        </FormControl>
      </div>
    </div>
  );
}
