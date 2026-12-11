"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ChecklistStatus = "missing" | "partial" | "complete";

/**
 * Six standardized priority tags for audit recommendations. Used as the
 * colored chip on each card and to group recommendations when rendered.
 *
 * QUICK WIN     — low effort, immediate / near-term impact
 * FOUNDATIONAL  — hygiene that everything else depends on (must-have)
 * MAP PACK      — local 3-pack / GBP-driven visibility (SEO-specific)
 * STRATEGIC     — multi-month positioning work, higher effort
 * CONTENT       — requires writing or producing content
 * LONG-TAIL     — niche / low-competition queries
 */
export type RecommendationPriority =
  | "QUICK WIN"
  | "FOUNDATIONAL"
  | "MAP PACK"
  | "AI VISIBILITY"
  | "STRATEGIC"
  | "CONTENT"
  | "LONG-TAIL";

/**
 * Structured audit recommendation — the format produced by both the LLM
 * Visibility audit and the SEO audit. Renders as a scannable card with a
 * colored priority chip, an imperative title, and five labeled fields.
 */
export interface RecommendationCard {
  priority: RecommendationPriority;
  title: string;   // Imperative, ≤ 12 words. e.g. "Add JSON-LD schema to homepage"
  what: string;    // The specific concrete action (1-3 sentences)
  why: string;     // Rationale with metrics from the audit (1-2 sentences)
  effort: string;  // "~30 min · web developer" / "~4 hrs · marketing manager"
  success: string; // Measurable outcome / how to know it worked
  source: string;  // Which audit finding triggered this (e.g. "LLM Audit item #2 (0/15 → 15/15)")
}

/** Legacy string format (numbered list) or new structured array. */
export type AuditRecommendations = string | RecommendationCard[];

/**
 * A recommendation the user has reviewed and consciously chosen NOT to pursue
 * (not feasible, not worth it, or already handled). Persisted per-property and
 * keyed by a normalized topic key so a reworded version of the same idea in a
 * later audit is still recognized and kept out of the active list. Set-aside
 * items are shown in a small "Considered & Set Aside" recap and are fed back
 * into the audit prompt so the model stops re-suggesting them.
 */
export interface SetAsideRec {
  key: string;                    // normalized topic key for cross-run matching
  title: string;                  // the rec title, for display in the recap
  reason: string;                 // "Completed" (done) | "Not feasible" | "Not worth it" | custom
  note?: string;                  // optional free-text detail
  audit: "marketing" | "seo" | "review"; // which audit surfaced it (for display grouping)
  setAsideAt: string;             // ISO timestamp
  /** Review tactics this card covered, recorded as in place when marked Done (removed on restore). */
  tactics?: string[];
}

/**
 * Type guard — true when recommendations are in the new structured format,
 * false when they are the legacy plain-text format. Used by all renderers
 * to switch between card layout and the old numbered-list fallback.
 */
export function isStructuredRecs(r: AuditRecommendations | undefined | null): r is RecommendationCard[] {
  return Array.isArray(r) && r.length > 0 && typeof (r[0] as RecommendationCard).title === "string";
}

/** On-page SEO facts pulled from a single rendered page during the crawl. */
export interface PageSeo {
  url: string;
  status: number | null;
  title: string;
  metaDescription: string;
  h1Count: number;
  h1Text: string; // first H1 (for reference in the report)
  hasCanonical: boolean;
  hasSchema: boolean; // any JSON-LD <script> present
  internalLinks: number;
  wordCount: number;
}

/** Technical / on-page SEO health captured across the crawled pages. */
export interface TechnicalSeoResult {
  pages: PageSeo[];
  timestamp: string;
  /**
   * True when BOTH readers failed (crawler bot-challenged AND the web_fetch
   * fallback couldn't read it) — the UI shows a "verify live" note instead of
   * presenting unreliable tags as findings.
   */
  blocked?: boolean;
  /**
   * Which reader produced this data. "crawl" = the headless browser (full DOM,
   * schema/canonical reliable). "webfetch" = the Claude web_fetch fallback used
   * when the crawler was bot-blocked (meta/H1/word counts reliable; schema
   * detection is best-effort). Drives the "read via fallback" caveat note.
   */
  source?: "crawl" | "webfetch" | "unblock";
}

/** PageSpeed / Core Web Vitals for one strategy (mobile or desktop). */
/** CrUX real-user field data (28-day rolling) — stable run-to-run, unlike lab. */
export interface PageSpeedField {
  scope: "page" | "origin"; // this URL's data, or origin-wide fallback
  category: string; // FAST | AVERAGE | SLOW (overall)
  lcp: string; // e.g. "2.4 s"
  cls: string; // e.g. "0.08"
  inp: string; // Interaction to Next Paint, e.g. "180 ms"
  fcp: string; // e.g. "1.6 s"
}

export interface PageSpeedStrategyResult {
  strategy: "mobile" | "desktop";
  score: number | null; // Lighthouse LAB performance score 0-100 (synthetic; varies run-to-run)
  lcp: string; // Largest Contentful Paint (lab display value, e.g. "2.4 s")
  cls: string; // Cumulative Layout Shift (lab)
  fcp: string; // First Contentful Paint (lab)
  tbt: string; // Total Blocking Time (lab)
  field?: PageSpeedField | null; // CrUX real-user data — stable; null when the site has no CrUX data
  samples?: number; // how many lab runs the reported score is the median of
  scoreRange?: { min: number; max: number } | null; // spread across those samples (run-to-run noise)
  /**
   * Lighthouse "opportunities" — concrete, actionable fixes with estimated time
   * savings (e.g. "Properly size images"). Stable and useful, so when a site has
   * no real-user field data we show THESE instead of a bouncing composite score.
   */
  opportunities?: { title: string; savingsMs: number | null }[];
  error?: string;
}

