/**
 * Limits of operator profiles and sessions (pure, browser-safe; shared by the API schema, the server and the UI).
 * See docs/DEVICES.md "Operators".
 */

/** Technical cap of profiles per bar that are not archived; profiles are no members and count as no seat. */
export const MAX_PROFILES = 200;
export const MAX_PROFILE_NAME_LENGTH = 40;

/** An operator session ends 12 hours after the PIN was entered, whatever the activity. */
export const OPERATOR_MAX_SESSION_MS = 12 * 60 * 60 * 1000;
/** `lastActivityAt` is written at most this often. */
export const OPERATOR_ACTIVITY_INTERVAL_MS = 30 * 1000;
/** The device warns this long before its operator locks for inactivity. */
export const AUTO_LOCK_WARNING_SECONDS = 30;
/** Operator sessions (who was signed in on which device and when) are deleted this long after they started. */
export const OPERATOR_SESSION_RETENTION_DAYS = 90;

/** Why an operator session ended (`DeviceOperatorSession.endReason`). */
export const OPERATOR_END_REASONS = ['LOCK', 'SWITCH', 'TIMEOUT', 'MAX_AGE', 'REVOKED', 'PIN_CHANGED', 'MEMBER_REMOVED'] as const;
export type OperatorEndReason = (typeof OPERATOR_END_REASONS)[number];
