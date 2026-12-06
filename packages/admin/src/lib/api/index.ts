/**
 * API client for EmDash admin
 *
 * Re-exports all API modules for backwards compatibility.
 */

// Base client and shared types
export {
	API_BASE,
	ApiResponseError,
	apiFetch,
	isListConflict,
	isTerminalRequestError,
	parseApiResponse,
	throwResponseError,
	type FindManyResult,
	type AdminManifest,
	fetchManifest,
	fetchAuthMode,
} from "./client.js";

export {
	CROP_PRESETS_QUERY_KEY,
	fetchCropPresets,
	saveCropPresets,
	useCropPresets,
	type CropPreset,
	type CropPresetInput,
} from "./crop-presets.js";

// Content CRUD and revisions
export {
	type ContentSeo,
	type ContentSeoInput,
	type ContentItem,
	type CreateContentInput,
	type UpdateContentInput,
	type TrashedContentItem,
	type PreviewUrlResponse,
	type Revision,
	type RevisionAuthor,
	type RevisionListItem,
	type RevisionListResponse,
	type TranslationSummary,
	type TranslationsResponse,
	getDraftStatus,
	fetchContentList,
	fetchContentAuthors,
	type ContentAuthor,
	type ContentDateField,
	fetchContent,
	fetchTranslations,
	createContent,
	updateContent,
	deleteContent,
	fetchTrashedContent,
	restoreContent,
	permanentDeleteContent,
	duplicateContent,
	scheduleContent,
	unscheduleContent,
	getPreviewUrl,
	publishContent,
	unpublishContent,
	discardDraft,
	compareRevisions,
	fetchRevisions,
	fetchRevisionEditors,
	fetchRevision,
	restoreRevision,
} from "./content.js";

// Media
export {
	type MediaItem,
	type LocalMediaItem,
	type MediaFolder,
	type MediaFolderListResult,
	type MediaUpdateInput,
	type MediaUploadOptions,
	type MediaUsageCoverageStatus,
	type MediaUsageCoverage,
	type MediaUsageOccurrenceDetail,
	type MediaUsageSourceDetail,
	type MediaUsageEntryDetail,
	type MediaUsageSiteSettingDetail,
	type MediaUsageDetailsResponse,
	type MediaProviderCapabilities,
	type MediaProviderInfo,
	type MediaProviderItem,
	type UploadMediaOptions,
	type StorageScanItem,
	type StorageScanResult,
	type StorageImportFolder,
	type StorageImportResult,
	MEDIA_SEARCH_MAX_LENGTH,
	scanMediaStorage,
	importMediaFromStorage,
	fetchMediaList,
	fetchMediaItem,
	fetchMediaUsageDetails,
	MediaUsageAccessDeniedError,
	fetchMediaFolders,
	fetchMediaFolder,
	createMediaFolder,
	renameMediaFolder,
	deleteMediaFolder,
	uploadMedia,
	replaceMediaImage,
	deleteMedia,
	updateMedia,
	fetchMediaProviders,
	fetchProviderMedia,
	uploadToProvider,
	deleteFromProvider,
} from "./media.js";

// Schema (Content Type Builder)
export {
	type FieldType,
	type SchemaCollection,
	type SchemaField,
	type SchemaCollectionWithFields,
	type CreateCollectionInput,
	type UpdateCollectionInput,
	type CreateFieldInput,
	type UpdateFieldInput,
	type BlockType,
	type OrphanedTable,
	fetchCollections,
	fetchCollection,
	createCollection,
	updateCollection,
	deleteCollection,
	fetchFields,
	createField,
	updateField,
	deleteField,
	reorderFields,
	reorderCollections,
	fetchOrphanedTables,
	registerOrphanedTable,
	fetchBlockTypes,
} from "./schema.js";

// Plugins
export {
	type PluginInfo,
	type SettingField,
	fetchPlugins,
	fetchPlugin,
	fetchPluginSettings,
	updatePluginSettings,
	enablePlugin,
	disablePlugin,
	setPluginMcpEnabled,
} from "./plugins.js";

// Settings
export {
	type SiteSettings,
	type SiteSettingsUpdate,
	type SiteDomain,
	type LandingPageReference,
	fetchSettings,
	updateSettings,
	fetchSiteDomain,
	changeSiteDomain,
	createSignInHandover,
	notifyUsersOfDomain,
} from "./settings.js";

// Users, passkeys, allowed domains
export {
	type UserListItem,
	type UserDetail,
	type UpdateUserInput,
	type PasskeyInfo,
	type AllowedDomain,
	type CreateAllowedDomainInput,
	type UpdateAllowedDomainInput,
	type SignupVerifyResult,
	type InviteVerifyResult,
	fetchUsers,
	fetchUser,
	updateUser,
	sendRecoveryLink,
	disableUser,
	enableUser,
	inviteUser,
	validateInviteToken,
	fetchPasskeys,
	renamePasskey,
	deletePasskey,
	fetchAllowedDomains,
	createAllowedDomain,
	updateAllowedDomain,
	deleteAllowedDomain,
	requestSignup,
	verifySignupToken,
	completeSignup,
	hasAllowedDomains,
} from "./users.js";