/** PageSpeed Insights result across the strategies we checked. */
export interface PageSpeedResult {
  url: string;
  checkedAt: string;
  strategies: PageSpeedStrategyResult[];
  /** Fix-list format version. Saved results below PAGESPEED_FIXES_V are re-measured once. */
  fixesV?: number;
}

/** Whether the property was detected on one directory / citation source. */
export interface CitationSourceResult {
  name: string;
  domain: string;
  present: boolean;
  url?: string; // the listing URL when detected
  /** Syndication network this site belongs to (e.g. "CoStar", "RentPath"). */
  network?: string;
  /** True when this site is its own standalone citation (not syndicated). */
  standalone?: boolean;
  /**
   * A directory LISTING exists (present=true) but the property is not actively
   * advertising there — currently only meaningful for Apartments.com, determined
   * deterministically from the raw listing at citation time so the panel doesn't
   * depend on a separate audit's data to render the "listed, not advertising" caveat.
   */
  notAdvertising?: boolean;
  /**
   * The team marked this network Not Applicable for the property (e.g. a
   * property that intentionally does NOT list on Apartments.com). Excluded from
   * the presence count and never shown as a false ✓ or a "claim it" gap.
   */
  na?: boolean;
}

/** Local-citation / directory presence check (from a brand search). */
export interface CitationResult {
  sources: CitationSourceResult[];
  checkedAt: string;
}

/**
 * One SEO run's per-query ranks, snapshotted so the tool can show before/after
 * movement over time (case-study evidence: "moved these terms from page 3 to
 * page 1"). The FIRST snapshot is the baseline (roughly "when CRES took over").
 */
export interface SeoRankSnapshot {
  date: string; // ISO timestamp of the run
  location?: string;
  ranks: Array<{
    query: string;
    organicRank: number | null;
    organicPage: number | null;
    mapPackRank: number | null;
  }>;
}

export interface Property {
  id: string;
  name: string;
  address: string;
  units: number;
  priceMin: number;
  priceMax: number;
  yearBuilt: number;
  amenities: string[];
  nearBy: string;
  description: string;
  managerName: string;
  /**
   * What kind of community this is in plain words — e.g. "Townhomes",
   * "Apartments", "Townhomes & apartments", "Garden-style apartments".
   * Google often categorizes everything as "Apartment complex", so this is
   * the user's source of truth. Feeds query generation, the audit, and
   * content so searches/recommendations match the real product.
   */
  propertyType?: string;
  /**
   * Bedroom / unit types offered, in plain words — e.g. "1, 2 & 3 bedroom"
   * or "Studio–3BR". Used to generate bedroom-specific search queries
   * (e.g. "3 bedroom townhomes for rent in Salisbury").
   */
  bedroomTypes?: string;
  /**
   * The property's primary website (e.g. "villageatsnowfield.com" or
   * "https://www.villageatsnowfield.com"). When set, rank checks and
   * GBP detection match by domain — far more reliable than fuzzy name
   * matching. Highly recommended for accurate audits.
   */
  website?: string;
  /**
   * The property's Google Business Profile / Google Maps URL. Pasted
   * from the address bar after searching on Google Maps. Locks GBP
   * identity to avoid name-matching ambiguity (e.g. "Village Pizzeria"
   * vs. "Village at Snowfield").
   */
  gbpUrl?: string;
  /**
   * The property's Apartments.com listing URL. Used by the Marketing Audit to
   * check the ILS listing (active vs shell, hours, photos, tour/apply tools).
   */
  apartmentsUrl?: string;
  /**
   * The property intentionally has NO Apartments.com listing. When true, the
   * audit treats Apartments.com as Not Applicable everywhere — the Marketing
   * Audit's Apartments.com column reads N/A, and the SEO directory-presence
   * check excludes the Apartments.com (CoStar) network (no false ✓, not counted,
   * not flagged as a gap to claim). Set by the team in property settings.
   */
  noApartmentsListing?: boolean;
  /**
   * Directory networks the team CONFIRMED the property is listed on, keyed by
   * network name (e.g. "Rent. (RentPath)") -> listing URL ("" when none given).
   * The citation check reads Google search results, which miss listings Google
   * hasn't indexed (Farmhouse is on Rent.com through its Zillow package, but no
   * Rent.com page surfaces on Google). Applied when rendering, so it takes effect
   * without a re-run. Set from the SEO tab's directory panel.
   */
  confirmedCitations?: Record<string, string>;
  /**
   * Review-solicitation tactics the property already runs (ids from
   * REVIEW_TACTICS in lib/detectors: qr_office, direct_link, door_hangers).
   * The SEO and Review audits never recommend setting these up. Set in
   * property settings.
   */
  reviewTacticsInPlace?: string[];
  /**
   * Legacy "must-check" pinned queries. Superseded by {@link trackedQueries};
   * still read once to migrate old properties into the sticky tracked set.
   */
  pinnedQueries?: string[];
  /**
   * The STICKY set of SEO search queries checked on every run. Seeded on the
   * first audit (auto-generated + any legacy pins), then reused verbatim each
   * run so keyword-rank movement is comparable over time. The user grows it by
   * adding a query and prunes it by removing one — edits persist here.
   */
  trackedQueries?: string[];
  /**
   * Which generation of the query-building logic produced {@link trackedQueries}.
   * When it's behind the app's current SEO_QUERY_SET_VERSION, the next SEO audit
   * regenerates the set to the current standard (city-targeted, demand-grounded,
   * ~10) and re-stamps it — so improvements reach EXISTING properties automatically,
   * with no manual "Reset SEO history". Absent/older = pre-standard, regenerate once.
   */
  seoQuerySetVersion?: number;
  checklistStatuses?: Record<string, ChecklistStatus>;
  checklistEvidence?: Record<string, string>;
  llmAuditRecommendations?: AuditRecommendations;
  llmAuditTimestamp?: string;
  seoAudit?: {
    queries: string[];
    ranks: Array<{
      map_pack_appeared: boolean;
      map_pack_rank: number | null;
      expanded_map_pack_rank?: number | null;
      top_map_pack: string[];
      organic_rank: number | null;
      organic_page: number | null;
      top_organic: Array<{ name: string; domain: string }>;
      diagnosis: string;
    }>;
    recommendations: AuditRecommendations;
    timestamp: string;
    location?: string;
    /** True when ranks were checked from the property's exact coordinates, not the city. */
    localizedToProperty?: boolean;
    /** Technical / on-page SEO health from the site crawl (optional). */
    technicalSeo?: TechnicalSeoResult;
    /** Local-citation / directory presence check (optional). */
    citations?: CitationResult;
    /** PageSpeed / Core Web Vitals (optional). */
    pageSpeed?: PageSpeedResult;
    /** Google review rank: the property's GBP rating + how it ranks vs the local pack. */
    googleRating?: number | null;
    googleReviewCount?: number | null;
    localReviewComparison?: Array<{ name: string; rating: number | null; reviews: number | null; isSelf?: boolean }>;
  };
  marketingAudit?: MarketingAuditResult;
  /**
   * Manual corrections your team makes to the Marketing Audit's ILS & Google
   * Consistency grid, keyed by `overrideKey(rowLabel, platform)` (see
   * lib/overrides). A stored cell REPLACES the auto-detected one on screen and
   * in the printed report; it persists across re-runs until reset to auto. Lets
   * a leasing/marketing user correct a fuzzy or wrong verdict (e.g. a virtual
   * tour the detector couldn't confirm) without touching code.
   */
  auditOverrides?: Record<string, MarketingSourceCell>;
  /**
   * Snapshot of the PREVIOUS Marketing Audit run, captured at the start of a
   * re-run before the property is mutated. Powers the deterministic "Progress
   * Since Last Audit" diff (no new AI call). `checklistStatuses` here are the
   * OLD ones — the statuses in effect before this run overwrote them.
   */
  marketingAuditPrev?: {
    consistency: MarketingConsistencyRow[];
    checklistStatuses: Record<string, ChecklistStatus>;
    timestamp: string;
  };
  reviewAudit?: ReviewAuditResult;
  /** One entry per Review Audit run; powers the rating + volume trend. */
  reviewSnapshots?: ReviewSnapshot[];
  /** AI Rank Check: whether AI assistants name this property for its market. */
  llmRank?: {
    checkedAt: string;
    query: string;
    /** Per-model results (Claude now; ChatGPT/Gemini later). */
    models: Array<{
      model: string;
      mentionsTarget: boolean;
      namedProperties: string[];
      note: string;
      /** Stability: how many times the AI was asked, and how many named the property.
       *  AI answers vary per ask, so we ask a few times and report the frequency. */
      asks?: number;
      mentions?: number;
    }>;
  };
  /**
   * Recommendation cards the user has reviewed and chosen not to pursue. See
   * {@link SetAsideRec}. Filtered out of the active recommendations (shown in a
   * "Considered & Set Aside" recap instead) and fed back into audit prompts so
   * they are not re-suggested on later runs.
   */
  setAsideRecs?: SetAsideRec[];
  /** One entry per SEO run; powers the before/after keyword-rank movement view. */
  seoRankSnapshots?: SeoRankSnapshot[];
}

