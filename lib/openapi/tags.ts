/**
 * OpenAPI tag names, root `tags` metadata and `x-tagGroups` for docs navigation.
 *
 * Sidebar shape (two levels from the spec + operations):
 *   Cocktails          ← x-tagGroup.name
 *     Core             ← tag x-displayName
 *       [GET] List …
 */

/** Tag strings referenced from ResourceApiDoc.operations.*.tags */
export const ApiTags = {
  workspaceCore: 'Workspace / Core',
  workspaceSettings: 'Workspace / Settings',
  workspaceApiKeys: 'Workspace / API keys',
  workspaceJoinCodes: 'Workspace / Join codes',
  workspaceMembership: 'Workspace / Membership',
  workspacePlan: 'Workspace / Plan',
  workspaceUsersCore: 'Workspace Users / Core',
  auditLogsCore: 'Audit Logs / Core',

  cocktailsCore: 'Cocktails / Core',
  cocktailsStepActions: 'Cocktails / Step actions',
  cocktailsLifecycle: 'Cocktails / Lifecycle',
  cocktailsImportExport: 'Cocktails / Import & export',
  cocktailsMedia: 'Cocktails / Media',

  ingredientsCore: 'Ingredients / Core',
  ingredientsLifecycle: 'Ingredients / Lifecycle',
  ingredientsImportExport: 'Ingredients / Import & export',
  ingredientsMedia: 'Ingredients / Media',
  ingredientsReferences: 'Ingredients / References',

  garnishesCore: 'Garnishes / Core',
  garnishesLifecycle: 'Garnishes / Lifecycle',
  garnishesImportExport: 'Garnishes / Import & export',
  garnishesMedia: 'Garnishes / Media',

  guestInfoCore: 'Guest Info / Core',

  glassesCore: 'Glasses / Core',
  glassesLifecycle: 'Glasses / Lifecycle',
  glassesImportExport: 'Glasses / Import & export',
  glassesMedia: 'Glasses / Media',
  glassesReferences: 'Glasses / References',

  iceCore: 'Ice / Core',
  tagsCore: 'Tags / Core',
  tagsMetadata: 'Tags / Metadata',
  contentTranslations: 'Translations / Content',

  unitsCore: 'Units / Core',
  unitsConversions: 'Units / Conversions',

  cardsCore: 'Cards / Core',
  cardsLifecycle: 'Cards / Lifecycle',
  stationsCore: 'Stations / Core',
  devicesCore: 'Devices / Core',
  devicesProfiles: 'Devices / Profiles',

  guestMenusCore: 'Guest Menus / Core',
  guestMenusContent: 'Guest Menus / Content',
  guestMenusTemplates: 'Guest Menus / Templates',

  calculationsCore: 'Calculations / Core',
  calculationsGroups: 'Calculations / Groups',
  calculationsImportExport: 'Calculations / Import & export',

  monitorConfiguration: 'Monitor / Configuration',
  monitorSlides: 'Monitor / Slides',

  queueCore: 'Queue / Core',
  eventsStream: 'Events / Stream',
  statisticsLogging: 'Statistics / Logging',
  statisticsAdvanced: 'Statistics / Advanced',
  ratingsCore: 'Ratings / Core',

  userSettings: 'User / Settings',
  userGuides: 'User / Guides',
  userAnnouncements: 'User / Announcements',

  templatesCore: 'Templates / Core',
  onboardingCore: 'Onboarding / Core',
  adminTemplates: 'Admin / Templates',
  instanceCore: 'Instance / Core',
  instanceWorkspaces: 'Instance / Workspaces',
  instanceUsers: 'Instance / Users',
  instanceAnnouncements: 'Instance / Announcements',
  instanceEntitlements: 'Instance / Entitlements',
} as const;

export type ApiTagName = (typeof ApiTags)[keyof typeof ApiTags];

type OpenApiTagObject = {
  name: ApiTagName;
  description: string;
  'x-displayName'?: string;
  'x-position'?: number;
};

