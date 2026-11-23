import type { InitOptions } from 'i18next';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from './locales';

import commonDe from '../../locales/de/common.json';
import navDe from '../../locales/de/nav.json';
import authDe from '../../locales/de/auth.json';
import cocktailDe from '../../locales/de/cocktail.json';
import ingredientDe from '../../locales/de/ingredient.json';
import settingsDe from '../../locales/de/settings.json';
import errorsDe from '../../locales/de/errors.json';
import entityDe from '../../locales/de/entity.json';
import importDe from '../../locales/de/import.json';
import orderDe from '../../locales/de/order.json';
import statisticsDe from '../../locales/de/statistics.json';
import monitorDe from '../../locales/de/monitor.json';
import manageDe from '../../locales/de/manage.json';
import guestMenuDe from '../../locales/de/guestMenu.json';
import guestDe from '../../locales/de/guest.json';
import guestInfoDe from '../../locales/de/guestInfo.json';
import translationsDe from '../../locales/de/translations.json';
import toursDe from '../../locales/de/tours.json';
import onboardingDe from '../../locales/de/onboarding.json';
import planDe from '../../locales/de/plan.json';
import devicesDe from '../../locales/de/devices.json';
import profilesDe from '../../locales/de/profiles.json';

import commonEn from '../../locales/en/common.json';
import navEn from '../../locales/en/nav.json';
import authEn from '../../locales/en/auth.json';
import cocktailEn from '../../locales/en/cocktail.json';
import ingredientEn from '../../locales/en/ingredient.json';
import settingsEn from '../../locales/en/settings.json';
import errorsEn from '../../locales/en/errors.json';
import entityEn from '../../locales/en/entity.json';
import importEn from '../../locales/en/import.json';
import orderEn from '../../locales/en/order.json';
import statisticsEn from '../../locales/en/statistics.json';
import monitorEn from '../../locales/en/monitor.json';
import manageEn from '../../locales/en/manage.json';
import guestMenuEn from '../../locales/en/guestMenu.json';
import guestEn from '../../locales/en/guest.json';
import guestInfoEn from '../../locales/en/guestInfo.json';
import translationsEn from '../../locales/en/translations.json';
import toursEn from '../../locales/en/tours.json';
import onboardingEn from '../../locales/en/onboarding.json';
import planEn from '../../locales/en/plan.json';
import devicesEn from '../../locales/en/devices.json';
import profilesEn from '../../locales/en/profiles.json';

export const defaultNS = 'common';

export const namespaces = [
  'common',
  'nav',
  'auth',
  'cocktail',
  'ingredient',
  'settings',
  'errors',
  'entity',
  'import',
  'order',
  'statistics',
  'monitor',
  'manage',
  'guestMenu',
  'guest',
  'guestInfo',
  'translations',
  'tours',
  'onboarding',
  'plan',
  'devices',
  'profiles',
] as const;

export type TranslationNamespace = (typeof namespaces)[number];

export const resources = {
  de: {
    common: commonDe,
    nav: navDe,
    auth: authDe,
    cocktail: cocktailDe,
    ingredient: ingredientDe,
    settings: settingsDe,
    errors: errorsDe,
    entity: entityDe,
    import: importDe,
    order: orderDe,
    statistics: statisticsDe,
    monitor: monitorDe,
    manage: manageDe,
    guestMenu: guestMenuDe,
    guest: guestDe,
    guestInfo: guestInfoDe,
    translations: translationsDe,
    tours: toursDe,
    onboarding: onboardingDe,
    plan: planDe,
    devices: devicesDe,
    profiles: profilesDe,
  },
  en: {
    common: commonEn,
    nav: navEn,
    auth: authEn,
    cocktail: cocktailEn,
    ingredient: ingredientEn,
    settings: settingsEn,
    errors: errorsEn,
    entity: entityEn,
    import: importEn,
    order: orderEn,
    statistics: statisticsEn,
    monitor: monitorEn,
    manage: manageEn,
    guestMenu: guestMenuEn,
    guest: guestEn,
    guestInfo: guestInfoEn,
    translations: translationsEn,
    tours: toursEn,
    onboarding: onboardingEn,
    plan: planEn,
    devices: devicesEn,
    profiles: profilesEn,
  },
} as const;

export const i18nInitOptions: InitOptions = {
  resources,
  lng: DEFAULT_LOCALE,
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  defaultNS,
  ns: [...namespaces],
  interpolation: {
    escapeValue: false,
  },
  returnNull: false,
  react: {
    useSuspense: false,
  },
};