/* ---- Review Audit types ---- */
export type ReviewPeriod = "1mo" | "3mo" | "6mo" | "12mo";

export interface ReviewSnapshot {
  month: string; // "YYYY-MM" — one point per calendar month (upserted)
  date: string; // ISO timestamp of the latest run that set this month
  rating: number;
  totalReviews: number;
}

export interface ReviewKpis {
  currentRating: number | null;
  priorRating: number | null;
  priorIsEstimated: boolean;
  newReviews: number;
  totalReviews: number | null;
  responseRatePeriod: number | null; // % of period reviews with an owner reply
  responseRateAllTime: number | null; // % across the reviews we sampled
}

export interface ReviewStarBreakdown {
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  s5: number;
}

/** A sentiment/theme row (used for the period themes). */
export interface ReviewSentimentRow {
  theme: string;
  count: number;
  sentiment: "Positive" | "Negative" | "Mixed" | "Neutral";
  /** Omitted for the all-time/historical view, which is context only — recommendations
   *  are made only for the recent reporting period, never for old reviews. */
  recommendation?: string;
}

export interface ReviewItem {
  name: string;
  relativeDate: string; // e.g. "2 weeks ago"
  isoDate: string;
  rating: number;
  text: string; // "" when no written text
  hasResponse: boolean;
}

/** A review with no owner reply: shows the review, a suggested reply, and (for low ratings) an escalation note. */
export interface ReviewResponseGap {
  reviewer: string;
  rating: number;
  text: string; // the review as written ("" if none)
  escalate: boolean; // true for 1-2 star — needs internal escalation
  suggestedResponse: string; // a reply to post
  date?: string; // relative review date (e.g. "2 weeks ago"), shown like the new-reviews list
}

/** A flagged owner response that reads generic/templated — shows the original, commentary, and a rewrite. */
export interface ReviewResponseQualityFlag {
  reviewer: string;
  rating: number;
  reviewText: string; // the review as written
  originalResponse: string; // the owner reply exactly as posted
  issue: string; // why it reads generic
  suggestedRewrite: string;
}

