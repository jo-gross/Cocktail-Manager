// @vitest-environment jsdom
/**
 * The inactivity lock of operators in the client (docs/DEVICES.md "Operators"), with fake timers: the warning 30
 * seconds before the lock, one re-check of the device when it starts (its answer does not ask again), the end and its
 * retries while offline, activity of another tab and of this one.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { DeviceOperatorDto, DeviceSessionDto } from '@lib/schemas/devices';
import { useOperatorAutoLock } from '@components/devices/useOperatorAutoLock';

const { reportOperatorActivity } = vi.hoisted(() => ({ reportOperatorActivity: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ reportOperatorActivity }));

const OPERATOR: DeviceOperatorDto = {
  profileId: 'p1',
  name: 'Mia',
  color: '#2d9741',
  role: 'USER',
  attributed: false,
  autoLockSeconds: 300,
  lockInSeconds: 300,
};

/** An answer of `GET /api/device`: every call is a new object, like every answer of the server. */
const answer = (lockInSeconds: number | null): DeviceSessionDto => ({
  device: {
    id: 'dev1',
    name: 'Tresen',
    access: 'bar',
    baseAccess: 'BAR',
    requireOperator: false,
    stationIds: [],
    groupMode: 'ALL',
    allowShowAll: true,
    queueFilter: 'ALL',
    language: null,
    theme: null,
    keepAwake: true,
    expiresAt: '2027-01-01T00:00:00.000Z',
  },
  workspace: { id: 'ws1', name: 'Bar', setupCompletedAt: null, publicSlug: null, settings: {} },
  stations: [],
  plan: { status: 'ACTIVE', devicesIncluded: true },
  operator: lockInSeconds === null ? null : { ...OPERATOR, lockInSeconds },
  profilesAvailable: true,
});

function Harness({ session, refresh }: { session: DeviceSessionDto; refresh: () => Promise<boolean> }) {
  const { secondsLeft } = useOperatorAutoLock(session, refresh);
  return <output data-left={secondsLeft === null ? 'none' : Math.ceil(secondsLeft)} />;
}

let container: HTMLDivElement;
let root: Root;
let refresh: Mock<() => Promise<boolean>>;

const show = (session: DeviceSessionDto) => act(async () => root.render(<Harness session={session} refresh={refresh} />));
const advance = (seconds: number) => act(async () => void (await vi.advanceTimersByTimeAsync(seconds * 1000)));
const left = () => container.querySelector('output')?.getAttribute('data-left');
const interact = (type: string) => act(async () => void window.dispatchEvent(new Event(type)));

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-23T20:00:00.000Z'));
  // A check that reaches nobody (offline) or answers later: the tests hand over the answers themselves.
  refresh = vi.fn(async () => true);
  reportOperatorActivity.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('useOperatorAutoLock', () => {
  it('warns 30 seconds before, checks the device once, and asks again at the end', async () => {
    await show(answer(300));
    await advance(269);
    expect(left()).toBe('none');
    expect(refresh).not.toHaveBeenCalled();

    await advance(1);
    expect(left()).toBe('30');
    expect(refresh).toHaveBeenCalledTimes(1);

    // The answer of that check: nobody was active (the server rounds down, so the lock seems a moment earlier). The
    // warning stays without flickering, and the device is not asked again for every answer.
    await show(answer(29));
    expect(left()).toBe('30');
    await advance(10);
    expect(left()).toBe('19');
    expect(refresh).toHaveBeenCalledTimes(1);

    // A second after the end the server is asked; it ended the session, so the warning goes.
    await advance(19);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    await show(answer(null));
    expect(left()).toBe('none');
    await advance(600);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('starts over when another tab of the device was active', async () => {
    await show(answer(300));
    await advance(270);
    expect(left()).toBe('30');

    await show(answer(250));
    expect(left()).toBe('none');
    await advance(219);
    expect(left()).toBe('none');
    await advance(1);
    expect(left()).toBe('30');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('asks again every 15 seconds while the device cannot be reached at the end', async () => {
    await show(answer(40));
    await advance(10);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(31);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(left()).toBe('0');
    await advance(15);
    expect(refresh).toHaveBeenCalledTimes(3);
    await advance(15);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('warns at once when the page loads within the last 30 seconds', async () => {
    await show(answer(10));
    await advance(0);
    expect(left()).toBe('10');
    expect(refresh).not.toHaveBeenCalled();
    await advance(11);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reports interaction at most every 30 seconds; activity ends the warning', async () => {
    reportOperatorActivity.mockResolvedValue({ operator: OPERATOR });
    await show(answer(300));
    await interact('pointerdown');
    expect(reportOperatorActivity).toHaveBeenCalledTimes(1);
    await interact('keydown');
    await advance(10);
    await interact('pointerdown');
    expect(reportOperatorActivity).toHaveBeenCalledTimes(1);
    // The trailing report, 30 seconds after the first.
    await advance(20);
    expect(reportOperatorActivity).toHaveBeenCalledTimes(2);

    // Without interaction for the lock time minus 30 seconds the warning shows; touching keeps working.
    await advance(270);
    expect(left()).toBe('30');
    await interact('touchstart');
    expect(reportOperatorActivity).toHaveBeenCalledTimes(3);
    expect(left()).toBe('none');
    await advance(269);
    expect(left()).toBe('none');
  });

  it('reloads the device when the activity report says the operator is over', async () => {
    reportOperatorActivity.mockResolvedValue({ operator: null });
    await show(answer(300));
    await interact('pointerdown');
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