function subTag(displayName: string, description: string, position: number): Pick<OpenApiTagObject, 'x-displayName' | 'x-position' | 'description'> {
  return { description, 'x-displayName': displayName, 'x-position': position };
}

/** Root-level `tags` array — documents every tag and controls sidebar order. */
export const OPENAPI_TAGS: OpenApiTagObject[] = [
  { name: ApiTags.workspaceCore, ...subTag('Core', 'Workspace identity and lifecycle.', 1) },
  { name: ApiTags.workspaceSettings, ...subTag('Settings', 'Workspace settings and translations.', 2) },
  { name: ApiTags.workspaceApiKeys, ...subTag('API keys', 'Create, list and revoke workspace API keys.', 3) },
  { name: ApiTags.workspaceJoinCodes, ...subTag('Join codes', 'Invite codes for joining a workspace.', 4) },
  { name: ApiTags.workspaceMembership, ...subTag('Membership', 'Join requests and leaving a workspace.', 5) },
  { name: ApiTags.workspacePlan, ...subTag('Plan', 'Plan, limits and usage of a hosted workspace (ENTITLEMENTS_MODE=managed).', 6) },
  { name: ApiTags.workspaceUsersCore, ...subTag('Core', 'Workspace member list and roles.', 1) },
  { name: ApiTags.auditLogsCore, ...subTag('Core', 'Audit log entries.', 1) },

  { name: ApiTags.cocktailsCore, ...subTag('Core', 'List, create, read, update and delete cocktail recipes.', 1) },
  { name: ApiTags.cocktailsStepActions, ...subTag('Step actions', 'Cocktail-recipe step actions (SHAKE, STIR, …).', 2) },
  { name: ApiTags.cocktailsLifecycle, ...subTag('Lifecycle', 'Clone, archive and unarchive cocktails.', 3) },
  { name: ApiTags.cocktailsImportExport, ...subTag('Import & export', 'JSON/PDF export and JSON import for cocktails.', 4) },
  { name: ApiTags.cocktailsMedia, ...subTag('Media', 'Cocktail image bytes.', 5) },

  { name: ApiTags.ingredientsCore, ...subTag('Core', 'List, create, read, update and delete ingredients.', 1) },
  { name: ApiTags.ingredientsLifecycle, ...subTag('Lifecycle', 'Clone ingredients.', 2) },
  { name: ApiTags.ingredientsImportExport, ...subTag('Import & export', 'JSON export and import for ingredients.', 3) },
  { name: ApiTags.ingredientsMedia, ...subTag('Media', 'Ingredient image bytes.', 4) },
  { name: ApiTags.ingredientsReferences, ...subTag('References', 'Cocktails that reference an ingredient.', 5) },

  { name: ApiTags.garnishesCore, ...subTag('Core', 'List, create, read, update and delete garnishes.', 1) },
  { name: ApiTags.garnishesLifecycle, ...subTag('Lifecycle', 'Clone garnishes.', 2) },
  { name: ApiTags.garnishesImportExport, ...subTag('Import & export', 'JSON export and import for garnishes.', 3) },
  { name: ApiTags.garnishesMedia, ...subTag('Media', 'Garnish image bytes.', 4) },

  { name: ApiTags.guestInfoCore, ...subTag('Core', 'Allergens, additives and alcohol content for guests.', 1) },

  { name: ApiTags.glassesCore, ...subTag('Core', 'List, create, read, update and delete glasses.', 1) },
  { name: ApiTags.glassesLifecycle, ...subTag('Lifecycle', 'Clone glasses.', 2) },
  { name: ApiTags.glassesImportExport, ...subTag('Import & export', 'JSON export and import for glasses.', 3) },
  { name: ApiTags.glassesMedia, ...subTag('Media', 'Glass image bytes.', 4) },
  { name: ApiTags.glassesReferences, ...subTag('References', 'Cocktails that reference a glass.', 5) },

  { name: ApiTags.iceCore, ...subTag('Core', 'List, create, read, update and delete ice types.', 1) },
  { name: ApiTags.tagsCore, ...subTag('Core', 'List cocktail tags.', 1) },
  { name: ApiTags.tagsMetadata, ...subTag('Metadata', 'Tag definitions (labels, colors, visibility) and tag categories.', 2) },
  { name: ApiTags.contentTranslations, ...subTag('Content', 'Translations of cocktail, ingredient, garnish and glass content.', 1) },

  { name: ApiTags.unitsCore, ...subTag('Core', 'List, create and delete measurement units.', 1) },
  { name: ApiTags.unitsConversions, ...subTag('Conversions', 'Unit conversion factors.', 2) },

  { name: ApiTags.cardsCore, ...subTag('Core', 'List, create, read, update and delete cocktail cards.', 1) },
  { name: ApiTags.cardsLifecycle, ...subTag('Lifecycle', 'Clone, archive and unarchive cards.', 2) },
  { name: ApiTags.stationsCore, ...subTag('Core', 'Bar stations: work areas that card groups are assigned to.', 1) },
  { name: ApiTags.devicesCore, ...subTag('Core', 'Paired bar devices and their pairing codes.', 1) },
  { name: ApiTags.devicesProfiles, ...subTag('Profiles', 'Operator profiles: staff and members who sign in on bar devices with a PIN.', 2) },

  { name: ApiTags.guestMenusCore, ...subTag('Core', 'Guest menus: list, create, meta data, schedule, priorities.', 1) },
  { name: ApiTags.guestMenusContent, ...subTag('Content', 'Draft document, publishing, preview and QR codes.', 2) },
  { name: ApiTags.guestMenusTemplates, ...subTag('Templates', 'Built-in and custom Liquid templates.', 3) },

  { name: ApiTags.calculationsCore, ...subTag('Core', 'Price calculations CRUD.', 1) },
  { name: ApiTags.calculationsGroups, ...subTag('Groups', 'Calculation groups and assignments.', 2) },
  { name: ApiTags.calculationsImportExport, ...subTag('Import & export', 'JSON export and import for calculations.', 3) },

  { name: ApiTags.monitorConfiguration, ...subTag('Configuration', 'Signage / monitor configuration.', 1) },
  { name: ApiTags.monitorSlides, ...subTag('Slides', 'Signage slide upload, schedule and images.', 2) },

  { name: ApiTags.queueCore, ...subTag('Core', 'Bar order queue.', 1) },
  { name: ApiTags.eventsStream, ...subTag('Stream', 'Live workspace events (Server-Sent Events) for the bar view.', 1) },
  { name: ApiTags.statisticsLogging, ...subTag('Logging', 'Cocktail statistics and logs.', 1) },
  { name: ApiTags.statisticsAdvanced, ...subTag('Advanced', 'Advanced analytics, sets and comparisons.', 2) },
  { name: ApiTags.ratingsCore, ...subTag('Core', 'Cocktail ratings.', 1) },
  { name: ApiTags.userSettings, ...subTag('Settings', 'Authenticated user preferences (theme, language, display flags).', 1) },
  { name: ApiTags.userGuides, ...subTag('Guides', 'Progress of tours and checklists of the authenticated user.', 2) },
  { name: ApiTags.userAnnouncements, ...subTag('Announcements', 'Active announcements of the hosting provider, shown as banners.', 3) },
  { name: ApiTags.templatesCore, ...subTag('Core', 'Published templates (start content collections) and applying them to a workspace.', 1) },
  { name: ApiTags.onboardingCore, ...subTag('Core', 'Setup state and checklist of a workspace.', 1) },
  { name: ApiTags.adminTemplates, ...subTag('Templates', 'Instance administration of templates (master key only).', 1) },
  { name: ApiTags.instanceCore, ...subTag('Core', 'Instance metadata and capabilities for the control plane (master key only).', 1) },
  { name: ApiTags.instanceWorkspaces, ...subTag('Workspaces', 'Instance-wide workspace inventory for the control plane (master key only).', 2) },
  { name: ApiTags.instanceUsers, ...subTag('Users', 'Instance-wide user lookup and session handling for the control plane (master key only).', 3) },
  { name: ApiTags.instanceAnnouncements, ...subTag('Announcements', 'Announcement banners pushed by the control plane (master key only).', 4) },
  { name: ApiTags.instanceEntitlements, ...subTag('Entitlements', 'Entitlement snapshots pushed by the control plane (master key only).', 5) },
];