export interface ReviewAuditResult {
  period: ReviewPeriod;
  periodLabel: string; // e.g. "Last 30 days" / "Last 6 months"
  kpis: ReviewKpis;
  starBreakdown: ReviewStarBreakdown;
  /**
   * Star breakdown for a FIXED trailing-30-day window, computed regardless of the
   * selected reporting period, so the "right now" snapshot (and monthly-bonus
   * progress) is always visible. Optional for backward-compat with older saved audits.
   */
  last30Breakdown?: ReviewStarBreakdown;
  sentimentPeriod: ReviewSentimentRow[];
  reviews: ReviewItem[];
  responseGaps: ReviewResponseGap[];
  responseQuality: ReviewResponseQualityFlag[];
  recommendations: AuditRecommendations;
  narratives: { breakdown: string; ratingOverview: string };
  /** True when more reviews exist in the window than we paged in. */
  truncated: boolean;
  reviewsAnalyzed: number;
  timestamp: string;
}

/**
 * green = found & functional, amber = present/unverified/requires verification,
 * red = absent/broken, na = not applicable to this platform (e.g. a Google
 * Business Profile does not carry concessions, preferred employers, or an
 * online application — those rows should read N/A, not a warning).
 */
export type MarketingStatus = "green" | "amber" | "red" | "na";

export interface MarketingFinding {
  label: string;
  status: MarketingStatus;
  note: string;
}

export interface MarketingSourceCell {
  status: MarketingStatus;
  note: string;
}

export interface MarketingConsistencyRow {
  label: string;
  apartments: MarketingSourceCell;
  google: MarketingSourceCell;
  website: MarketingSourceCell;
}

export interface MarketingCriticalIssue {
  title: string;
  observed: string;
  impact: string;
}

/**
 * Structured result of the Marketing Audit (website + Apartments.com + Google
 * consistency). Persisted on the property so the tab and the printable report
 * can read it after a run.
 */
/** One phone/tracking number found on a platform, plus its dial-test status. */
export interface PhoneNumberEntry {
  number: string; // display form, e.g. "(314) 555-0142"
  source: "Website" | "Google" | "Apartments.com";
  /** Dial-test result (populated by the Twilio check; null = not tested). */
  dialStatus?: "connected" | "failed" | "unknown" | null;
  dialNote?: string;
  /** Who/what answered: live person vs voicemail (Answering Machine Detection). */
  answeredBy?: "human" | "voicemail" | "fax" | "unknown" | null;
  /** Approximate seconds the line rang before it was answered / gave up. */
  ringSeconds?: number | null;
  /** What the answering side said on the test call (speech transcript), when captured. */
  heard?: string | null;
  /** The carrier answered with a "not in service / disconnected" recording. */
  notInService?: boolean;
}

/** All phone/tracking numbers found across the property's platforms. */
export interface PhoneInventory {
  numbers: PhoneNumberEntry[];
  collectedAt: string;
  /** True once a dial test (Twilio) has been run against these numbers. */
  dialTested?: boolean;
  /**
   * When the dial test ran (ISO). Surfaced as a caveat so a "voicemail" result
   * can be judged against office hours — after-hours voicemail is expected, so
   * it's only a lead-leak signal when the call landed during posted hours.
   */
  dialTestedAt?: string;
  /**
   * The property's Google Business Profile hours (day -> "9 AM–5 PM"), captured
   * at audit time. Used with dialTestedAt + the property's timezone to auto-flag
   * whether the dial-test landed during or outside office hours.
   */
  officeHours?: Record<string, string>;
  /**
   * How many distinct WEBSITE numbers were found before capping the row. A
   * call-tracking / dynamic-number-insertion site exposes many; we show a few
   * representative ones. When this exceeds the shown count, the panel notes it.
   */
  websiteTrackingFound?: number;
}

export interface MarketingAuditResult {
  criticalIssues: MarketingCriticalIssue[];
  consistency: MarketingConsistencyRow[];
  /** Same structured-card format as the SEO/LLM audits, for visual consistency. */
  recommendations: AuditRecommendations;
  summary: string[];
  /** Echoes the URLs audited, for the report header. */
  sources: { website?: string; apartments?: string; google?: string };
  /** Phone/tracking numbers found across website, GBP, and Apartments.com. */
  phones?: PhoneInventory;
  /**
   * Cells the team had manually flagged as an Issue that THIS run detected as
   * genuinely fixed (the auto value became green): the override was auto-cleared
   * and the cell now shows Good. Surfaced as a "resolved since you flagged it"
   * note so the cure is visible and accountable.
   */
  overrideResolutions?: { label: string; platform: "apartments" | "google" | "website" }[];
  /** Why the direct (Bright Data) Apartments.com read failed this run, if it did. */
  aptReadError?: string | null;
  /** Set when the direct read failed but the last good read (this date) filled the column. */
  aptReadCachedFrom?: string | null;
  /** Why the Apartments.com photo review failed (team-only note). */
  aptPhotoError?: string | null;
  timestamp: string;
}

const ROSTER_KEY = "cres-roster";
const LEGACY_PROPERTY_KEY = "cres-property";

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const meridianDefaults: Omit<Property, "id"> = {
  name: "The Meridian",
  address: "4821 Harbor View Dr, Miami FL 33131",
  units: 120,
  priceMin: 2400,
  priceMax: 3400,
  yearBuilt: 2018,
  amenities: [
    "Rooftop pool",
    "Fitness center",
    "Concierge",
    "EV charging",
    "Pet-friendly (2 pet max, 50lb limit)",
    "In-unit W/D",
    "Private balconies",
    "Co-working lounge",
    "Gated parking",
    "Package lockers",
  ],
  nearBy:
    "0.4mi to Brickell City Centre, 0.8mi to Brickell Metro, walkable to Whole Foods",
  description:
    "Modern luxury multifamily community in the heart of Miami's Brickell neighborhood. Studios to 3-bedrooms, open floor plans, floor-to-ceiling windows, city and bay views.",
  managerName: "Sarah Chen",
};

export const blankProperty: Omit<Property, "id"> = {
  name: "New Property",
  address: "",
  units: 0,
  priceMin: 0,
  priceMax: 0,
  yearBuilt: new Date().getFullYear(),
  amenities: [],
  nearBy: "",
  description: "",
  managerName: "",
  website: "",
  gbpUrl: "",
};

