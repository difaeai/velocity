/**
 * The social desk: the people you hire, the content they plan and make, the
 * accounts they post to, the queue you approve everything through, and what
 * they learn from their own page afterwards.
 *
 * Reading order if you are new to this: types.ts (roles, stages, formats),
 * employees.ts (who works here and who picks up which job), crew.ts (what they
 * all know and the standup), pipeline.ts (a working day), then engagement.ts
 * (what happens after a piece is live).
 */
/**
 * The SEO agent: reads the customer's own website and tells their developer
 * exactly what to add, and where. No key, no crawler — see ./seo.ts.
 */
export { setSeoSite, runSeoAudit, getSeoReport } from './seoAgent';

export {
  adminConnectSocialAccount,
  vexaListSocialProfiles,
  adminManageSocialProfile,
  adminDisconnectSocialAccount,
  adminVerifySocialAccount,
  adminGetSocialConnectSchema,
} from './accounts';

/** The one-click half of connecting: Facebook Login instead of a pasted token. */
export {
  adminGetMetaConnectState,
  adminSetMetaApp,
  adminStartMetaConnect,
  adminFinishMetaConnect,
  adminChooseMetaPage,
  adminConnectAdsToken,
} from './meta';

/** Connecting Instagram with no Facebook Page: the Unified Login configuration. */
export {
  adminGetInstagramLoginState,
  adminStartInstagramLogin,
  adminFinishInstagramLogin,
  socialOAuthStateSweep,
} from './instagramLogin';
export {
  adminGetThreadsLoginState,
  adminStartThreadsLogin,
  adminFinishThreadsLogin,
  threadsTokenRefresh,
} from './threadsLogin';

/** Google Ads: connected with "Continue with Google" and read, never spent from. */
export {
  adminGetGoogleAdsState,
  adminSetGoogleAdsApp,
  adminStartGoogleAdsConnect,
  adminFinishGoogleAdsConnect,
  adminChooseGoogleAdsAccount,
  adminDisconnectGoogleAds,
  adminGoogleAdsSummary,
} from './googleAds';

/** YouTube, TikTok and TikTok Ads: Continue with the network, no pasted tokens. */
export { adminVideoConnect, adminSetVideoApp } from './videoConnect';

export {
  adminGetSocialRoles,
  adminHireSocialEmployee,
  adminUpdateSocialEmployee,
  adminFireSocialEmployee,
  adminSeedSocialTeam,
} from './employees';

export { adminGetSocialSettings, adminUpdateSocialSettings } from './settings';

/** The month plan the calendar shows and the daily run follows. */
export { adminPlanSocialMonth, adminEditPlanSlot } from './strategy';

/** A new Studio workspace's first days: market read → content → posting → funnel → close. */
export { adminLaunchMarket, socialLaunchSweep } from './launch';

export {
  socialDailyContent,
  socialPublishSweep,
  vexaDraftFromChat,
  adminGenerateSocialPost,
  adminRequestSocialChanges,
  adminReviewSocialPost,
  adminPublishSocialPost,
  adminScheduleOwnReel,
  adminPostToTikTok,
  adminRenderSocialPost,
  adminAttachSocialMedia,
  adminDeleteSocialPost,
} from './pipeline';

export { adminWriteReelScripts } from './reelScripts';

/** The paid side: Meta campaigns planned, made, measured and steered here. */
export {
  socialAdsSync,
  adminSyncAds,
  adminSetAdsSettings,
  adminCreateAd,
  adminDesignAd,
  adminAdAction,
  adminLinkedinAds,
  adminPinterestAds,
  adminXAds,
  adminDraftAd,
  adminDiscardAdDraft,
} from './ads';

/** Ten ads a live campaign should be running and is not, grounded in its own figures. */
export { adsCampaignIdeas } from './campaignIdeas';

/** The owner's own pictures, clips and recorded voice — given once, used by every piece. */
export {
  socialMyMedia,
  socialScreenOwnMedia,
  socialAddVoiceLine,
  socialRemoveVoiceLine,
  socialRemoveOwnFile,
} from './ownMedia';
export { socialReportPost, adminListSocialSafetyReports, adminResolveSocialSafetyReport } from './safetyReports';

/** The research desk watches the market's own viral reels, and the editor cuts like them. */
export { researchStudyViral, researchViralStyle, researchViralWeekly } from './viralStudy';

/** The owner's own voice, spoken by their own phone: this is only the post box. */
export { vexaVoiceWork, vexaVoiceReference, vexaVoiceDone, vexaVoiceForget } from './voiceClone';

/** The Research Assistant's own job: a campaign run on a simulated audience before anything is spent. */
export { researchDummyCampaign } from './researchAssistant';
export { researchAddCompetitorAd, researchRemoveCompetitorAd } from './competitorAds';
export { researchFetchCompetitorAds, researchAdLibraryState, adminSetAdLibraryKey, competitorAdsWeekly } from './adLibrary';

/**
 * Vexa Booster: the owner names an outcome and gets the people who can move it,
 * out of their own network first and the open web only after that.
 */
export { boosterSearch, boosterImportNetwork, boosterForgetNetwork } from './booster';

/**
 * Product Hunt: what is worth selling and where to buy it, with every number
 * one a page actually stated and the verdict over them computed, never guessed.
 */
export { productHuntSearch, productHuntForget } from './productHunt';

/** The owner's WooCommerce store: real orders per campaign, totals only. */
export { storeStartConnect, storeWooCallback, storeSyncNow, storeDisconnect, storeSalesSync } from './store';

export {
  socialPageRead,
  socialProfileAudit,
  adminReadOwnPage,
  adminAuditProfile,
} from './insights';

/** Every five days: the desk marks its own work, and changes how it works. */
export { socialSelfReview, adminSelfReview } from './review';

/** The closer: leads answered on the client's own WhatsApp, and taken to a sale. */
export {
  vexaConnectWhatsApp,
  vexaDisconnectWhatsApp,
  vexaSetCloserSettings,
  vexaUploadSheet,
  vexaSendMessage,
  vexaChatAction,
  vexaCloserState,
  vexaRunOutreach,
  vexaSyncInstagramDms,
  vexaCloserSweep,
} from './closer';

export {
  socialEngagement,
  adminSyncSocialComments,
  adminReplySocialComment,
  adminSetCommentStatus,
} from './engagement';
