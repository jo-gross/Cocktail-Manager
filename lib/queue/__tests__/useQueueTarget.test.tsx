// @vitest-environment jsdom
/**
 * Where new queue entries of this browser go ("Für", components/queue/useQueueTarget.ts): the default per caller (a
 * device's first station, a person's own station), the choice remembered per workspace and shared by every add button,
 * the fallback when a remembered target is gone, and one request for all buttons of a page.
 */
import React, { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueTargetsDto } from '@lib/schemas/queue';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import { UserContext } from '@lib/context/UserContextProvider';
import { queueTargetKey } from '@lib/queue/target';
import { loadQueueTargets, resetQueueTargetStore } from '@lib/queue/targetStore';
import { useQueueTarget, type QueueTargetState } from '@components/queue/useQueueTarget';

const { getQueueTargets } = vi.hoisted(() => ({ getQueueTargets: vi.fn() }));
vi.mock('@lib/network/queue', () => ({ getQueueTargets }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = 'ws-1';
const TARGETS: QueueTargetsDto = {
  stations: [
    { id: 'st-service', name: 'Service', color: null },
    { id: 'st-tresen', name: 'Tresen', color: null },
  ],
  devices: [
    { id: 'dev-service', name: 'Service' },
    { id: 'dev-t2', name: 'Tresen 2' },
  ],
};

function deviceSession(stationIds: string[]): DeviceSessionDto {
  return {
    device: {
      id: 'dev-service',
      name: 'Service',
      access: 'order',
      baseAccess: 'ORDER',
      requireOperator: false,
      stationIds,
      groupMode: 'ALL',
      allowShowAll: true,
      queueFilter: 'ALL',
      language: null,
      theme: null,
      keepAwake: true,
      expiresAt: '2027-01-01T00:00:00.000Z',
    },
    workspace: { id: WS, name: 'Bar', setupCompletedAt: null, publicSlug: null, settings: {} },
    stations: [],
    plan: { status: 'ACTIVE', devicesIncluded: true },
    operator: null,
    profilesAvailable: false,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  resetQueueTargetStore();
  window.localStorage.clear();
  getQueueTargets.mockReset();
  getQueueTargets.mockResolvedValue(TARGETS);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

/** Renders `count` components using the hook (like the add dialog and the quick buttons) and returns their states. */
async function render(options: { device?: DeviceSessionDto; queueStationId?: string | null; count?: number; reloadOnMount?: boolean }) {
  const states: QueueTargetState[][] = [];
  function Probe({ index }: { index: number }) {
    const state = useQueueTarget(WS, { reloadOnMount: options.reloadOnMount });
    (states[index] ??= []).push(state);
    return null;
  }
  function WithContext({ children }: { children: React.ReactNode }) {
    const defaults = useContext(UserContext);
    return (
      <UserContext.Provider value={{ ...defaults, device: options.device, queueStationId: options.queueStationId ?? null }}>{children}</UserContext.Provider>
    );
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <WithContext>
        {Array.from({ length: options.count ?? 1 }, (_, index) => (
          <Probe key={index} index={index} />
        ))}
      </WithContext>,
    );
  });
  return (index = 0) => states[index]![states[index]!.length - 1]!;
}

describe('useQueueTarget', () => {
  it('a device defaults to its first station, a person to their own station, else no target', async () => {
    const device = await render({ device: deviceSession(['st-service', 'st-tresen']) });
    expect(device().target).toEqual({ kind: 'station', id: 'st-service' });
    expect(device().fields).toEqual({ stationId: 'st-service' });
    expect(device().ownDeviceId).toBe('dev-service');
    act(() => root!.unmount());

    resetQueueTargetStore();
    const person = await render({ queueStationId: 'st-tresen' });
    expect(person().target).toEqual({ kind: 'station', id: 'st-tresen' });
    expect(person().ownDeviceId).toBeNull();
    act(() => root!.unmount());

    resetQueueTargetStore();
    const withoutStation = await render({ device: deviceSession([]) });
    expect(withoutStation().target).toEqual({ kind: 'none' });
    expect(withoutStation().fields).toEqual({ stationId: null });
  });

  it('remembers the choice per workspace, shared by every add button, and loads the targets once', async () => {
    const state = await render({ device: deviceSession(['st-service']), count: 3 });
    expect(getQueueTargets).toHaveBeenCalledTimes(1);

    act(() => state(0).setTarget({ kind: 'device', id: 'dev-t2' }));
    expect(window.localStorage.getItem(queueTargetKey(WS))).toBe('device:dev-t2');
    for (const index of [0, 1, 2]) {
      expect(state(index).target).toEqual({ kind: 'device', id: 'dev-t2' });
      expect(state(index).fields).toEqual({ targetDeviceId: 'dev-t2' });
    }

    // "Alle" is remembered as a choice of its own.
    act(() => state(1).setTarget({ kind: 'none' }));
    expect(state(2).fields).toEqual({ stationId: null });
  });

  it('starts with the remembered choice and falls back to the default when that target is gone', async () => {
    window.localStorage.setItem(queueTargetKey(WS), 'device:dev-t2');
    const state = await render({ device: deviceSession(['st-service']) });
    expect(state().target).toEqual({ kind: 'device', id: 'dev-t2' });

    // Tresen 2 was revoked: the next load no longer lists it.
    getQueueTargets.mockResolvedValue({ ...TARGETS, devices: [TARGETS.devices[0]!] });
    await act(async () => loadQueueTargets(WS, 0));
    expect(state().target).toEqual({ kind: 'station', id: 'st-service' });
    expect(state().fields).toEqual({ stationId: 'st-service' });
  });

  it('offers nothing and sends no target in a bar without stations and active devices', async () => {
    getQueueTargets.mockResolvedValue({ stations: [], devices: [] });
    window.localStorage.setItem(queueTargetKey(WS), 'device:dev-t2');
    const state = await render({ queueStationId: null });
    expect(state().targets).toEqual({ stations: [], devices: [] });
    expect(state().target).toEqual({ kind: 'none' });
    expect(state().fields).toEqual({});
  });

  it('the select loads the targets again when it opens; quick buttons use what is loaded', async () => {
    await render({ queueStationId: null });
    act(() => root!.unmount());
    await render({ queueStationId: null });
    expect(getQueueTargets).toHaveBeenCalledTimes(1);
    act(() => root!.unmount());
    await render({ queueStationId: null, reloadOnMount: true });
    expect(getQueueTargets).toHaveBeenCalledTimes(2);
  });
});