export function makeDefaultProperty(): Property {
  return { id: newId(), ...meridianDefaults };
}

export const defaultProperty: Property = { id: "demo-meridian", ...meridianDefaults };

interface Roster {
  properties: Property[];
  activeId: string;
}

function makeInitialRoster(): Roster {
  const p = makeDefaultProperty();
  return { properties: [p], activeId: p.id };
}

function loadRoster(): Roster {
  try {
    const raw = localStorage.getItem(ROSTER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Roster;
      if (parsed && Array.isArray(parsed.properties) && parsed.properties.length > 0) {
        const hasActive = parsed.properties.some((p) => p.id === parsed.activeId);
        return {
          properties: parsed.properties,
          activeId: hasActive ? parsed.activeId : parsed.properties[0].id,
        };
      }
    }
    const legacy = localStorage.getItem(LEGACY_PROPERTY_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as Partial<Property>;
      const migrated: Property = { id: newId(), ...meridianDefaults, ...parsed };
      const roster: Roster = { properties: [migrated], activeId: migrated.id };
      localStorage.setItem(ROSTER_KEY, JSON.stringify(roster));
      localStorage.removeItem(LEGACY_PROPERTY_KEY);
      return roster;
    }
  } catch {
    /* ignore corrupted storage */
  }
  return makeInitialRoster();
}

function saveRoster(r: Roster) {
  try {
    localStorage.setItem(ROSTER_KEY, JSON.stringify(r));
  } catch {
    /* ignore quota errors */
  }
}

// ---------------------------------------------------------------------------
// Cross-device sync (shared Postgres via /api/roster)
//
// The roster is mirrored to a shared server store so every device on the team
// sees the same properties. Sync is per-property: only the records that changed
// are pushed, so two people editing different properties never clobber. Which
// property you're VIEWING (activeId) stays per-device and is never synced.
// localStorage remains the fast local cache + offline fallback.
// ---------------------------------------------------------------------------

/**
 * Given the previous and next property arrays, decide which records to push and
 * which to delete. Relies on the hook's immutable-update convention: an
 * unchanged property keeps the SAME object reference, so a reference change (or
 * a brand-new id) means "upsert" and a dropped id means "delete". Pure —
 * unit-tested.
 */
export function diffRosterProperties(
  prev: Property[],
  next: Property[]
): { upsertIds: string[]; deleteIds: string[] } {
  const prevById = new Map(prev.map((p) => [p.id, p]));
  const nextIds = new Set(next.map((p) => p.id));
  const upsertIds: string[] = [];
  for (const p of next) {
    const before = prevById.get(p.id);
    if (!before || before !== p) upsertIds.push(p.id);
  }
  const deleteIds: string[] = [];
  for (const p of prev) if (!nextIds.has(p.id)) deleteIds.push(p.id);
  return { upsertIds, deleteIds };
}

type ServerRosterResponse = { enabled: boolean; properties: Property[] };

async function serverGet(): Promise<ServerRosterResponse> {
  try {
    const r = await fetch("/api/roster", { method: "GET", cache: "no-store" });
    if (!r.ok) return { enabled: false, properties: [] };
    const j = (await r.json()) as Partial<ServerRosterResponse>;
    return {
      enabled: !!j.enabled,
      properties: Array.isArray(j.properties) ? (j.properties as Property[]) : [],
    };
  } catch {
    return { enabled: false, properties: [] };
  }
}

