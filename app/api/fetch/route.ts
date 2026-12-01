import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { specialFromHtml } from "@/lib/detectors";
import { detectLeasingPlatform, virtualTourFromHtml, onlineApplicationFromHtml, faqLinkFromLinks, seoFromRawHtml } from "@/lib/website-features";
import { officeHoursFromHtml } from "@/lib/hours";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Resolve the installed Chromium executable directly from the Playwright
 * browser cache. The Next dev server's Playwright sometimes fails its internal
 * "Executable doesn't exist" check even when the binary IS present (a flaky
 * resolution under Turbopack), so we find the real exe ourselves and pass it as
 * executablePath, bypassing that check entirely. Returns undefined if nothing
 * is found, in which case we fall back to Playwright's own resolution.
 */
function resolveChromiumExe(): string | undefined {
  const base = path.join(
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
      process.env.LOCALAPPDATA ||
      path.join(os.homedir(), "AppData", "Local"),
    process.env.PLAYWRIGHT_BROWSERS_PATH ? "" : "ms-playwright"
  );
  // (dir, relative exe path) — prefer the lightweight headless shell.
  const variants: [RegExp, string[]][] = [
    [/^chromium_headless_shell-/, ["chrome-headless-shell-win64", "chrome-headless-shell.exe"]],
    [/^chromium_headless_shell-/, ["chrome-headless-shell-linux", "chrome-headless-shell"]],
    [/^chromium-/, ["chrome-win", "chrome.exe"]],
    [/^chromium-/, ["chrome-linux", "chrome"]],
  ];
  try {
    const dirs = fs.readdirSync(base);
    for (const [re, rel] of variants) {
      for (const d of dirs) {
        if (!re.test(d)) continue;
        const exe = path.join(base, d, ...rel);
        if (fs.existsSync(exe)) return exe;
      }
    }
  } catch {
    /* ignore — fall back to Playwright's own resolution */
  }
  return undefined;
}

interface FetchRequest {
  url: string;
  /** Follow the real nav links found on the page and render those too. */
  follow?: boolean;
  /** Max total pages to render when following (includes the start page). */
  maxPages?: number;
}

/** On-page SEO facts extracted per rendered page (see the render() evaluate). */
type PageSeoData = {
  title: string;
  metaDescription: string;
  h1Count: number;
  h1Text: string;
  hasCanonical: boolean;
  hasSchema: boolean;
  internalLinks: number;
  wordCount: number;
};

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Nav links worth following on an apartment site.
const NAV_RE =
  /floor|plan|amenit|photo|galler|tour|contact|apply|special|concession|pet|faq|lease|availab|neighbor|pricing|gallery/i;

const PAGE_TEXT_CAP = 14000;

/**
 * Fetch a URL through Bright Data's Web Unlocker — residential IPs that defeat
 * Cloudflare and return the real HTML. This is the only reliable way to read a
 * bot-protected site (e.g. a JS-injected specials popup) from a datacenter like
 * Railway, where our own headless browser gets a 403 challenge and Claude's
 * web_fetch strips the embedded JSON. Verified live: returns the full page
 * (including the specials data) in ~9s. Gated on BRIGHTDATA_API_TOKEN +
 * BRIGHTDATA_ZONE — no creds means unchanged behavior. Works for ANY
 * bot-protected site, not one specific marketing tool.
 */