// Bylines
export {
	type BylineSummary,
	type BylineInput,
	type BylineTranslationInput,
	type BylineCreditInput,
	type BylineCustomFieldValue,
	fetchBylines,
	fetchByline,
	createByline,
	updateByline,
	deleteByline,
	fetchBylineTranslations,
	createBylineTranslation,
} from "./bylines.js";

// Byline custom-field schema (Discussion #1174)
export {
	type BylineFieldType,
	type BylineFieldValidation,
	type BylineFieldDefinition,
	type BylineFieldUsage,
	type CreateBylineFieldInput,
	type UpdateBylineFieldInput,
	listBylineFields,
	getBylineFieldUsage,
	createBylineField,
	updateBylineField,
	deleteBylineField,
	reorderBylineFields,
} from "./byline-fields.js";

// Menus
export {
	type Menu,
	type MenuItem,
	type MenuWithItems,
	type MenuTranslation,
	type MenuTranslationsResponse,
	type CreateMenuInput,
	type UpdateMenuInput,
	type CreateMenuItemInput,
	type UpdateMenuItemInput,
	type ReorderMenuItemsInput,
	type LocaleOptions as MenuLocaleOptions,
	fetchMenus,
	fetchMenu,
	createMenu,
	updateMenu,
	deleteMenu,
	createMenuItem,
	updateMenuItem,
	deleteMenuItem,
	reorderMenuItems,
	fetchMenuTranslations,
	createMenuTranslation,
} from "./menus.js";

// Widget areas
export {
	type WidgetArea,
	type Widget,
	type WidgetComponent,
	type CreateWidgetAreaInput,
	type CreateWidgetInput,
	type UpdateWidgetInput,
	fetchWidgetAreas,
	fetchWidgetArea,
	createWidgetArea,
	deleteWidgetArea,
	createWidget,
	updateWidget,
	deleteWidget,
	reorderWidgets,
	fetchWidgetComponents,
} from "./widgets.js";

// Sections
export {
	type SectionSource,
	type Section,
	type SectionsResult,
	type CreateSectionInput,
	type UpdateSectionInput,
	type GetSectionsOptions,
	fetchSections,
	fetchSection,
	createSection,
	updateSection,
	deleteSection,
} from "./sections.js";

// Taxonomies
export {
	type TaxonomyTerm,
	type TaxonomyDef,
	type TermTranslation,
	type TermTranslationsResponse,
	type CreateTaxonomyInput,
	type CreateTermInput,
	type UpdateTermInput,
	fetchTaxonomyDefs,
	fetchTaxonomyDef,
	fetchTerms,
	createTaxonomy,
	createTerm,
	updateTerm,
	deleteTerm,
	fetchTermTranslations,
	createTermTranslation,
} from "./taxonomies.js";

// WordPress import
export {
	type FieldCompatibility,
	type ImportFieldDef,
	type CollectionSchemaStatus,
	type PostTypeAnalysis,
	type AttachmentInfo,
	type NavMenu,
	type CustomTaxonomy,
	type WpAuthorInfo,
	type WxrAnalysis,
	type PrepareRequest,
	type PrepareResult,
	type AuthorMapping,
	type ImportConfig,
	type ImportResult,
	type MediaImportResult,
	type MediaImportProgress,
	type WpImportProgress,
	type RewriteUrlsResult,
	type SourceCapabilities,
	type SourceAuth,
	type SuggestedAction,
	type SourceProbeResult,
	type ProbeResult,
	type WpPluginAnalysis,
	analyzeWxr,
	prepareWxrImport,
	executeWxrImport,
	importWxrMedia,
	importWxrMediaBatched,
	probeImportUrl,
	rewriteContentUrls,
	analyzeWpPluginSite,
	executeWpPluginImport,
} from "./import.js";

// API Tokens
export {
	type ApiTokenInfo,
	type ApiTokenCreateResult,
	type CreateApiTokenInput,
	type ApiTokenScopeValue,
	API_TOKEN_SCOPES,
	fetchApiTokens,
	createApiToken,
	revokeApiToken,
} from "./api-tokens.js";

// Comments
export {
	type AdminComment,
	type CommentStatus,
	type CommentCounts,
	type BulkAction,
	fetchComments,
	fetchCommentCounts,
	fetchComment,
	updateCommentStatus,
	deleteComment,
	bulkCommentAction,
} from "./comments.js";

// Dashboard
export {
	type CollectionStats,
	type RecentItem,
	type DashboardStats,
	fetchDashboardStats,
} from "./dashboard.js";

// Search
export { type SearchEnableResult, setSearchEnabled } from "./search.js";

