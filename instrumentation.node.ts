/**
 * Server start (Node.js runtime, see `instrumentation.ts`): on demo instances (`DEMO_MODE=true`)
 * schedules the hourly cleanup of expired demo workspaces; on every instance runs the retention of
 * operator sessions once shortly after the start (later runs follow sign-ins and open event streams).
 *
 * Keep the imports light: this file is bundled separately, and e.g. the template code pulls in
 * jsdom with a native binary webpack cannot bundle (built-in templates sync lazily on first use).
 */
import { isDemoMode } from '@lib/demo/config';
import { startDemoCleanupSchedule } from '@lib/demo/scheduler';

const OPERATOR_RETENTION_START_DELAY_MS = 30 * 1000;

if (isDemoMode()) startDemoCleanupSchedule();

setTimeout(() => {
  void import('@lib/devices/operatorRetention').then(({ pruneOperatorSessionsPeriodically }) => pruneOperatorSessionsPeriodically());
}, OPERATOR_RETENTION_START_DELAY_MS).unref();
