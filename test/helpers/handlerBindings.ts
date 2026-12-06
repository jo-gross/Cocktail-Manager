/**
 * Maps each ResourceApiDoc to its v1 handler export. Used by contract tests and
 * parametrized auth-matrix tests to invoke the correct handler per operation.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import type { ResourceApiDoc } from '@lib/openapi/types';

import * as actions from '@lib/api/v1/actions';
import * as adminTemplates from '@lib/api/v1/adminTemplates';
import * as apiKeys from '@lib/api/v1/apiKeys';
import * as auditLogs from '@lib/api/v1/auditLogs';
import * as calculations from '@lib/api/v1/calculations';
import * as cards from '@lib/api/v1/cards';
import * as cocktails from '@lib/api/v1/cocktails';
import * as devices from '@lib/api/v1/devices';
import * as garnishes from '@lib/api/v1/garnishes';
import * as glasses from '@lib/api/v1/glasses';
import * as guides from '@lib/api/v1/guides';
import * as guestInfo from '@lib/api/v1/guestInfo';
import * as guestMenus from '@lib/api/v1/guestMenus';
import * as ices from '@lib/api/v1/ices';
import * as instance from '@lib/api/v1/instance';
import * as instanceSupport from '@lib/api/v1/instanceSupport';
import * as announcements from '@lib/api/v1/announcements';
import * as ingredients from '@lib/api/v1/ingredients';
import * as joinCodes from '@lib/api/v1/joinCodes';
import * as joinRequests from '@lib/api/v1/joinRequests';
import * as leave from '@lib/api/v1/leave';
import * as me from '@lib/api/v1/me';
import * as onboarding from '@lib/api/v1/onboarding';
import * as profiles from '@lib/api/v1/profiles';
import * as queue from '@lib/api/v1/queue';
import * as ratings from '@lib/api/v1/ratings';
import * as signage from '@lib/api/v1/signage';
import * as stations from '@lib/api/v1/stations';
import * as statistics from '@lib/api/v1/statistics';
import * as statisticsAdvanced from '@lib/api/v1/statisticsAdvanced';
import * as tags from '@lib/api/v1/tags';
import * as templates from '@lib/api/v1/templates';
import * as contentTranslations from '@lib/api/v1/contentTranslations';
import * as translations from '@lib/api/v1/translations';
import * as units from '@lib/api/v1/units';
import * as userSettings from '@lib/api/v1/userSettings';
import * as workspace from '@lib/api/v1/workspace';
import * as workspaceUsers from '@lib/api/v1/workspaceUsers';
import * as entitlements from '@lib/api/v1/entitlements';
import * as events from '@lib/api/v1/events';
import * as portalHandoff from '@lib/api/v1/portalHandoff';

import { actionsCollectionApiDoc, actionsItemApiDoc } from '@lib/schemas/actions';
import { adminTemplatesAccessApiDoc, adminTemplatesCloneApiDoc, adminTemplatesCollectionApiDoc, adminTemplatesItemApiDoc } from '@lib/schemas/adminTemplates';
import { guidesCollectionApiDoc, guidesItemApiDoc } from '@lib/schemas/guides';
import { onboardingApiDoc, onboardingChecklistItemApiDoc, onboardingCompleteApiDoc } from '@lib/schemas/onboarding';
import { templatesApplyApiDoc, templatesCollectionApiDoc, templatesItemsApiDoc } from '@lib/schemas/templates';
import { cocktailGuestInfoApiDoc, guestInfoBulkApiDoc, guestInfoOverviewApiDoc } from '@lib/schemas/guestInfo';
import {
  guestMenusActiveExtrasApiDoc,
  guestMenusCollectionApiDoc,
  guestMenusDraftApiDoc,
  guestMenusDuplicateApiDoc,
  guestMenusExportHtmlApiDoc,
  guestMenusExportPdfApiDoc,
  guestMenusItemApiDoc,
  guestMenusPreviewApiDoc,
  guestMenusPreviewTokenRegenerateApiDoc,
  guestMenusPublishApiDoc,
  guestMenusQrApiDoc,
  guestMenusReorderApiDoc,
  guestMenusTableTentApiDoc,
  guestMenusUnpublishApiDoc,
  guestMenuTemplatesBuiltInApiDoc,
  guestMenuTemplatesCollectionApiDoc,
  guestMenuTemplatesItemApiDoc,
} from '@lib/schemas/guestMenus';
import { apiKeysCollectionApiDoc, apiKeysItemApiDoc } from '@lib/schemas/apiKeys';
import { instanceApiDoc, instanceUsersCollectionApiDoc, instanceWorkspacesCollectionApiDoc, instanceWorkspacesItemApiDoc } from '@lib/schemas/instance';
import { instanceUsersSessionsApiDoc, instanceWorkspacesTransferOwnershipApiDoc } from '@lib/schemas/instanceSupport';
import { announcementsCollectionApiDoc, instanceAnnouncementsApiDoc, workspaceAnnouncementsCollectionApiDoc } from '@lib/schemas/announcements';
import { auditLogsCollectionApiDoc } from '@lib/schemas/auditLogs';
import { workspaceEventsApiDoc } from '@lib/schemas/events';
import { instanceDefaultEntitlementsApiDoc, instanceWorkspaceEntitlementsApiDoc, workspaceEntitlementApiDoc } from '@lib/schemas/entitlements';
import {
  calculationGroupsAssignApiDoc,
  calculationGroupsCollectionApiDoc,
  calculationGroupsItemApiDoc,
  calculationsCollectionApiDoc,
  calculationsExportJsonApiDoc,
  calculationsImportJsonApiDoc,
  calculationsItemApiDoc,
} from '@lib/schemas/calculations';
import { cardsArchiveApiDoc, cardsCloneApiDoc, cardsCollectionApiDoc, cardsItemApiDoc, cardsUnarchiveApiDoc } from '@lib/schemas/cards';
import {
  cocktailsArchiveApiDoc,
  cocktailsCheckApiDoc,
  cocktailsCloneApiDoc,
  cocktailsCollectionApiDoc,
  cocktailsExportJsonApiDoc,
  cocktailsExportPdfApiDoc,
  cocktailsImageApiDoc,
  cocktailsImportJsonApiDoc,
  cocktailsItemApiDoc,
  cocktailsUnarchiveApiDoc,
  cocktailsAvailabilityApiDoc,
} from '@lib/schemas/cocktails';
import {
  garnishesCheckApiDoc,
  garnishesCloneApiDoc,
  garnishesCollectionApiDoc,
  garnishesExportJsonApiDoc,
  garnishesImageApiDoc,
  garnishesImportJsonApiDoc,
  garnishesItemApiDoc,
} from '@lib/schemas/garnishes';
import {
  glassesCheckApiDoc,
  glassesCloneApiDoc,
  glassesCollectionApiDoc,
  glassesExportJsonApiDoc,
  glassesImageApiDoc,
  glassesImportJsonApiDoc,
  glassesItemApiDoc,
  glassesReferencesApiDoc,
} from '@lib/schemas/glasses';
import { icesCollectionApiDoc, icesItemApiDoc } from '@lib/schemas/ices';
import {
  ingredientsCheckApiDoc,
  ingredientsCloneApiDoc,
  ingredientsCollectionApiDoc,
  ingredientsExportJsonApiDoc,
  ingredientsImageApiDoc,
  ingredientsImportJsonApiDoc,
  ingredientsItemApiDoc,
  ingredientsReferencesApiDoc,
} from '@lib/schemas/ingredients';
import { joinCodesCollectionApiDoc, joinCodesItemApiDoc } from '@lib/schemas/joinCodes';
import { joinRequestsAcceptApiDoc, joinRequestsCollectionApiDoc, joinRequestsRejectApiDoc } from '@lib/schemas/joinRequests';
import { leaveApiDoc } from '@lib/schemas/leave';
import { portalHandoffApiDoc } from '@lib/schemas/portalHandoff';
import { meApiDoc } from '@lib/schemas/me';
import { queueAddApiDoc, queueCollectionApiDoc, queueItemApiDoc, queueRemoveApiDoc, queueTargetsApiDoc } from '@lib/schemas/queue';
import { ratingsCollectionApiDoc, ratingsItemApiDoc } from '@lib/schemas/ratings';
import { stationsCollectionApiDoc, stationsItemApiDoc } from '@lib/schemas/stations';
import {
  devicePairBrowserApiDoc,
  devicePairingCodeItemApiDoc,
  devicePairingCodesApiDoc,
  devicesCollectionApiDoc,
  devicesItemApiDoc,
  devicesRevokeAllApiDoc,
  devicesUnlockApiDoc,
  devicesRepairApiDoc,
} from '@lib/schemas/devices';
import { ownProfileApiDoc, profileResetPinApiDoc, profilesCollectionApiDoc, profilesItemApiDoc, profileUnlockApiDoc } from '@lib/schemas/profiles';
import {
  signageApiDoc,
  signageGuestMenuSlideItemApiDoc,
  signageGuestMenuSlidesApiDoc,
  signageKeyApiDoc,
  signageSlideImageApiDoc,
  signageSlideItemApiDoc,
  signageSlidesApiDoc,
} from '@lib/schemas/signage';
import {
  statisticsCocktailsAddApiDoc,
  statisticsCocktailsCollectionApiDoc,
  statisticsCocktailsItemApiDoc,
  statisticsLogsCollectionApiDoc,
  statisticsLogsItemApiDoc,
  statisticsOwnBookingsApiDoc,
} from '@lib/schemas/statistics';
import {
  statisticsAdvancedCocktailItemApiDoc,
  statisticsAdvancedCocktailOrdersApiDoc,
  statisticsAdvancedCocktailsAllApiDoc,
  statisticsAdvancedCocktailsApiDoc,
  statisticsAdvancedCompareApiDoc,
  statisticsAdvancedIngredientsApiDoc,
  statisticsAdvancedOverviewApiDoc,
  statisticsAdvancedSetItemApiDoc,
  statisticsAdvancedSetsApiDoc,
  statisticsAdvancedTagsApiDoc,
} from '@lib/schemas/statisticsAdvanced';
import {
  tagCategoriesCollectionApiDoc,
  tagCategoriesDefaultsApiDoc,
  tagCategoriesItemApiDoc,
  tagDefinitionsApiDoc,
  tagsCollectionApiDoc,
} from '@lib/schemas/tags';
import { contentTranslationsApiDoc } from '@lib/schemas/contentTranslations';
import { translationsApiDoc, translationsCollectionApiDoc } from '@lib/schemas/translations';
import { unitConversionsCollectionApiDoc, unitConversionsItemApiDoc, unitsCollectionApiDoc, unitsItemApiDoc } from '@lib/schemas/units';
import { userSettingsApiDoc } from '@lib/schemas/userSettings';
import { workspaceItemApiDoc, workspaceSettingsApiDoc } from '@lib/schemas/workspace';
import { workspaceUsersCollectionApiDoc, workspaceUsersItemApiDoc } from '@lib/schemas/workspaceUsers';

export type ApiHandlerFn = (req: NextApiRequest, res: NextApiResponse) => Promise<unknown> | unknown;

export interface HandlerBinding {
  apiDoc: ResourceApiDoc;
  handler: ApiHandlerFn;
}

export const handlerBindings: HandlerBinding[] = [
  { apiDoc: actionsCollectionApiDoc, handler: actions.collectionHandler },
  { apiDoc: actionsItemApiDoc, handler: actions.itemHandler },
  { apiDoc: adminTemplatesCollectionApiDoc, handler: adminTemplates.collectionHandler },
  { apiDoc: adminTemplatesItemApiDoc, handler: adminTemplates.itemHandler },
  { apiDoc: adminTemplatesCloneApiDoc, handler: adminTemplates.cloneHandler },
  { apiDoc: adminTemplatesAccessApiDoc, handler: adminTemplates.accessHandler },
  { apiDoc: instanceApiDoc, handler: instance.instanceHandler },
  { apiDoc: instanceWorkspacesCollectionApiDoc, handler: instance.workspacesCollectionHandler },
  { apiDoc: instanceWorkspacesItemApiDoc, handler: instance.workspacesItemHandler },
  { apiDoc: instanceUsersCollectionApiDoc, handler: instance.usersCollectionHandler },
  { apiDoc: instanceWorkspacesTransferOwnershipApiDoc, handler: instanceSupport.transferOwnershipHandler },
  { apiDoc: instanceUsersSessionsApiDoc, handler: instanceSupport.userSessionsHandler },
  { apiDoc: instanceAnnouncementsApiDoc, handler: announcements.instanceAnnouncementsHandler },
  { apiDoc: announcementsCollectionApiDoc, handler: announcements.collectionHandler },
  { apiDoc: workspaceAnnouncementsCollectionApiDoc, handler: announcements.workspaceCollectionHandler },
  { apiDoc: apiKeysCollectionApiDoc, handler: apiKeys.collectionHandler },
  { apiDoc: apiKeysItemApiDoc, handler: apiKeys.itemHandler },
  { apiDoc: auditLogsCollectionApiDoc, handler: auditLogs.collectionHandler },
  { apiDoc: instanceDefaultEntitlementsApiDoc, handler: entitlements.instanceDefaultHandler },
  { apiDoc: instanceWorkspaceEntitlementsApiDoc, handler: entitlements.instanceWorkspaceHandler },
  { apiDoc: workspaceEntitlementApiDoc, handler: entitlements.workspaceHandler },
  { apiDoc: portalHandoffApiDoc, handler: portalHandoff.handoffHandler },
  { apiDoc: calculationsCollectionApiDoc, handler: calculations.collectionHandler },
  { apiDoc: calculationsItemApiDoc, handler: calculations.itemHandler },
  { apiDoc: calculationGroupsCollectionApiDoc, handler: calculations.groupsCollectionHandler },
  { apiDoc: calculationGroupsItemApiDoc, handler: calculations.groupsItemHandler },
  { apiDoc: calculationGroupsAssignApiDoc, handler: calculations.groupsAssignHandler },
  { apiDoc: calculationsExportJsonApiDoc, handler: calculations.exportJsonHandler },
  { apiDoc: calculationsImportJsonApiDoc, handler: calculations.importJsonHandler },
  { apiDoc: cardsCollectionApiDoc, handler: cards.collectionHandler },
  { apiDoc: cardsItemApiDoc, handler: cards.itemHandler },
  { apiDoc: cardsArchiveApiDoc, handler: cards.archiveHandler },
  { apiDoc: cardsUnarchiveApiDoc, handler: cards.unarchiveHandler },
  { apiDoc: cardsCloneApiDoc, handler: cards.cloneHandler },
  { apiDoc: cocktailsCollectionApiDoc, handler: cocktails.collectionHandler },
  { apiDoc: cocktailsItemApiDoc, handler: cocktails.itemHandler },
  { apiDoc: cocktailsCheckApiDoc, handler: cocktails.checkHandler },
  { apiDoc: cocktailsImageApiDoc, handler: cocktails.imageHandler },
  { apiDoc: cocktailsCloneApiDoc, handler: cocktails.cloneHandler },
  { apiDoc: cocktailsArchiveApiDoc, handler: cocktails.archiveHandler },
  { apiDoc: cocktailsUnarchiveApiDoc, handler: cocktails.unarchiveHandler },
  { apiDoc: cocktailsAvailabilityApiDoc, handler: cocktails.availabilityHandler },
  { apiDoc: cocktailsExportJsonApiDoc, handler: cocktails.exportJsonHandler },
  { apiDoc: cocktailsExportPdfApiDoc, handler: cocktails.exportPdfHandler },
  { apiDoc: cocktailsImportJsonApiDoc, handler: cocktails.importJsonHandler },
  { apiDoc: garnishesCollectionApiDoc, handler: garnishes.collectionHandler },
  { apiDoc: garnishesItemApiDoc, handler: garnishes.itemHandler },
  { apiDoc: garnishesCheckApiDoc, handler: garnishes.checkHandler },
  { apiDoc: garnishesCloneApiDoc, handler: garnishes.cloneHandler },
  { apiDoc: garnishesExportJsonApiDoc, handler: garnishes.exportJsonHandler },
  { apiDoc: garnishesImportJsonApiDoc, handler: garnishes.importJsonHandler },
  { apiDoc: garnishesImageApiDoc, handler: garnishes.imageHandler },
  { apiDoc: glassesCollectionApiDoc, handler: glasses.collectionHandler },
  { apiDoc: glassesItemApiDoc, handler: glasses.itemHandler },
  { apiDoc: glassesCheckApiDoc, handler: glasses.checkHandler },
  { apiDoc: glassesCloneApiDoc, handler: glasses.cloneHandler },
  { apiDoc: glassesReferencesApiDoc, handler: glasses.referencesHandler },
  { apiDoc: glassesExportJsonApiDoc, handler: glasses.exportJsonHandler },
  { apiDoc: glassesImportJsonApiDoc, handler: glasses.importJsonHandler },
  { apiDoc: glassesImageApiDoc, handler: glasses.imageHandler },
  { apiDoc: icesCollectionApiDoc, handler: ices.collectionHandler },
  { apiDoc: icesItemApiDoc, handler: ices.itemHandler },
  { apiDoc: ingredientsCollectionApiDoc, handler: ingredients.collectionHandler },
  { apiDoc: ingredientsItemApiDoc, handler: ingredients.itemHandler },
  { apiDoc: ingredientsCheckApiDoc, handler: ingredients.checkHandler },
  { apiDoc: ingredientsCloneApiDoc, handler: ingredients.cloneHandler },
  { apiDoc: ingredientsReferencesApiDoc, handler: ingredients.referencesHandler },
  { apiDoc: ingredientsExportJsonApiDoc, handler: ingredients.exportJsonHandler },
  { apiDoc: ingredientsImportJsonApiDoc, handler: ingredients.importJsonHandler },
  { apiDoc: ingredientsImageApiDoc, handler: ingredients.imageHandler },
  { apiDoc: joinCodesCollectionApiDoc, handler: joinCodes.collectionHandler },
  { apiDoc: joinCodesItemApiDoc, handler: joinCodes.itemHandler },
  { apiDoc: joinRequestsCollectionApiDoc, handler: joinRequests.collectionHandler },
  { apiDoc: joinRequestsAcceptApiDoc, handler: joinRequests.acceptHandler },
  { apiDoc: joinRequestsRejectApiDoc, handler: joinRequests.rejectHandler },
  { apiDoc: leaveApiDoc, handler: leave.leaveHandler },
  { apiDoc: meApiDoc, handler: me.meHandler },
  { apiDoc: userSettingsApiDoc, handler: userSettings.userSettingsHandler },
  { apiDoc: guidesCollectionApiDoc, handler: guides.collectionHandler },
  { apiDoc: guidesItemApiDoc, handler: guides.itemHandler },
  { apiDoc: onboardingApiDoc, handler: onboarding.onboardingHandler },
  { apiDoc: onboardingCompleteApiDoc, handler: onboarding.completeHandler },
  { apiDoc: onboardingChecklistItemApiDoc, handler: onboarding.checklistItemHandler },
  { apiDoc: templatesCollectionApiDoc, handler: templates.collectionHandler },
  { apiDoc: templatesItemsApiDoc, handler: templates.itemsHandler },
  { apiDoc: templatesApplyApiDoc, handler: templates.applyHandler },
  { apiDoc: queueCollectionApiDoc, handler: queue.collectionHandler },
  { apiDoc: queueAddApiDoc, handler: queue.addHandler },
  { apiDoc: queueTargetsApiDoc, handler: queue.targetsHandler },
  { apiDoc: queueRemoveApiDoc, handler: queue.removeHandler },
  { apiDoc: queueItemApiDoc, handler: queue.itemHandler },
  { apiDoc: workspaceEventsApiDoc, handler: events.workspaceEventsHandler },
  { apiDoc: ratingsCollectionApiDoc, handler: ratings.collectionHandler },
  { apiDoc: ratingsItemApiDoc, handler: ratings.itemHandler },
  { apiDoc: signageApiDoc, handler: signage.signageHandler },
  { apiDoc: signageSlidesApiDoc, handler: signage.slidesHandler },
  { apiDoc: signageSlideItemApiDoc, handler: signage.slideItemHandler },
  { apiDoc: signageSlideImageApiDoc, handler: signage.slideImageHandler },
  { apiDoc: signageGuestMenuSlidesApiDoc, handler: signage.guestMenuSlidesHandler },
  { apiDoc: signageGuestMenuSlideItemApiDoc, handler: signage.guestMenuSlideItemHandler },
  { apiDoc: signageKeyApiDoc, handler: signage.signageKeyHandler },
  { apiDoc: stationsCollectionApiDoc, handler: stations.collectionHandler },
  { apiDoc: stationsItemApiDoc, handler: stations.itemHandler },
  { apiDoc: devicesCollectionApiDoc, handler: devices.collectionHandler },
  { apiDoc: devicesItemApiDoc, handler: devices.itemHandler },
  { apiDoc: devicesUnlockApiDoc, handler: devices.unlockHandler },
  { apiDoc: devicesRepairApiDoc, handler: devices.repairCodeHandler },
  { apiDoc: devicesRevokeAllApiDoc, handler: devices.revokeAllHandler },
  { apiDoc: devicePairingCodesApiDoc, handler: devices.pairingCodesHandler },
  { apiDoc: devicePairingCodeItemApiDoc, handler: devices.pairingCodeItemHandler },
  { apiDoc: devicePairBrowserApiDoc, handler: devices.pairBrowserHandler },
  { apiDoc: profilesCollectionApiDoc, handler: profiles.collectionHandler },
  { apiDoc: profilesItemApiDoc, handler: profiles.itemHandler },
  { apiDoc: profileResetPinApiDoc, handler: profiles.resetPinHandler },
  { apiDoc: profileUnlockApiDoc, handler: profiles.unlockHandler },
  { apiDoc: ownProfileApiDoc, handler: profiles.ownProfileHandler },
  { apiDoc: statisticsCocktailsCollectionApiDoc, handler: statistics.cocktailsCollectionHandler },
  { apiDoc: statisticsCocktailsAddApiDoc, handler: statistics.cocktailsAddHandler },
  { apiDoc: statisticsOwnBookingsApiDoc, handler: statistics.ownBookingsHandler },
  { apiDoc: statisticsCocktailsItemApiDoc, handler: statistics.cocktailsItemHandler },
  { apiDoc: statisticsLogsCollectionApiDoc, handler: statistics.logsCollectionHandler },
  { apiDoc: statisticsLogsItemApiDoc, handler: statistics.logsItemHandler },
  { apiDoc: statisticsAdvancedOverviewApiDoc, handler: statisticsAdvanced.overviewHandler },
  { apiDoc: statisticsAdvancedCocktailsApiDoc, handler: statisticsAdvanced.cocktailsHandler },
  { apiDoc: statisticsAdvancedCocktailsAllApiDoc, handler: statisticsAdvanced.cocktailsAllHandler },
  { apiDoc: statisticsAdvancedCocktailItemApiDoc, handler: statisticsAdvanced.cocktailItemHandler },
  { apiDoc: statisticsAdvancedCocktailOrdersApiDoc, handler: statisticsAdvanced.cocktailOrdersHandler },
  { apiDoc: statisticsAdvancedIngredientsApiDoc, handler: statisticsAdvanced.ingredientsHandler },
  { apiDoc: statisticsAdvancedTagsApiDoc, handler: statisticsAdvanced.tagsHandler },
  { apiDoc: statisticsAdvancedCompareApiDoc, handler: statisticsAdvanced.compareHandler },
  { apiDoc: statisticsAdvancedSetsApiDoc, handler: statisticsAdvanced.setsHandler },
  { apiDoc: statisticsAdvancedSetItemApiDoc, handler: statisticsAdvanced.setItemHandler },
  { apiDoc: tagsCollectionApiDoc, handler: tags.collectionHandler },
  { apiDoc: tagCategoriesCollectionApiDoc, handler: tags.categoriesCollectionHandler },
  { apiDoc: tagCategoriesItemApiDoc, handler: tags.categoriesItemHandler },
  { apiDoc: tagCategoriesDefaultsApiDoc, handler: tags.categoriesDefaultsHandler },
  { apiDoc: tagDefinitionsApiDoc, handler: tags.definitionsHandler },
  { apiDoc: contentTranslationsApiDoc, handler: contentTranslations.contentTranslationsHandler },
  { apiDoc: translationsCollectionApiDoc, handler: translations.translationsCollectionHandler },
  { apiDoc: translationsApiDoc, handler: translations.translationHandler },
  { apiDoc: cocktailGuestInfoApiDoc, handler: guestInfo.cocktailGuestInfoHandler },
  { apiDoc: guestInfoOverviewApiDoc, handler: guestInfo.overviewHandler },
  { apiDoc: guestInfoBulkApiDoc, handler: guestInfo.bulkHandler },
  { apiDoc: guestMenusCollectionApiDoc, handler: guestMenus.collectionHandler },
  { apiDoc: guestMenusReorderApiDoc, handler: guestMenus.reorderHandler },
  { apiDoc: guestMenusItemApiDoc, handler: guestMenus.itemHandler },
  { apiDoc: guestMenusDraftApiDoc, handler: guestMenus.draftHandler },
  { apiDoc: guestMenusPublishApiDoc, handler: guestMenus.publishHandler },
  { apiDoc: guestMenusUnpublishApiDoc, handler: guestMenus.unpublishHandler },
  { apiDoc: guestMenusDuplicateApiDoc, handler: guestMenus.duplicateHandler },
  { apiDoc: guestMenusPreviewApiDoc, handler: guestMenus.previewHandler },
  { apiDoc: guestMenusPreviewTokenRegenerateApiDoc, handler: guestMenus.previewTokenRegenerateHandler },
  { apiDoc: guestMenusQrApiDoc, handler: guestMenus.qrHandler },
  { apiDoc: guestMenusExportPdfApiDoc, handler: guestMenus.exportPdfHandler },
  { apiDoc: guestMenusExportHtmlApiDoc, handler: guestMenus.exportHtmlHandler },
  { apiDoc: guestMenusTableTentApiDoc, handler: guestMenus.tableTentHandler },
  { apiDoc: guestMenusActiveExtrasApiDoc, handler: guestMenus.activeExtrasHandler },
  { apiDoc: guestMenuTemplatesCollectionApiDoc, handler: guestMenus.templatesCollectionHandler },
  { apiDoc: guestMenuTemplatesBuiltInApiDoc, handler: guestMenus.templatesBuiltInHandler },
  { apiDoc: guestMenuTemplatesItemApiDoc, handler: guestMenus.templatesItemHandler },
  { apiDoc: unitsCollectionApiDoc, handler: units.collectionHandler },
  { apiDoc: unitsItemApiDoc, handler: units.itemHandler },
  { apiDoc: unitConversionsCollectionApiDoc, handler: units.conversionsCollectionHandler },
  { apiDoc: unitConversionsItemApiDoc, handler: units.conversionsItemHandler },
  { apiDoc: workspaceItemApiDoc, handler: workspace.itemHandler },
  { apiDoc: workspaceSettingsApiDoc, handler: workspace.settingsHandler },
  { apiDoc: workspaceUsersCollectionApiDoc, handler: workspaceUsers.collectionHandler },
  { apiDoc: workspaceUsersItemApiDoc, handler: workspaceUsers.itemHandler },
];

/** Lookup handler binding by basePath. */
export function findHandlerBinding(basePath: string): HandlerBinding | undefined {
  return handlerBindings.find((b) => b.apiDoc.basePath === basePath);
}