/** One x-tagGroup per resource. Every tag must appear in exactly one group. */
export const OPENAPI_TAG_GROUPS: Array<{ name: string; tags: ApiTagName[] }> = [
  {
    name: 'Workspace',
    tags: [
      ApiTags.workspaceCore,
      ApiTags.workspaceSettings,
      ApiTags.workspaceApiKeys,
      ApiTags.workspaceJoinCodes,
      ApiTags.workspaceMembership,
      ApiTags.workspacePlan,
    ],
  },
  { name: 'Workspace Users', tags: [ApiTags.workspaceUsersCore] },
  { name: 'Audit Logs', tags: [ApiTags.auditLogsCore] },
  {
    name: 'Cocktails',
    tags: [
      ApiTags.cocktailsCore,
      ApiTags.cocktailsStepActions,
      ApiTags.cocktailsLifecycle,
      ApiTags.cocktailsImportExport,
      ApiTags.cocktailsMedia,
    ],
  },
  {
    name: 'Ingredients',
    tags: [
      ApiTags.ingredientsCore,
      ApiTags.ingredientsLifecycle,
      ApiTags.ingredientsImportExport,
      ApiTags.ingredientsMedia,
      ApiTags.ingredientsReferences,
    ],
  },
  {
    name: 'Garnishes',
    tags: [ApiTags.garnishesCore, ApiTags.garnishesLifecycle, ApiTags.garnishesImportExport, ApiTags.garnishesMedia],
  },
  { name: 'Guest Info', tags: [ApiTags.guestInfoCore] },
  {
    name: 'Glasses',
    tags: [
      ApiTags.glassesCore,
      ApiTags.glassesLifecycle,
      ApiTags.glassesImportExport,
      ApiTags.glassesMedia,
      ApiTags.glassesReferences,
    ],
  },
  { name: 'Ice', tags: [ApiTags.iceCore] },
  { name: 'Tags', tags: [ApiTags.tagsCore, ApiTags.tagsMetadata] },
  { name: 'Translations', tags: [ApiTags.contentTranslations] },
  { name: 'Units', tags: [ApiTags.unitsCore, ApiTags.unitsConversions] },
  { name: 'Cards', tags: [ApiTags.cardsCore, ApiTags.cardsLifecycle] },
  { name: 'Stations', tags: [ApiTags.stationsCore] },
  { name: 'Devices', tags: [ApiTags.devicesCore, ApiTags.devicesProfiles] },
  { name: 'Guest Menus', tags: [ApiTags.guestMenusCore, ApiTags.guestMenusContent, ApiTags.guestMenusTemplates] },
  {
    name: 'Calculations',
    tags: [ApiTags.calculationsCore, ApiTags.calculationsGroups, ApiTags.calculationsImportExport],
  },
  { name: 'Monitor', tags: [ApiTags.monitorConfiguration, ApiTags.monitorSlides] },
  { name: 'Queue', tags: [ApiTags.queueCore] },
  { name: 'Events', tags: [ApiTags.eventsStream] },
  { name: 'Statistics', tags: [ApiTags.statisticsLogging, ApiTags.statisticsAdvanced] },
  { name: 'Ratings', tags: [ApiTags.ratingsCore] },
  { name: 'User', tags: [ApiTags.userSettings, ApiTags.userGuides, ApiTags.userAnnouncements] },
  { name: 'Templates', tags: [ApiTags.templatesCore] },
  { name: 'Onboarding', tags: [ApiTags.onboardingCore] },
  { name: 'Admin', tags: [ApiTags.adminTemplates] },
  {
    name: 'Instance',
    tags: [ApiTags.instanceCore, ApiTags.instanceWorkspaces, ApiTags.instanceUsers, ApiTags.instanceAnnouncements, ApiTags.instanceEntitlements],
  },
];