async function serverUpsert(properties: Property[]): Promise<boolean> {
  if (!properties.length) return true;
  try {
    const r = await fetch("/api/roster", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ properties }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function serverDelete(id: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/roster?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    return r.ok;
  } catch {
    return false;
  }
}

/** Sync status surfaced to the UI so the team can trust their data is saved. */
export type SyncState = "off" | "saving" | "synced" | "error";

export function buildSystemPrompt(p: Property): string {
  const amenities = p.amenities.length ? p.amenities.join(", ") : "(none specified)";
  return `You are a marketing AI assistant for CRES Property Management. The property is ${p.name}, a ${p.units}-unit luxury multifamily at ${p.address}. Units: studios to 3BR, $${p.priceMin.toLocaleString()}–$${p.priceMax.toLocaleString()}/mo. Amenities: ${amenities}. Location: ${p.nearBy}. Built ${p.yearBuilt}. Manager: ${p.managerName}. Be professional, specific, and compelling. No em dashes or hyphens as punctuation in flowing text.`;
}

export function buildPropContext(p: Property): string {
  const amenities = p.amenities.slice(0, 8).join(", ");
  return `The property is ${p.name}, ${p.address}. ${p.units}-unit luxury multifamily. $${p.priceMin.toLocaleString()}–$${p.priceMax.toLocaleString()}/mo. Amenities: ${amenities}. Location: ${p.nearBy}.`;
}

export function useRoster() {
  const initial = makeInitialRoster();
  const [roster, setRoster] = useState<Roster>(initial);
  const [hydrated, setHydrated] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>("off");

  // Latest roster, readable synchronously from callbacks/effects without a
  // stale closure — the sync diff and the batch-enrichment loop both need it.
  const rosterRef = useRef<Roster>(initial);
  const serverEnabledRef = useRef(false);
  // Pending server work, coalesced into one debounced flush.
  const dirtyRef = useRef<Set<string>>(new Set());
  const delRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryRef = useRef(0);

  const flush = useCallback(async () => {
    const ids = Array.from(dirtyRef.current);
    const dels = Array.from(delRef.current);
    if (!ids.length && !dels.length) return;
    // Optimistically clear the queues; anything that FAILS below is RE-QUEUED so a
    // write is never lost. A Railway redeploy (every code push triggers one) or a
    // brief Postgres blip mid-save used to drop the change and leave the chip stuck
    // on "Sync error" forever — now it retries with backoff and self-heals.
    dirtyRef.current = new Set();
    delRef.current = new Set();
    const props = ids
      .map((id) => rosterRef.current.properties.find((p) => p.id === id))
      .filter((p): p is Property => !!p);
    const [upOk, ...delOks] = await Promise.all([
      serverUpsert(props),
      ...dels.map((id) => serverDelete(id)),
    ]);
    const upsertFailed = props.length > 0 && !upOk;
    const failedDels = dels.filter((_, i) => !delOks[i]);
    if (upsertFailed || failedDels.length) {
      if (upsertFailed) for (const id of ids) dirtyRef.current.add(id);
      for (const id of failedDels) delRef.current.add(id);
      setSyncState("error");
      // Backoff retry, capped — a persistent outage stops retrying but keeps the
      // work queued, so the next edit (which resets the counter) tries again.
      if (retryRef.current < 5) {
        retryRef.current += 1;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(flush, Math.min(2000 * retryRef.current, 15000));
      }
      return;
    }
    retryRef.current = 0;
    // Only settle to "synced" when nothing new queued while this flush was in flight.
    if (dirtyRef.current.size === 0 && delRef.current.size === 0) setSyncState("synced");
  }, []);

  const scheduleSync = useCallback(
    (prev: Roster, next: Roster) => {
      if (!serverEnabledRef.current) return;
      const { upsertIds, deleteIds } = diffRosterProperties(prev.properties, next.properties);
      if (!upsertIds.length && !deleteIds.length) return;
      for (const id of upsertIds) {
        dirtyRef.current.add(id);
        delRef.current.delete(id);
      }
      for (const id of deleteIds) {
        delRef.current.add(id);
        dirtyRef.current.delete(id);
      }
      retryRef.current = 0; // a fresh edit resets the backoff so it retries promptly
      setSyncState("saving");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, 700);
    },
    [flush]
  );

  // Persist a new roster: local state + localStorage cache + server sync.
  const commit = useCallback(
    (next: Roster) => {
      const prev = rosterRef.current;
      rosterRef.current = next;
      setRoster(next);
      saveRoster(next);
      scheduleSync(prev, next);
    },
    [scheduleSync]
  );

  // Adopt state that CAME FROM the server (or the initial local load): update
  // local state + cache WITHOUT echoing it back to the server.
  const commitLocal = useCallback((next: Roster) => {
    rosterRef.current = next;
    setRoster(next);
    saveRoster(next);
  }, []);

  const persist = commit;

  // Mount: render the local cache immediately, then reconcile with the server.
  // If the server has data it is the source of truth (adopt it, keeping THIS
  // device's active selection). If the server is empty, seed it from local. No
  // DATABASE_URL -> serverGet reports disabled and we stay local-only.
  useEffect(() => {
    const local = loadRoster();
    commitLocal(local);
    setHydrated(true);
    (async () => {
      const { enabled, properties } = await serverGet();
      serverEnabledRef.current = enabled;
      if (!enabled) {
        setSyncState("off");
        return;
      }
      if (properties.length > 0) {
        const activeId = properties.some((p) => p.id === local.activeId)
          ? local.activeId
          : properties[0].id;
        commitLocal({ properties, activeId });
        setSyncState("synced");
      } else {
        const ok = await serverUpsert(local.properties);
        setSyncState(ok ? "synced" : "error");
      }
    })();
  }, [commitLocal]);

  // Re-pull when the tab regains focus so a device sees teammates' changes.
  // Server wins, except for ids whose local edit is still pending (in flight).
  useEffect(() => {
    const onFocus = async () => {
      if (!serverEnabledRef.current) return;
      // Returning to the tab retries any writes stuck from an earlier outage, so a
      // "Sync error" that outlasted the backoff clears the moment you come back.
      if (dirtyRef.current.size || delRef.current.size) {
        retryRef.current = 0;
        flush();
      }
      const { enabled, properties } = await serverGet();
      if (!enabled) return;
      const pending = new Set([...dirtyRef.current, ...delRef.current]);
      const cur = rosterRef.current;
      const merged = properties.filter((p) => !pending.has(p.id));
      for (const id of pending) {
        const localP = cur.properties.find((p) => p.id === id);
        if (localP) merged.push(localP);
      }
      if (!merged.length) return; // never blank the roster on a bad read
      const activeId = merged.some((p) => p.id === cur.activeId) ? cur.activeId : merged[0].id;
      commitLocal({ properties: merged, activeId });
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [commitLocal, flush]);

  const activeProperty =
    roster.properties.find((p) => p.id === roster.activeId) || roster.properties[0];

  const setActive = useCallback(
    (id: string) => {
      if (!roster.properties.some((p) => p.id === id)) return;
      persist({ ...roster, activeId: id });
    },
    [persist, roster]
  );

  const updateActive = useCallback(
    (p: Property) => {
      const updated = { ...p, id: activeProperty.id };
      persist({
        ...roster,
        properties: roster.properties.map((x) => (x.id === activeProperty.id ? updated : x)),
      });
    },
    [persist, roster, activeProperty.id]
  );

  /**
   * Apply a partial update to a property by id. Used by batch enrichment
   * and audit-time auto-capture. Patches are shallow-merged — existing
   * fields not present in the patch are preserved.
   *
   * Reads the latest roster from rosterRef (never a stale closure), so the
   * batch-enrichment loop's rapid successive patches each build on the prior
   * one instead of clobbering from a shared stale snapshot. Routes through
   * commit() so the change also syncs to the shared server store.
   */
  const updatePropertyById = useCallback(
    (id: string, patch: Partial<Property>) => {
      const prev = rosterRef.current;
      const target = prev.properties.find((p) => p.id === id);
      if (!target) return;
      const merged: Property = { ...target, ...patch, id: target.id };
      commit({
        ...prev,
        properties: prev.properties.map((x) => (x.id === id ? merged : x)),
      });
    },
    [commit]
  );

  const addProperty = useCallback(
    (seed?: Partial<Omit<Property, "id">>) => {
      const created: Property = { id: newId(), ...blankProperty, ...seed };
      const next: Roster = {
        properties: [...roster.properties, created],
        activeId: created.id,
      };
      persist(next);
      return created;
    },
    [persist, roster]
  );

  const deleteProperty = useCallback(
    (id: string) => {
      if (roster.properties.length <= 1) return;
      const remaining = roster.properties.filter((p) => p.id !== id);
      const nextActive = roster.activeId === id ? remaining[0].id : roster.activeId;
      persist({ properties: remaining, activeId: nextActive });
    },
    [persist, roster]
  );

  const clearRoster = useCallback(() => {
    const fresh = makeInitialRoster();
    persist(fresh);
  }, [persist]);

  const resetActiveToDemo = useCallback(() => {
    const reset: Property = { id: activeProperty.id, ...meridianDefaults };
    persist({
      ...roster,
      properties: roster.properties.map((x) => (x.id === activeProperty.id ? reset : x)),
    });
  }, [persist, roster, activeProperty.id]);

  const exportProperty = useCallback((id?: string): string => {
    const target = roster.properties.find((p) => p.id === (id ?? activeProperty.id));
    if (!target) return "{}";
    const { id: _omit, ...rest } = target;
    return JSON.stringify(rest, null, 2);
  }, [roster, activeProperty.id]);

  /**
   * Export the ENTIRE roster — every property with its full audit history —
   * as a JSON array (ids stripped). importProperty() accepts this array
   * directly, so it doubles as a full backup and a device-to-device /
   * teammate transfer (e.g. moving data from a local dev URL to the hosted
   * site, which has separate per-origin browser storage).
   */
  const exportRoster = useCallback((): string => {
    const all = roster.properties.map(({ id: _omit, ...rest }) => rest);
    return JSON.stringify(all, null, 2);
  }, [roster]);

  const importProperty = useCallback(
    (
      json: string,
      opts?: { mode?: "append" | "merge" | "replace" }
    ): { added: number; updated: number; removed: number; first: Property } => {
      const parsed = JSON.parse(json);
      const items: Partial<Property>[] = Array.isArray(parsed) ? parsed : [parsed];
      if (items.length === 0) throw new Error("File contains no properties");

      items.forEach((item, i) => {
        if (!item || typeof item !== "object") {
          throw new Error(`Entry ${i + 1} is not an object`);
        }
        if (typeof item.name !== "string" || !item.name.trim()) {
          throw new Error(`Entry ${i + 1} is missing a "name" field`);
        }
      });

      const mode = opts?.mode ?? "append";

      // REPLACE mode: discard current roster, build fresh from file
      if (mode === "replace") {
        const created: Property[] = items.map(
          (item) =>
            ({
              ...blankProperty,
              ...item,
              amenities: Array.isArray(item.amenities) ? item.amenities : [],
              id: newId(),
            }) as Property
        );
        const removed = roster.properties.length;
        persist({ properties: created, activeId: created[0].id });
        return { added: created.length, updated: 0, removed, first: created[0] };
      }

      // APPEND / MERGE
      const norm = (s: string) => s.trim().toLowerCase();
      const nextProperties = [...roster.properties];
      const indexByName = new Map<string, number>();
      nextProperties.forEach((p, i) => indexByName.set(norm(p.name), i));

      let added = 0;
      let updated = 0;
      let firstId: string | null = null;

      for (const item of items) {
        const key = norm(item.name as string);
        const existingIdx = mode === "merge" ? indexByName.get(key) : undefined;

        if (existingIdx !== undefined) {
          const keepId = nextProperties[existingIdx].id;
          const replaced: Property = {
            ...blankProperty,
            ...item,
            amenities: Array.isArray(item.amenities) ? item.amenities : [],
            id: keepId,
          } as Property;
          nextProperties[existingIdx] = replaced;
          if (!firstId) firstId = keepId;
          updated++;
        } else {
          const created: Property = {
            ...blankProperty,
            ...item,
            amenities: Array.isArray(item.amenities) ? item.amenities : [],
            id: newId(),
          } as Property;
          nextProperties.push(created);
          indexByName.set(key, nextProperties.length - 1);
          if (!firstId) firstId = created.id;
          added++;
        }
      }

      persist({ properties: nextProperties, activeId: firstId || roster.activeId });
      const first =
        nextProperties.find((p) => p.id === firstId) || nextProperties[0];
      return { added, updated, removed: 0, first };
    },
    [persist, roster]
  );

  return {
    properties: roster.properties,
    property: activeProperty,
    setActive,
    updateActive,
    updatePropertyById,
    addProperty,
    deleteProperty,
    clearRoster,
    resetActiveToDemo,
    exportProperty,
    exportRoster,
    importProperty,
    hydrated,
    syncState,
  };
}

function emitSpend(detail: {
  source: "anthropic" | "serpapi";
  cost: number;
  searches?: number;
  webSearches?: number;
  inputTokens?: number;
  outputTokens?: number;
}) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("cres-spend", { detail }));
  }
}

