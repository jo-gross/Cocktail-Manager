// v1 canonical route — thin re-export. Path is defined by this file's location.
export { workspaceEventsHandler as default } from '@lib/api/v1/events';

// The stream stays open; it is not a sized response.
export const config = { api: { responseLimit: false } };
