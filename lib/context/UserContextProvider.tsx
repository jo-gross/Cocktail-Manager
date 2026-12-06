import { createContext } from 'react';
import { Role, User, UserSetting } from '@generated/prisma/client';
import type { WorkspaceDto } from '@lib/schemas/workspace';
import type { TranslationsDto } from '@lib/schemas/translations';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import type { AppLocale } from '@lib/i18n/locales';
import { DEFAULT_LOCALE } from '@lib/i18n/locales';
import type { ContentLocales } from '@lib/workspace/workspaceLocaleSettings';
import type { ClientPrincipal, ViewSetting } from '@lib/devices/clientMode';

interface UserContextProps {
  user: (User & { settings: UserSetting[] }) | undefined;
  /**
   * Who uses the app: a signed-in person, or a paired bar device while no person is signed in (docs/DEVICES.md).
   * `undefined` while unknown, `null` for nobody.
   */
  principal: ClientPrincipal | null | undefined;
  /** Device, bar basics, stations and plan of the paired device (device mode only). */
  device: DeviceSessionDto | undefined;
  /**
   * The paired device this browser left with "Gerätemodus verlassen", while no person is signed in: still paired, but
   * out of device mode until the start page continues it (`resumeDevice`). Never set together with `device`.
   */
  pausedDevice: DeviceSessionDto | undefined;
  /**
   * This browser is believed to be a bar device (lib/devices/deviceHint.ts) and the session, or without one the device,
   * is not known yet, or device mode just ended and the start page is loading, or the device is paused: workspace pages
   * wait. Always false in browsers that were never paired.
   */
  devicePending: boolean;
  /**
   * Reloads the device configuration, or ends device mode when the device is gone (revoked, expired). Resolves whether
   * this browser is an active device.
   */
  refreshDevice: () => Promise<boolean>;
  /** The device unpairs itself and device mode ends with a confirmation (not as a revocation). */
  unpairDevice: () => Promise<void>;
  /**
   * "Gerätemodus verlassen": signs the operator out, pauses the device in this browser and shows the start page; the
   * device stays paired. Throws when the operator could not be signed out (device mode goes on then).
   */
  leaveDeviceMode: () => Promise<void>;
  /** Continues the paused device (its bar view follows); resolves `false` when the device is gone meanwhile. */
  resumeDevice: () => Promise<boolean>;
  /** Signs a profile in on this device with its PIN (throws the refusal: wrong PIN, locks). */
  signInOperator: (profileId: string, pin: string, managerOnly?: boolean) => Promise<void>;
  /** The operator of this device signs out; every tab of the device follows. */
  lockOperator: () => Promise<void>;
  /** View settings of the bar view: the person's `UserSetting`s, or those of the device in this browser. */
  viewSettings: ViewSetting[];
  /**
   * The own station of a person in the bar view (the first station of their choice): the default target of new queue
   * entries ("Für", components/queue/useQueueTarget.ts); devices use their own first station.
   */
  queueStationId: string | null;
  setQueueStationId: (stationId: string | null) => void;
  workspace: WorkspaceDto | undefined;
  translations: TranslationsDto;
  /** Content languages of the current workspace (label fallback order); `null` while unknown. */
  contentLocales: ContentLocales | null;
  /** Active UI locale for entity labels (`getTranslation`). Kept in React state so locale changes re-render consumers. */
  uiLocale: AppLocale;

  refreshUser: () => void;
  workspaceRefreshing: boolean;
  refreshWorkspace: () => Promise<void>;

  /** Merge labels for one translation key into local catalog (immediate UI update after save). */
  patchTranslations: (key: string, labels: Record<string, string>) => void;

  isUserPermitted: (role: Role) => boolean;
  getTranslation: (key: string, language?: AppLocale) => string;
  getTranslationOrNull: (key: string, language?: AppLocale) => string | undefined;

  /** Persons: saves a `UserSetting`; devices: keeps the view setting in this browser. */
  updateUserSetting(setting: string, value: string | null): void;
}

export const UserContext = createContext<UserContextProps>({
  user: undefined,
  principal: undefined,
  device: undefined,
  pausedDevice: undefined,
  devicePending: false,
  refreshDevice: async () => false,
  unpairDevice: async () => {},
  leaveDeviceMode: async () => {},
  resumeDevice: async () => false,
  signInOperator: async () => {},
  lockOperator: async () => {},
  viewSettings: [],
  queueStationId: null,
  setQueueStationId: () => {},
  workspace: undefined,
  translations: {},
  contentLocales: null,
  uiLocale: DEFAULT_LOCALE,
  workspaceRefreshing: false,
  refreshUser: () => {},
  refreshWorkspace: async () => {},
  patchTranslations: () => {},
  updateUserSetting: () => {},
  isUserPermitted: () => false,
  getTranslation: () => '',
  getTranslationOrNull: () => '',
});