// Marketplace
export {
	type MarketplaceAuthor,
	type MarketplaceAuditSummary,
	type MarketplaceImageAuditSummary,
	type MarketplaceVersion,
	type MarketplacePluginSummary,
	type MarketplacePluginDetail,
	type MarketplaceSearchResult,
	type MarketplaceSearchOpts,
	type PluginUpdateInfo,
	type InstallPluginOpts,
	type UpdatePluginOpts,
	type UninstallPluginOpts,
	searchMarketplace,
	fetchMarketplacePlugin,
	installMarketplacePlugin,
	updateMarketplacePlugin,
	uninstallMarketplacePlugin,
	checkPluginUpdates,
	CAPABILITY_LABELS,
	describeCapability,
} from "./marketplace.js";

// Email settings
export {
	type EmailProvider,
	type EmailSettings,
	fetchEmailSettings,
	sendTestEmail,
} from "./email-settings.js";

// Theme marketplace
export {
	type ThemeAuthor,
	type ThemeAuthorDetail,
	type ThemeSummary,
	type ThemeDetail,
	type ThemeSearchResult,
	type ThemeSearchOpts,
	searchThemes,
	fetchTheme,
	generatePreviewUrl,
} from "./theme-marketplace.js";

// Redirects
export {
	type Redirect,
	type NotFoundSummary,
	type CreateRedirectInput,
	type UpdateRedirectInput,
	type RedirectListOptions,
	type RedirectListResult,
	fetchRedirects,
	createRedirect,
	updateRedirect,
	deleteRedirect,
	fetch404Summary,
} from "./redirects.js";

// Current user
export { type CurrentUser, useCurrentUser } from "./current-user.js";

// Relations (reference fields)
export {
	type BoundField,
	type CreateRelationInput,
	type EntryRef,
	type ReferencePageOptions,
	type RelationDef,
	type RelationSide,
	type RelationWithUsage,
	type UpdateRelationInput,
	createRelation,
	deleteRelation,
	fetchReferenceChildren,
	fetchReferenceParents,
	fetchRelation,
	fetchRelations,
	updateRelation,
} from "./relations.js";

// Entry edit locks
export {
	type EntryLockHolder,
	type EntryLockStatus,
	acquireEntryLock,
	releaseEntryLock,
	entryLockRefusal,
} from "./entry-lock.js";

// Multi-site organizations and sites
export {
	type AccessGrant,
	type AccessGrantInput,
	type AccessPage,
	type AddMemberResult,
	type CreateSiteInput,
	type InviteEmailDelivery,
	type InviteEmailPreview,
	type OrganizationDetail,
	type ConnectedApplication,
	type OrganizationInvite,
	type OrganizationMember,
	type OrganizationSite,
	type OrganizationSummary,
	type OrganizationTeam,
	type CollectionAction,
	type CustomRole,
	type CustomRoleAssignment,
	type CustomRoleGrant,
	type CustomRoleInput,
	type MediaAccess,
	type OrganizationCollection,
	type SettingsAccess,
	type PeoplePage,
	type PersonSummary,
	type ResendInviteResult,
	type SiteAccountImport,
	type SwitcherSite,
	type UpdateSiteInput,
	addMember,
	addTeamMember,
	assignCustomRole,
	createCustomRole,
	deleteCustomRole,
	fetchOrganizationCollections,
	fetchAccessGrants,
	grantAccess,
	revokeAccess,
	unassignCustomRole,
	updateCustomRole,
	cancelInvite,
	createOrganization,
	createSite,
	createSiteSignInLink,
	createTeam,
	deleteTeam,
	endPersonSessions,
	fetchConnectedApplications,
	fetchInviteEmailPreview,
	fetchOrganization,
	fetchOrganizations,
	fetchOrganizationsPage,
	fetchPeople,
	fetchSiteRefs,
	fetchSwitcherSites,
	importSiteAccounts,
	removeMember,
	removeTeamMember,
	renameOrganization,
	resendInvite,
	revokeConnectedApplication,
	sendTestInviteEmail,
	setSiteRole,
	switchToSite,
	updateMemberRole,
	updateSite,
	updateTeam,
} from "./multisite.js";
export { type UserSession, fetchSessions, revokeOtherSessions, revokeSession } from "./sessions.js";

// In-app notifications
export {
	type NotificationItem,
	type NotificationKind,
	type NotificationPage,
	fetchNotifications,
	fetchUnreadNotificationCount,
	markNotificationsRead,
} from "./notifications.js";

// Editorial comment threads
export {
	type EditorialAnchorUpdate,
	type EditorialComment,
	type EditorialEntry,
	type EditorialPerson,
	type EditorialThread,
	type EditorialThreadStatus,
	createEditorialThread,
	deleteEditorialComment,
	deleteEditorialThread,
	editEditorialComment,
	fetchEditorialMentionable,
	fetchEditorialThreads,
	replyToEditorialThread,
	setEditorialThreadStatus,
	updateEditorialAnchors,
} from "./editorial-threads.js";