export async function callSerp(opts: {
  query?: string;
  location?: string;
  engine?: "google" | "google_maps" | "google_maps_reviews" | "google_maps_photos" | "google_autocomplete";
  data_id?: string;
  sort_by?: string;
  next_page_token?: string;
  /** Precise search origin "@lat,lng,zoom" (e.g. "@39.68,-104.9,14z") — localizes the
   *  Map Pack to the property's exact spot instead of the whole city. */
  ll?: string;
}) {
  const r = await fetch("/api/serp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  if (!r.ok) {
    const err = await r.json().catch(() => ({ error: "SerpAPI request failed" }));
    // SerpAPI is out of monthly searches — broadcast so the UI can show a clear
    // "market-data service out of searches" banner instead of letting every Google
    // cell silently degrade to "Requires Client Verification".
    if (
      typeof window !== "undefined" &&
      ((err as { quotaExhausted?: boolean }).quotaExhausted ||
        /run out of searches|out of searches/i.test(String((err as { error?: string }).error || "")))
    ) {
      window.dispatchEvent(new CustomEvent("cres-serp-quota"));
    }
    throw new Error(err.error || `SerpAPI failed (${r.status})`);
  }
  const data = await r.json();
  if (data?._meta) {
    emitSpend({
      source: "serpapi",
      cost: data._meta.cost || 0,
      searches: data._meta.searches || 1,
    });
  }
  return data;
}