async function fetchViaUnblockService(url: string): Promise<string | null> {
  const token = process.env.BRIGHTDATA_API_TOKEN;
  const zone = process.env.BRIGHTDATA_ZONE;
  if (!token || !zone) return null;
  try {
    const r = await fetch("https://api.brightdata.com/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ zone, url, format: "raw" }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) return null;
    const html = await r.text();
    return html && html.length > 200 ? html : null;
  } catch {
    return null;
  }
}

// specialFromHtml (pull a concession out of raw HTML) now lives in @/lib/detectors
// as the single source of truth (shared with the audit + covered by tests).

/** Strip a rendered HTML document to readable text (scripts/styles removed). */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when a rendered page looks like a bot-challenge wall, not the real site. */
function looksBotBlocked(status: number | null, text: string): boolean {
  if (status === 403) return true;
  if (text.replace(/\s+/g, "").length < 200) return true;
  return /performing security verification|challenges\.cloudflare|checking your browser|verify you are (a )?human|are not a bot|enable javascript and cookies|attention required/i.test(
    text
  );
}

function normUrl(u: string): string {
  const t = (u || "").trim();
  if (!t) return "";
  return t.startsWith("http") ? t : `https://${t}`;
}

export async function POST(req: NextRequest) {
  let body: FetchRequest;
  try {
    body = (await req.json()) as FetchRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const start = normUrl(body.url);
  if (!start) return NextResponse.json({ error: "Missing 'url'" }, { status: 400 });
  const maxPages = Math.min(Math.max(body.maxPages || 1, 1), 10);

  // Lazy import so the bundle stays light and build doesn't choke on the
  // native module (kept external in next.config).
  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    return NextResponse.json(
      { error: "Headless browser not available. Run: npx playwright install chromium" },
      { status: 500 }
    );
  }

  // Launch is INTERMITTENTLY flaky on the Windows dev server: the same binary
  // launches fine one moment and throws "Executable doesn't exist" the next
  // (antivirus briefly locking the 203MB exe, or a Turbopack resolution race).
  // Since it works "every other time", retrying a few times with a short pause
  // makes it succeed nearly always. Re-resolve the exe each attempt too.
  let browser;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4 && !browser; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      const executablePath = resolveChromiumExe();
      browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
    } catch (e) {
      lastErr = e;
    }
  }
  if (!browser) {
    // Graceful: return 200 with no pages so the audit degrades to "verify
    // live" amber instead of a hard failure.
    const msg = lastErr instanceof Error ? lastErr.message.split("\n")[0] : "launch failed";
    return NextResponse.json({
      pages: [],
      error: `Headless browser failed to launch after 4 attempts: ${msg}. Run "npx playwright install chromium" and restart the dev server.`,
    });
  }
  const pages: { url: string; status: number | null; text: string; seo?: PageSeoData; seoUnblocked?: boolean }[] = [];
  // Images collected separately by source: a GALLERY/PHOTOS page best represents the
  // property, so its images are graded FIRST — otherwise a floor-plans/amenities
  // start page fills the cap with diagrams and the photo grade says "no interior
  // photography" when a full professional gallery exists.
  const galleryImages: string[] = [];
  const otherImages: string[] = [];
  const MAX_IMAGES = 12;
  const GALLERY_IMG_RE = /gallery|photos?/i;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  // TIME LIMITS. Playwright's evaluate()/content() have no timeout of their own, and
  // Orchard Park's /contact page has an embedded frame whose evaluate() never returns,
  // so the crawl (and the whole Marketing Audit) hung for minutes. Every page read is
  // now bounded, each page has a hard budget, and the crawl has an overall deadline.
  const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> => {
    let t: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      p,
      new Promise<T>((_, reject) => {
        t = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]).finally(() => clearTimeout(t));
  };
  // Homepage may also wait on the Bright Data rescue (up to 60s); other pages are quick.
  const PAGE_BUDGET_HOME_MS = 95000;
  const PAGE_BUDGET_MS = 30000;
  const CRAWL_DEADLINE_MS = 150000; // stop opening new pages after this
  const crawlStarted = Date.now();
  try {
    // Each page gets a FRESH context. The target sites flag rapid sequential
    // navigations within one session (2nd+ nav returns 403), but a fresh
    // context per page behaves like a first-time visitor and gets through.
    const render = (target: string, wantLinks: boolean, pollLate = false) => {
      const budget = pollLate ? PAGE_BUDGET_HOME_MS : PAGE_BUDGET_MS;
      // Belt and braces: the page is also force-closed at its budget inside renderPage.
      return withTimeout(renderPage(target, wantLinks, pollLate, budget), budget + 5000, `rendering ${target}`);
    };
    const renderPage = async (target: string, wantLinks: boolean, pollLate: boolean, budget: number) => {
      const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1366, height: 900 } });
      // Closing the context at the budget makes any hung evaluate() reject, so the page
      // fails fast instead of blocking the crawl.
      const killer = setTimeout(() => {
        ctx.close().catch(() => {});
      }, budget);
      await ctx.route("**/*", (route) => {
        const t = route.request().resourceType();
        if (t === "image" || t === "media" || t === "font") route.abort();
        else route.continue();
      });
      const page = await ctx.newPage();
      try {
        const resp = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 22000 });
        if (pollLate) {
          // Wait for LATE-injected content — specials/concession popups that
          // Entrata/NurtureBoss inject SECONDS after the page looks done. Poll up
          // to ~10s and break the moment a special appears. Do NOT break on "DOM
          // settled": the popup lands AFTER the page settles, so a settle-break
          // stops too early and misses it (the production bug that hid the
          // concession — locally the popup loaded fast enough to beat the settle,
          // on Railway's slower network it didn't). No concession => waits the
          // full window then captures whatever's there. HINT excludes the bare
          // word "special" so "special features" in main content can't trip it.
          const HINT =
            /waived|half.?off|free rent|month.?free|weeks?\s+free|\d+%\s*off|\$\d[\d,]*\s*off|limited.?time\s+special|move.?in\s+special|reduced deposit|rent special|deposit special/i;
          for (let poll = 0; poll < 12; poll++) {
            await page.waitForTimeout(800);
            const cur: string = await page.evaluate(() => document.body?.innerText || "");
            if (HINT.test(cur)) break; // special appeared — capture now
          }
        } else {
          await page.waitForTimeout(3500); // let client-side widgets + challenge resolve
        }
        const text: string = await page.evaluate(() => document.body?.innerText || "");
        // Also pull text from iframes. Some marketing tools render the
        // specials/concession popup (and chat/lead widgets) inside a
        // cross-origin iframe, which document.body.innerText does NOT include.
        // Playwright can read each frame's content, so an iframe-based concession
        // banner isn't missed. Best-effort: skip frames that block eval.
        let frameText = "";
        try {
          for (const f of page.frames()) {
            if (f === page.mainFrame()) continue;
            try {
              const ft: string = await withTimeout(f.evaluate(() => document.body?.innerText || ""), 4000, "frame read");
              if (ft && ft.trim().length > 20) frameText += "\n" + ft.trim();
            } catch {
              /* frame blocked eval — skip it */
            }
          }
        } catch {
          /* ignore frame enumeration errors */
        }
        let pageText = frameText ? `${text}\n\n[EMBEDDED WIDGETS]\n${frameText}` : text;
        const pageStatus = resp ? resp.status() : null;
        // Detect the LEASING PLATFORM from the raw HTML (its embed scripts/iframes —
        // e.g. Funnel, RentCafe, Entrata). Only for the homepage (pollLate) and only
        // its resource URLs, so we can infer the platform's standard capabilities
        // (online application, tour scheduling, availability) even when those live in
        // a JS widget the crawl can't render as text. page.content() includes the
        // <script src>/<iframe src> tags that document.body.innerText strips.
        // Raw rendered HTML (the DOM). Used for platform detection AND the two
        // deterministic detectors below — both read footers/widgets/JSON-LD that
        // document.body.innerText (the visible-text crawl) drops. Captured for
        // EVERY page so a followed /contact or /amenities page can supply the hours
        // or the virtual-tour signal the homepage lacks.
        let rawHtml = "";
        try {
          rawHtml = await page.content();
        } catch {
          /* ignore — content() can throw on a torn-down page */
        }
        let platform: string | null = null;
        if (pollLate && rawHtml) platform = detectLeasingPlatform(rawHtml);
        // If the browser got a Cloudflare/bot wall (common from Railway's
        // datacenter IP — a 403 "verify you're not a bot" page), we never saw
        // the real site or its JS-injected specials popup. Re-fetch through the
        // residential-IP unblock service (renders JS + defeats Cloudflare) and
        // use that fully-rendered HTML. Gated to the HOMEPAGE (pollLate) — that's
        // where the specials popup is, and it keeps cost to ONE unblock call per
        // audit. We keep the page's real (blocked) status so the existing
        // web_fetch fallback still fills pricing/hours from the other pages; the
        // deterministic concession detector reads this rescued homepage text out
        // of siteText. Only runs when a key is set, so normal sites are untouched.
        // On-page SEO read from the rescued raw HTML (the blocked DOM has none of it).
        let seoUnblocked: ReturnType<typeof seoFromRawHtml> | null = null;
        if (pollLate && looksBotBlocked(pageStatus, pageText)) {
          const html = await fetchViaUnblockService(target);
          if (html) {
            if (!looksBotBlocked(200, htmlToText(html))) seoUnblocked = seoFromRawHtml(html, target);
            const unblocked = htmlToText(html);
            if (unblocked.length > pageText.length) pageText = unblocked;
            // The special is usually in embedded JSON that htmlToText strips —
            // pull it from the raw HTML and append so the audit's concession
            // detector sees it in the page text.
            const special = specialFromHtml(html);
            if (special) pageText += `\n[SPECIAL] ${special}`;
            // The bot wall hid our rendered content, so detect the platform from the
            // rescued raw HTML instead. Prefer the fuller rescued document for the
            // hours / virtual-tour detectors too.
            if (!platform) platform = detectLeasingPlatform(html);
            if (html.length > rawHtml.length) rawHtml = html;
          }
        }
        // Deterministic reads off the rendered DOM (see note above). Built here so
        // the crawler carries them alongside the visible text; the marketing audit
        // is NOT wired to consume them yet.
        const officeHoursHtml = officeHoursFromHtml(rawHtml);
        const virtualTour = virtualTourFromHtml(rawHtml);
        const onlineApplication = onlineApplicationFromHtml(rawHtml);
        let links: { href: string; text: string }[] = [];
        if (wantLinks) {
          links = await page.evaluate(() =>
            Array.from(document.querySelectorAll("a[href]")).map((a) => ({
              href: (a as HTMLAnchorElement).href,
              text: (a.textContent || "").trim().slice(0, 60),
            }))
          );
        }
        // Gallery/marketing photo URLs (resolved absolute) so the caller can
        // hand them to a vision model to grade quality. We abort image *bytes*
        // for speed, but the <img> src/srcset attributes are still in the DOM.
        const images: string[] = await page.evaluate(() => {
          const bad = /logo|icon|sprite|favicon|placeholder|pixel|blank|spacer|loading|avatar|badge|thumb|map|pin/i;
          const out: string[] = [];
          document.querySelectorAll("img").forEach((node) => {
            const img = node as HTMLImageElement;
            let u = "";
            const srcset = img.getAttribute("srcset");
            if (srcset) {
              const cands = srcset.split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
              if (cands.length) u = cands[cands.length - 1]; // largest candidate
            }
            if (!u) u = img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-lazy") || "";
            if (!u || u.startsWith("data:")) return;
            try {
              u = new URL(u, location.href).href;
            } catch {
              return;
            }
            if (/\.svg(\?|$)/i.test(u) || bad.test(u)) return;
            out.push(u);
          });
          return out;
        });
        // On-page SEO facts for the technical audit (title, meta description,
        // H1s, canonical, JSON-LD schema, internal-link count, word count).
        const seo = await page.evaluate(() => {
          const host = location.host;
          const md =
            document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
          const h1s = Array.from(document.querySelectorAll("h1"))
            .map((h) => (h.textContent || "").trim())
            .filter(Boolean);
          let internal = 0;
          document.querySelectorAll("a[href]").forEach((a) => {
            try {
              if (new URL((a as HTMLAnchorElement).href).host === host) internal++;
            } catch {
              /* ignore unparseable href */
            }
          });
          const words = (document.body?.innerText || "").trim().split(/\s+/).filter(Boolean).length;
          return {
            title: (document.title || "").trim(),
            metaDescription: md.trim(),
            h1Count: h1s.length,
            h1Text: h1s[0] || "",
            hasCanonical: !!document.querySelector('link[rel="canonical"]'),
            hasSchema:
              document.querySelectorAll('script[type="application/ld+json"]').length > 0,
            internalLinks: internal,
            wordCount: words,
          };
        });
        return { status: pageStatus, text: pageText.slice(0, PAGE_TEXT_CAP), links, images, seo: seoUnblocked || seo, seoUnblocked: !!seoUnblocked, platform, officeHoursHtml, virtualTour, onlineApplication };
      } finally {
        clearTimeout(killer);
        await withTimeout(ctx.close(), 5000, "closing the page").catch(() => {});
      }
    };

    const collectImages = (imgs: string[] | undefined, isGallery: boolean) => {
      const target = isGallery ? galleryImages : otherImages;
      for (const u of imgs || []) {
        if (target.length >= MAX_IMAGES) break;
        if (!galleryImages.includes(u) && !otherImages.includes(u)) target.push(u);
      }
    };

    // Retry the homepage render too: a launch can succeed but the first nav
    // still flake. An empty homepage blanks the entire website column, so it's
    // worth a second attempt before giving up.
    let home: {
      status: number | null;
      text: string;
      links: { href: string; text: string }[];
      images: string[];
      seo?: PageSeoData;
      seoUnblocked?: boolean;
      platform?: string | null;
      officeHoursHtml?: Record<string, string> | null;
      virtualTour?: boolean;
      onlineApplication?: boolean;
    } = {
      status: null,
      text: "",
      links: [],
      images: [],
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await sleep(1500);
      try {
        home = await render(start, !!body.follow, true);
        if (home.text && home.text.trim().length > 50) break; // got real content
      } catch {
        /* retry once */
      }
    }
    pages.push({ url: start, status: home.status, text: home.text, seo: home.seo, seoUnblocked: home.seoUnblocked });
    collectImages(home.images, GALLERY_IMG_RE.test(start));
    // Deterministic rendered-DOM reads, aggregated across pages: office hours from
    // the FIRST page that yields a map (homepage first), virtual tour true if ANY
    // rendered page shows it. Returned alongside the pages; the marketing audit is
    // NOT wired to consume these yet.
    let officeHoursHtml: Record<string, string> | null = home.officeHoursHtml ?? null;
    let virtualTour = !!home.virtualTour;
    let onlineApplication = !!home.onlineApplication;
    // FAQ page from ALL home-page links, hidden dropdown items included.
    let faqUrl: string | null = null;
    try {
      faqUrl = faqLinkFromLinks(home.links, new URL(start).origin);
    } catch {
      /* ignore */
    }
    // The site's real Contact page link (hours usually live there). The audit's
    // hours fallback used to guess /contact/ and /contact-us/ only, missing
    // Edge 26's /contactus.
    let contactUrl: string | null = null;
    try {
      const origin = new URL(start).origin;
      contactUrl =
        home.links.find((l) => {
          try {
            return new URL(l.href).origin === origin && (/contact/i.test(new URL(l.href).pathname) || /^\s*contact/i.test(l.text || ""));
          } catch {
            return false;
          }
        })?.href || null;
    } catch {
      /* ignore */
    }

    if (body.follow && maxPages > 1) {
      let origin = "";
      try {
        origin = new URL(start).origin;
      } catch {
        /* ignore */
      }
      const seen = new Set<string>([start.replace(/\/+$/, "")]);
      const matched: { href: string; text: string }[] = [];
      for (const l of home.links) {
        let href = l.href;
        try {
          const u = new URL(href);
          if (origin && u.origin !== origin) continue; // same-site only
          href = u.href.split("#")[0].replace(/\/+$/, "");
        } catch {
          continue;
        }
        if (seen.has(href)) continue;
        if (!NAV_RE.test(l.text) && !NAV_RE.test(href)) continue;
        seen.add(href);
        matched.push({ href, text: l.text });
      }
      // Crawl the pages most likely to carry OFFICE HOURS (and the leasing phone) —
      // Contact / Hours / Visit / About — FIRST. JS platforms (Funnel, etc.) often
      // render hours only on their Contact sub-page; without this, a site with many
      // floor-plan/gallery nav links can push Contact past the page budget and we
      // miss the hours (the recurring "couldn't read hours" false flag).
      // Priority: HOURS pages first (contact/hours — the office-hours source), then
      // GALLERY/PHOTOS/floor-plan/virtual-tour pages (their images + features drive
      // the photo grade, pricing, and VT check), then everything else. Otherwise a
      // site with many nav links can push the gallery past the page budget and the
      // photo grade never sees the real photography.
      const HOURS_PAGE_RE = /contact|hours|visit|connect|about/i;
      const GALLERY_PAGE_RE = /gallery|photos?|floor.?plans?|virtual.?tour/i;
      const rank = (m: { href: string; text: string }) =>
        HOURS_PAGE_RE.test(m.href) || HOURS_PAGE_RE.test(m.text)
          ? 0
          : GALLERY_PAGE_RE.test(m.href) || GALLERY_PAGE_RE.test(m.text)
          ? 1
          : 2;
      matched.sort((a, b) => rank(a) - rank(b));
      const candidates = matched.slice(0, maxPages - 1).map((m) => m.href);
      for (const c of candidates) {
        if (Date.now() - crawlStarted > CRAWL_DEADLINE_MS) break; // return what we have
        await sleep(1500); // space out navigations so the site doesn't 403 the session
        try {
          const r = await render(c, false);
          pages.push({ url: c, status: r.status, text: r.text, seo: r.seo });
          collectImages(r.images, GALLERY_IMG_RE.test(c));
          if (!officeHoursHtml && r.officeHoursHtml) officeHoursHtml = r.officeHoursHtml;
          if (r.virtualTour) virtualTour = true;
          if (r.onlineApplication) onlineApplication = true;
        } catch {
          pages.push({ url: c, status: null, text: "" });
        }
      }
    }

    // Gallery/photos-page images first (best represent the property), then the rest.
    const images = [...galleryImages, ...otherImages].slice(0, MAX_IMAGES);
    return NextResponse.json({ pages, images, platform: home.platform ?? null, officeHoursHtml, virtualTour, onlineApplication, faqUrl, contactUrl, _meta: { source: "playwright", pages: pages.length, images: images.length } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Render failed", pages },
      { status: 500 }
    );
  } finally {
    await browser.close();
  }
}