/**
 * Render one or more URLs with a real headless browser (server-side) and get
 * back the page text. Penetrates JS-rendered and bot-protected property/ILS
 * sites that a plain fetch (or Claude's web_fetch) can't read.
 */
export async function callFetch(opts: {
  url: string;
  follow?: boolean;
  maxPages?: number;
}): Promise<{
  pages: { url: string; status: number | null; text: string; seo?: Omit<PageSeo, "url" | "status">; seoUnblocked?: boolean }[];
  images?: string[];
  /** Office hours read deterministically from the rendered DOM (footer/widget/JSON-LD). */
  officeHoursHtml?: Record<string, string> | null;
  /** True when any rendered page shows a self-guided virtual tour (host embed or tour phrase). */
  virtualTour?: boolean;
  /** FAQ page URL found among ALL home-page links (hidden nav dropdowns included). */
  faqUrl?: string | null;
  /** The site's Contact page link from the home page (hours usually live there). */
  contactUrl?: string | null;
  error?: string;
}> {
  const r = await fetch("/api/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  const data = await r.json().catch(() => ({ pages: [], error: "Render request failed" }));
  if (!r.ok && !data.pages) {
    throw new Error(data.error || `Render failed (${r.status})`);
  }
  return data;
}

export async function callAI(opts: {
  prompt: string;
  system?: string;
  maxTokens?: number;
  useWebSearch?: boolean;
  webFetch?: boolean;
  images?: string[];
}) {
  // Retry transient upstream failures with exponential backoff. Anthropic
  // returns 529 "overloaded" fairly often under load; without a retry a single
  // blip throws, and callers like the Marketing Audit's photo vision passes
  // swallow that in a catch — silently degrading a real photo grade to
  // "quality not assessed". Only transient statuses (overload / rate limit /
  // gateway) and network errors are retried; a 400/401/404 is permanent and
  // fails fast.
  const RETRYABLE = new Set([429, 502, 503, 504, 529]);
  const maxAttempts = 4;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const backoff = (n: number) => 700 * 2 ** (n - 1) + Math.floor(Math.random() * 250);
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let r: Response;
    try {
      r = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts),
      });
    } catch (e) {
      // Network-level failure — transient, retry.
      lastError = e instanceof Error ? e : new Error("Network request failed");
      if (attempt < maxAttempts) {
        await sleep(backoff(attempt));
        continue;
      }
      throw lastError;
    }

    if (r.ok) {
      const data = await r.json();
      if (data?._meta) {
        emitSpend({
          source: "anthropic",
          cost: data._meta.cost || 0,
          inputTokens: data._meta.input_tokens || 0,
          outputTokens: data._meta.output_tokens || 0,
          webSearches: data._meta.web_searches || 0,
        });
      }
      return data;
    }

    const err = await r.json().catch(() => ({ error: "Request failed" }));
    const message = err.error || `Request failed (${r.status})`;
    if (RETRYABLE.has(r.status) && attempt < maxAttempts) {
      lastError = new Error(message);
      await sleep(backoff(attempt));
      continue;
    }
    throw new Error(message);
  }
  throw lastError || new Error("Request failed");
}

interface SpendState {
  anthropicCost: number;
  serpCost: number;
  anthropicCalls: number;
  serpCalls: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  totalSearches: number;
}

const EMPTY_SPEND: SpendState = {
  anthropicCost: 0,
  serpCost: 0,
  anthropicCalls: 0,
  serpCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  webSearches: 0,
  totalSearches: 0,
};

const SPEND_KEY = "cres-session-spend";

export function useSessionSpend() {
  const [spend, setSpend] = useState<SpendState>(EMPTY_SPEND);

  useEffect(() => {
    // Restore from sessionStorage on mount
    try {
      const raw = sessionStorage.getItem(SPEND_KEY);
      if (raw) setSpend(JSON.parse(raw));
    } catch {
      /* ignore */
    }

    const handler = (e: Event) => {
      const ev = e as CustomEvent;
      const d = ev.detail || {};
      setSpend((prev) => {
        const next: SpendState =
          d.source === "anthropic"
            ? {
                ...prev,
                anthropicCost: prev.anthropicCost + (d.cost || 0),
                anthropicCalls: prev.anthropicCalls + 1,
                inputTokens: prev.inputTokens + (d.inputTokens || 0),
                outputTokens: prev.outputTokens + (d.outputTokens || 0),
                webSearches: prev.webSearches + (d.webSearches || 0),
              }
            : {
                ...prev,
                serpCost: prev.serpCost + (d.cost || 0),
                serpCalls: prev.serpCalls + 1,
                totalSearches: prev.totalSearches + (d.searches || 1),
              };
        try {
          sessionStorage.setItem(SPEND_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    };
    window.addEventListener("cres-spend", handler);
    return () => window.removeEventListener("cres-spend", handler);
  }, []);

  const reset = useCallback(() => {
    setSpend(EMPTY_SPEND);
    try {
      sessionStorage.removeItem(SPEND_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  return { spend, reset };
}
