import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectWebsiteSpecial,
  unbundleReviewTactics,
  specialFromHtml,
  aptAdvertisingFromRawHtml,
  aptConcessionFromRawHtml,
  aptWebsiteLinkFromRawHtml,
  aptHasVirtualTourFromRawHtml,
  recommendsGooglePhotos,
  recommendsNonGoogleFeatureOnGoogle,
  recommendsCreatingConcession,
  recommendsReviewIncentive,
  dropDeadDialedNumbers,
  extractFirstJsonObject,
  promisesFaqRichResult,
  offeredBedroomCounts,
  recInventsFloorplan,
  concessionDeadlinePassed,
  aptMediaCountsFromContent,
  recSetsUpInPlaceTactic,
  reviewTacticsPromptBlock,
  scrubRecClaims,
  reviewTacticsInText,
  isCarrierIntercept,
  classifyHeard,
  speedAssessment,
  psiFixList,
  decodeEntities,
} from "../lib/detectors";
import { missingFindingCards, allFindingCards } from "../lib/coverage";
import { setAsideKey, setAsideKeySet, isSetAside } from "../lib/recs";
import { parseWeekHours, parseHoursToken, reconcileOfficeHours, aptOfficeHoursFromRawHtml, officeHoursFromHtml, aptOfficeHoursFromPageText } from "../lib/hours";
import { detectWebsiteFeatures, detectLeasingPlatform, virtualTourFromHtml, onlineApplicationFromHtml, faqLinkFromLinks } from "../lib/website-features";
import { brightDataRaw } from "../lib/brightdata";
import { buildLocalReviewComparison, selfReviewPosition } from "../lib/review-rank";
import { extractAutocompleteSuggestions, finalizeQuerySet, bedroomGeoQueries, amenityGeoQueries, searchUnitWord, isOffProfileQuery } from "../lib/seo-queries";
import { overrideKey, cellOverride, applyConsistencyOverrides, withCellOverride, effectiveMarketingRecommendations, resolveCuredOverrides, overridesExcludingPlatform } from "../lib/overrides";
import { diffRosterProperties } from "../lib/property";

/**
 * Regression tests for the detectors that historically kept relapsing. Each case
 * is grounded in a real page we audited. If someone (or a future refactor) breaks
 * concession detection or the Apartments.com active-vs-dark logic, `npm test` goes
 * red HERE instead of surfacing weeks later in a client's report.
 */

// ----- Concession detection (website banner / popup text) --------------------

test("concession: detects the real Reserve at Sawmill move-in banner", () => {
  const banner =
    "Move-in Special Lowest Prices of the Season! Limited-Time Specials on Select 2-Bedroom Apartment Homes, Half-Off Security Deposit Waived Application Fees* Schedule Your Tour Today!";
  const note = detectWebsiteSpecial(banner);
  assert.ok(note, "should detect the concession");
  assert.match(note!, /special|half-off|limited-time|waived|free|deposit/i);
});

test("concession: detects other real specials", () => {
  assert.ok(detectWebsiteSpecial("6 Weeks Free on select units! Move in by 8/15."));
  assert.ok(detectWebsiteSpecial("1 Month Free Rent plus 4 Months Free Parking."));
  assert.ok(detectWebsiteSpecial("Move into Station House by July 31 to receive up to $1,875 in Free Rent."));
  assert.ok(detectWebsiteSpecial("$500 off your first full month's rent."));
});

test("concession: does NOT false-fire on ordinary fee/deposit language", () => {
  // These are the traps that must stay null — a standard deposit / app fee / "no specials"
  // is not a concession, and firing here is exactly what over-flagged before.
  assert.equal(detectWebsiteSpecial("A security deposit is required at signing."), null);
  assert.equal(detectWebsiteSpecial("Application fee: $50 per applicant."), null);
  assert.equal(detectWebsiteSpecial("There are no current specials. Contact us for availability."), null);
  assert.equal(detectWebsiteSpecial("Pet deposit and monthly pet rent apply."), null);
  assert.equal(detectWebsiteSpecial(""), null);
});

test("concession: strips a leaked crawl-transcript header from the special (the Forest Cove bug)", () => {
  // The crawl transcript joins pages with "=== <url> (status 200) ===" separators.
  // A greedy match used to reach back across one and prepend "com/ (status 200) ==="
  // to the special AND push the real wording past the length cap ("…OF YOU" truncated).
  const transcript =
    "=== https://forestcovedenver.com/ (status 200) === LOOK & LEASE: GET 1 MONTH FREE WHEN YOU APPLY WITHIN 48 HOURS OF YOUR TOUR! === https://forestcovedenver.com/floorplans/ (status 200) === Floor Plans";
  const special = detectWebsiteSpecial(transcript);
  assert.ok(special, "should still detect the special");
  assert.doesNotMatch(special!, /status|===|com\//i, "no transcript header/URL/status noise");
  assert.match(special!, /look\s*&\s*lease/i);
  assert.match(special!, /1 month free/i);
  assert.match(special!, /48 hours of your tour/i, "not truncated mid-phrase");
});

test("concession: specialFromHtml pulls a clean string out of escaped raw HTML", () => {
  // Mimics the embedded-JSON form the special arrives in from Bright Data raw HTML.
  const raw =
    '{"promo":"\\ud83d\\udd25 Lowest Prices of the Season! Limited-Time Specials on Select 2-Bedroom Apartment Homes, Half-Off Security Deposit \\u2022 Waived Application Fees*"}';
  const out = specialFromHtml(raw);
  assert.ok(out, "should extract a special");
  assert.match(out!, /Half-Off Security Deposit/i);
  assert.doesNotMatch(out!, /\\u|\\"/, "should be JSON-unescaped (no residue)");
});

test("concession: strips social hashtags + carousel labels from the special (the Station House bug)", () => {
  // Real Station House homepage text: the special sits in a social-feed post with
  // Instagram hashtags and image-carousel pager labels and NO punctuation boundary,
  // so the window used to grab "#washu ... 1 (current) 2 ..." as part of the special.
  const text =
    "SQFT, walk in closet, full sized kitchen, and a washer/dryer in-unit. #stl #washu #washu23 #umsl #slu 1 (current) 2 NEW MOVE-IN SPECIAL $500 GIFT CARD Move into STATION HOUSE by August 15th to receive a $500 GIFT CARD!* *Must sign a 12-month lease View Availability";
  const s = detectWebsiteSpecial(text)!;
  assert.ok(s);
  assert.doesNotMatch(s, /#\w+|\(current\)/i); // no hashtags, no carousel pager
  assert.doesNotMatch(s, /^[^A-Za-z0-9$]|^\d/); // clean leading char (not "#" or a pager digit)
  assert.match(s, /move-in special/i);
  assert.match(s, /\$500 gift card/i);
});

test("concession: strips a long NAV prefix and starts at the offer (the J&G Paddocks bug)", () => {
  // Real jandgcommunities.com text: a long nav run sits before the concession with no
  // punctuation between, so the window grabbed the nav and the cap returned only that.
  const text =
    "Skip to main content Resident Login Property Management Our Communities Availability Resident Portal Our Team About Us Paddocks at Ridge Park Deposit discounted to $99 PLUS receive $250 off move-in costs when you sign your lease by 7/30/26! More info below";
  const s = detectWebsiteSpecial(text)!;
  assert.ok(s);
  assert.doesNotMatch(s, /Resident Login|About Us|Skip to main content|Resident Portal/i); // no nav
  assert.match(s, /\$250 off/i);
  assert.match(s, /\$99/); // the deposit half kept via the $-amount lead-in
  assert.match(s, /7\/30\/26/);
});

test("concession: recognizes a '$X gift card' offer (no 'special' wording needed)", () => {
  assert.ok(detectWebsiteSpecial("Move in by Aug 15 to receive a $500 Visa gift card."));
  // "gift" without a $ amount + "card" is not a concession (no false-fire).
  assert.equal(detectWebsiteSpecial("Browse gift shop items in our lobby."), null);
});

// ----- Apartments.com active-vs-dark detection (from RAW HTML) ---------------

test("apts: DARK shell (Explore Similar Rentals Nearby, no own pricing) -> false", () => {
  // The real Reserve at Sawmill shell markers (from the live raw HTML probe).
  const shell =
    "<html>" + "x".repeat(600) + " ...Explore Similar Rentals Nearby... Sunset Village Apartments $1,981+ 2 Beds ..." + "</html>";
  assert.equal(aptAdvertisingFromRawHtml(shell), false);
});

test("apts: ACTIVE listing (own Pricing & Floor Plans / Monthly Rent) -> true", () => {
  const active =
    "<html>" + "x".repeat(600) + " Pricing & Floor Plans ... Monthly Rent $1,660 - $2,144 ... 4 Available ..." + "</html>";
  assert.equal(aptAdvertisingFromRawHtml(active), true);
  // Even if a shell-style nearby section is ALSO present, own pricing wins (active).
  assert.equal(aptAdvertisingFromRawHtml(active + " Explore Similar Rentals Nearby"), true);
});

test("apts: 2026 markup (encoded &amp; heading, no 'Monthly Rent') -> true (Edge 26)", () => {
  const pad = "<html>" + "x".repeat(600);
  // Raw HTML encodes the ampersand; "Monthly Rent" is gone (now "Total Monthly Price").
  assert.equal(aptAdvertisingFromRawHtml(pad + "<h2 class=\"sectionTitle\">Pricing &amp; Floor Plans</h2></html>"), true);
  assert.equal(aptAdvertisingFromRawHtml(pad + "<div class=\"pricingGridItem multiFamily\"></div></html>"), true);
  // "Total Monthly Price" alone is a placard label (nearby listings too): not a signal.
  assert.equal(aptAdvertisingFromRawHtml(pad + " Total Monthly Price </html>"), null);
});

test("apts: undeterminable -> null (caller keeps its prior read)", () => {
  assert.equal(aptAdvertisingFromRawHtml(""), null); // empty
  assert.equal(aptAdvertisingFromRawHtml("short"), null); // too thin
  assert.equal(aptAdvertisingFromRawHtml("<html>" + "x".repeat(600) + " generic page, no markers</html>"), null);
});

test("apts: reads the listing's OWN concession from raw HTML (not 'July 3', not junk)", () => {
  // The real Apartments.com rent-specials markup for Village at Snowfield.
  const raw =
    '<div class="rentSpecialsSection mortar-wrapper" id="rentSpecialsSection" data-specials-label="1 Month Free">' +
    '<p class="specialTitle">?? Summer Savings Are Here!</p>' +
    '<p class="copy">Waived Application Fees &bull; *$250 Security Deposit* &bull; First Month Rent FREE *For qualified applicants.</p></div>';
  const c = aptConcessionFromRawHtml(raw)!;
  assert.ok(c);
  assert.match(c, /Waived Application Fees/i);
  assert.match(c, /\$250 Security Deposit/i);
  assert.match(c, /First Month Rent FREE/i);
  assert.doesNotMatch(c, /July 3/i); // the fabricated value must be gone
  assert.doesNotMatch(c, /class=|rentSpecialsSection|<|>/); // no raw markup residue
  // Fallback to the short data-specials-label when there's no copy paragraph.
  assert.equal(
    aptConcessionFromRawHtml('<div id="rentSpecialsSection" data-specials-label="6 Weeks Free"></div>'),
    "6 Weeks Free"
  );
  // No specials section at all -> null.
  assert.equal(aptConcessionFromRawHtml("<html><body>no specials</body></html>"), null);
});

test("apts: virtual tour is read from the COUNT badge, not generic page chrome (the Leland false-positive)", () => {
  // Real tour: the "N Virtual Tours" media-badge count.
  assert.equal(aptHasVirtualTourFromRawHtml("<html>" + "x".repeat(600) + '<button id="carouselPillVirtualToursLink">2 Virtual Tours</button></html>'), true);
  // The Flats at Leland: apartments.com carries a generic "Virtual Tour" tab AND a
  // matterport.com/show embed on EVERY listing — must NOT be read as a tour when the
  // media badge shows only photos (no count). This was the false-positive.
  const lelandChrome =
    "<html>" + "x".repeat(600) +
    '<a aria-controls="virtualtour-tab" id="virtualtour">Virtual Tour</a>' +
    '<script src="https://my.matterport.com/show/x.js"></script> 55 Photos</html>';
  assert.equal(aptHasVirtualTourFromRawHtml(lelandChrome), null);
  assert.equal(aptHasVirtualTourFromRawHtml("short"), null);
});

test("recs: DROPS any Google Business Profile photo recommendation (hard rule)", () => {
  assert.equal(recommendsGooglePhotos("Verify and refresh Google Business Profile photo gallery. Review the current photo set."), true);
  assert.equal(recommendsGooglePhotos("Upload professional photos to the Google Business Profile."), true);
  // Not about Google photos -> kept.
  assert.equal(recommendsGooglePhotos("Complete the Google Business Profile description and hours."), false);
  assert.equal(recommendsGooglePhotos("Upgrade the website photo gallery."), false);
});

test("apts: extracts the 'View Property Website' outbound link from raw HTML", () => {
  // The real Apartments.com anchor for Village at Snowfield (direct link to the
  // property domain with a tracking param).
  const raw =
    '<div class="mortar-wrapper"><a href="https://www.villageatsnowfield.com/?switch_cls[id]=29769" ' +
    'title="View Property Website" rel="nofollow noopener" class="baseAlignedIcon propertyWebsiteLink js-propertyWebsiteExternal" ' +
    'target="_blank"><span>View Property Website</span></a></div>';
  const link = aptWebsiteLinkFromRawHtml(raw)!;
  assert.ok(link);
  assert.match(link, /^https:\/\/www\.villageatsnowfield\.com\//);
  // Entity-decodes and only returns real http(s) links; nothing to find -> null.
  assert.equal(aptWebsiteLinkFromRawHtml("<a href=\"/local/page\">Home</a>"), null);
  assert.equal(aptWebsiteLinkFromRawHtml("<html>no link</html>"), null);
});

// ----- "Not a Google feature" recs must never point at Google -----------------

test("recs: drops adding a non-Google feature to Google", () => {
  // The two real offenders from the report.
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Add concession details to Google Business posts. Create a Google Business Profile post highlighting the move-in special."), true);
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Publish virtual tour to Google Street View. Publish the Matterport tour to the Google Business Profile."), true);
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Post the floor plan pricing to the Google Business Profile."), true);
});

test("recs: keeps legitimate Google recs and non-Google recs", () => {
  // Office hours / photos / reviews / description ARE Google features.
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Fix office hours conflict on Google Business Profile."), false);
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Complete the Google Business Profile description and add the website link."), false);
  // Preferred-employer / virtual-tour / concession recs that DON'T target Google stay.
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Launch a preferred employers corporate discount program on the website."), false);
  assert.equal(recommendsNonGoogleFeatureOnGoogle("Add the Matterport virtual tour to the Apartments.com listing."), false);
});

// ----- "Create a concession on the site" recs must never reach the client -------

test("recs: DROPS 'create/add a concession to the website' cards (the recurring relapse)", () => {
  // The exact offending card the model keeps re-emitting (title + body combined,
  // as the filter sees it). Note the verbs are "Add"/"Design" — the old filter's
  // launch|create|introduce list missed both, so it slipped through.
  const offender =
    "Add move-in concession or limited-time offer to website. Design a move-in special (e.g. first month free on select floor plans, $500 off first month, or waived application fees for July move-ins) and add a prominent banner or Specials section to the homepage and floor plans page. Include expiration date and contact CTA. The website shows no concessions.";
  assert.equal(recommendsCreatingConcession(offender), true);
  assert.equal(recommendsCreatingConcession("Launch a move-in special to differentiate the property."), true);
  assert.equal(recommendsCreatingConcession("Create a limited-time offer and feature it in a Specials section on the homepage."), true);
  assert.equal(recommendsCreatingConcession("Introduce a rent special for the slow season."), true);
});

test("recs: KEEPS legitimate concession-distribution and unrelated cards", () => {
  // Syncing an EXISTING special to a named third-party platform is legitimate.
  assert.equal(recommendsCreatingConcession("Add the current move-in special to the Apartments.com listing so it matches the website."), false);
  assert.equal(recommendsCreatingConcession("Promote the existing concession on the Google Business Profile posts."), false);
  // A preferred-employer discount program is NOT a concession/special (different noun).
  assert.equal(recommendsCreatingConcession("Build a preferred employer discount program: $200 off first month or waived admin fees; create a Preferred Employers page."), false);
  // Unrelated hygiene recs are untouched.
  assert.equal(recommendsCreatingConcession("Fix Google hours to match the actual Saturday closure."), false);
  assert.equal(recommendsCreatingConcession("Add professional photos to the Apartments.com listing."), false);
});

// ----- Completeness backstop: every RED finding must have a covering rec ---------

const hoursConflictRow = {
  label: "Office hours listed",
  apartments: { status: "na", note: "Not advertising on Apartments.com" },
  google: { status: "red", note: "Google shows Saturday 9 AM-5 PM, but website shows Saturday closed" },
  website: { status: "green", note: "Mon-Fri 9 AM-5 PM, Sat-Sun closed" },
};

test("coverage: injects an office-hours fix when the model omitted it (the exact miss)", () => {
  const recs = [
    { title: "Reactivate the Apartments.com listing", what: "..." },
    { title: "Launch a preferred-employer program", what: "..." },
  ];
  const cards = missingFindingCards([hoursConflictRow], recs, { aptIsDark: true });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /hours/i);
  assert.equal(cards[0].priority, "FOUNDATIONAL");
  // aptIsDark -> the fix must NOT tell them to update the dark Apartments.com listing.
  assert.doesNotMatch(cards[0].what, /Apartments\.com/i);
});

test("coverage: does NOT double-inject when the model already wrote the fix", () => {
  const recs = [{ title: "Fix Saturday office-hours conflict on Google", what: "Update the hours..." }];
  assert.equal(missingFindingCards([hoursConflictRow], recs, { aptIsDark: true }).length, 0);
});

test("coverage: a MISSING-hours red yields an ADD-hours card (not a conflict card), naming the platform", () => {
  // Google profile live but no hours listed (the Edge 26 case).
  const row = {
    label: "Office hours listed",
    apartments: { status: "green", note: "Mon-Fri 10am-6pm, Sat 10am-5pm, Sun Closed" },
    google: { status: "red", note: "No office hours on the Google Business Profile. Add them so searchers see when the office is open." },
    website: { status: "green", note: "Mon-Fri 10am-6pm, Sat 10am-5pm, Sun Closed" },
  };
  const cards = missingFindingCards([row], [], { aptIsDark: false });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /add office hours/i);
  assert.match(cards[0].title, /google business profile/i);
  assert.doesNotMatch(cards[0].what, /don't match|conflict/i); // it's a missing-hours fix, not a conflict
});

test("coverage: injects for an uncovered virtual-tour red, naming the right platform", () => {
  const row = {
    label: "Virtual tour",
    apartments: { status: "na" },
    google: { status: "na", note: "Not a Google feature" },
    website: { status: "red", note: "No virtual tour on the website" },
  };
  const cards = missingFindingCards([row], [], { aptIsDark: false });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /virtual tour/i);
  assert.match(cards[0].what, /the website/i);
});

test("coverage: an Apartments.com virtual-tour red frames it as a free ask to the rep (The Flats at Leland)", () => {
  const row = {
    label: "Virtual tour",
    apartments: { status: "red", note: "No virtual tour on the Apartments.com listing — the media badge shows photos but no tour." },
    google: { status: "na", note: "Not a Google feature" },
    website: { status: "green" },
  };
  const cards = missingFindingCards([row], [], { aptIsDark: false });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /virtual tour.*apartments\.com/i);
  assert.match(cards[0].what, /apartments\.com includes/i); // note the tour is included in the package
  assert.equal(cards[0].priority, "QUICK WIN");
});

test("coverage: a confirmed Google-photos gap injects an UPLOAD-existing-photos card (not a shoot)", () => {
  // The website has the pro set; a vision check confirmed the Google profile lacks it.
  const row = {
    label: "Photos quality",
    apartments: { status: "na" },
    google: { status: "red", note: "Professional website photos aren't on the Google Business Profile — upload the existing set." },
    website: { status: "green" },
  };
  const cards = missingFindingCards([row], [], { aptIsDark: false });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /upload .*google business profile/i);
  assert.doesNotMatch(cards[0].what, /photographer|shoot/i); // upload existing, not a new shoot
});

test("coverage: a website/Apartments.com photo red still yields an upgrade-the-gallery (shoot) card", () => {
  const row = {
    label: "Photos quality",
    apartments: { status: "na" },
    google: { status: "green" },
    website: { status: "red", note: "Blurry, sparse photos" },
  };
  const cards = missingFindingCards([row], [], { aptIsDark: false });
  assert.equal(cards.length, 1);
  assert.match(cards[0].title, /upgrade the photo gallery/i);
  assert.match(cards[0].what, /professional/i);
});

test("coverage: skips a dark-Apartments.com red (reactivation card covers it) and green/na rows", () => {
  const aptOnlyRed = {
    label: "Online application",
    apartments: { status: "red", note: "No apply link on the listing" },
    google: { status: "na" },
    website: { status: "green" },
  };
  assert.equal(missingFindingCards([aptOnlyRed], [], { aptIsDark: true }).length, 0);
  // Nothing red at all -> nothing injected.
  const clean = {
    label: "Pricing / availability",
    apartments: { status: "na" },
    google: { status: "na" },
    website: { status: "green", note: "$1,660-$2,144" },
  };
  assert.equal(missingFindingCards([clean], [], { aptIsDark: false }).length, 0);
});

test("coverage: covers multiple uncovered reds in one pass", () => {
  const rows = [
    hoursConflictRow,
    { label: "Tour scheduling", apartments: { status: "na" }, google: { status: "na" }, website: { status: "red", note: "No scheduler" } },
    { label: "Online application", apartments: { status: "na" }, google: { status: "na" }, website: { status: "red", note: "No apply link" } },
  ];
  const cards = missingFindingCards(rows, [], { aptIsDark: true });
  assert.equal(cards.length, 3);
});

test("coverage: never injects an optional-promo (concession) card", () => {
  // Even if a concession row somehow arrives red, it's not a required feature.
  const row = { label: "Concessions listed", apartments: { status: "na" }, google: { status: "na" }, website: { status: "red", note: "none" } };
  assert.equal(missingFindingCards([row], [], { aptIsDark: false }).length, 0);
});

test("coverage: allFindingCards emits a card for EVERY red (deterministic recs source)", () => {
  const rows = [
    { label: "Office hours", website: { status: "red" }, google: { status: "red" }, apartments: { status: "green" } },
    { label: "Virtual tour", website: { status: "red" }, google: { status: "na" }, apartments: { status: "green" } },
    { label: "Pricing & availability", website: { status: "green" }, google: { status: "na" }, apartments: { status: "green" } },
  ];
  const cards = allFindingCards(rows, { aptIsDark: false });
  // 2 reds (hours, virtual tour) -> 2 cards; the all-green pricing row -> none.
  assert.equal(cards.length, 2);
  assert.ok(cards.some((c) => /hours/i.test(c.title)));
  assert.ok(cards.some((c) => /virtual tour/i.test(c.title)));
});

// ----- Deterministic office-hours reconciliation --------------------------------

test("hours: parseWeekHours reads a footer, ignores day names in prose", () => {
  const footer =
    "OFFICE HOURS Mon: Closed Tue: 9:00 AM-5:00 PM Wed: 9:00 AM-5:00 PM Thu: 9:00 AM-5:00 PM Fri: 9:00 AM-5:00 PM Sat: 10:00 AM-4:00 PM Sun: Closed";
  const h = parseWeekHours(footer);
  assert.match(h.monday, /closed/i);
  assert.match(h.tuesday, /9:00 AM-5:00 PM/i);
  assert.match(h.saturday, /10:00 AM-4:00 PM/i);
  assert.match(h.sunday, /closed/i);
  // A day name in prose with no adjacent hours must NOT produce an entry.
  assert.equal(Object.keys(parseWeekHours("Move in by Monday to save big!")).length, 0);
});

test("hours: parseWeekHours expands day RANGES (the Contact-page 'Mon-Fri' format)", () => {
  // Main & Stone's Contact page: "Office Hours  Mon-Fri 8:30 AM - 5:30 PM  Sat 10:00 AM - 5:00 PM".
  const h = parseWeekHours("Office Hours Mon-Fri 8:30 AM - 5:30 PM Sat 10:00 AM - 5:00 PM");
  assert.match(h.monday, /8:30 AM - 5:30 PM/i); // range expanded, not just Friday
  assert.match(h.wednesday, /8:30 AM - 5:30 PM/i);
  assert.match(h.friday, /8:30 AM - 5:30 PM/i);
  assert.match(h.saturday, /10:00 AM - 5:00 PM/i);
  // "Monday - Thursday" full-name range works too.
  const h2 = parseWeekHours("Monday - Thursday 9 AM - 6 PM");
  assert.match(h2.tuesday, /9 AM - 6 PM/i);
});

test("hours: parseWeekHours reads the compact 'M-F ... to ...' footer (the Station House case)", () => {
  // Station House (stationhousestl.com) footer: "M-F 9:00 AM to 5:00 PM" — single-letter
  // day range + the word "to" as the time separator. Both used to fail -> "couldn't read".
  const h = parseWeekHours("STATION HOUSE (314) 627-2559 - call or text us! M-F 9:00 AM to 5:00 PM 1019 N Skinker Pkwy St. Louis, MO 63112");
  assert.match(h.monday, /9:00 AM to 5:00 PM/i); // range expanded across M-F
  assert.match(h.wednesday, /9:00 AM to 5:00 PM/i);
  assert.match(h.friday, /9:00 AM to 5:00 PM/i);
  assert.equal(h.saturday, undefined); // weekend not listed -> not fabricated
  assert.equal(h.sunday, undefined);
  // Mixed compact abbreviations, per-day.
  const h2 = parseWeekHours("M-Th 9am - 6pm F 9am - 5pm Sa 10am - 2pm");
  assert.match(h2.tuesday, /9am - 6pm/i);
  assert.match(h2.friday, /9am - 5pm/i);
  assert.match(h2.saturday, /10am - 2pm/i);
  // A stray day letter in prose with NO hours after it must not produce a day.
  assert.equal(Object.keys(parseWeekHours("Welcome. Move in by Friday and save. Our team is fast.")).length, 0);
  // officeHoursFromHtml pulls it straight out of a rendered footer.
  const hh = officeHoursFromHtml("<html><footer>M-F 9:00 AM to 5:00 PM</footer></html>")!;
  assert.match(hh.monday, /9:00 AM to 5:00 PM/i);
});

const WEEK_9_5 = { monday: "9 AM-5 PM", tuesday: "9 AM-5 PM", wednesday: "9 AM-5 PM", thursday: "9 AM-5 PM", friday: "9 AM-5 PM", saturday: "10 AM-4 PM", sunday: "Closed" };

test("hours: the Village at Snowfield case — flags the Apartments.com outlier, not the consensus", () => {
  // Website + Google both say Mon closed; Apartments.com (reader-derived) says Mon 9-5.
  const website = { ...WEEK_9_5, monday: "Closed" };
  const google = { ...WEEK_9_5, monday: "Closed" };
  const apartments = { ...WEEK_9_5 }; // monday 9-5 — the outlier
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: website, authoritative: true },
    { key: "google", label: "Google", hours: google, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: apartments, authoritative: false },
  ])!;
  assert.equal(v.website.status, "green");
  assert.equal(v.google.status, "green");
  // Apartments.com is the lone outlier AND reader-derived -> AMBER "verify", not a hard ISSUE,
  // and definitely not the two that actually agree.
  assert.equal(v.apartments.status, "amber");
  assert.match(v.apartments.note, /Mon 9 AM–5 PM/);
});

test("hours: all platforms agree -> all green (kills the false positive)", () => {
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
    { key: "google", label: "Google", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: false },
  ])!;
  assert.equal(v.website.status, "green");
  assert.equal(v.google.status, "green");
  assert.equal(v.apartments.status, "green");
});

test("hours: an authoritative outlier (Google) is a RED conflict", () => {
  // Website + Apartments.com say Mon 9-5; Google says Mon closed -> Google is the
  // outlier and it's high-confidence, so it's a real operational conflict.
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: WEEK_9_5, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: WEEK_9_5, authoritative: false },
    { key: "google", label: "Google", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
  ])!;
  assert.equal(v.google.status, "red");
  assert.equal(v.website.status, "green");
  assert.equal(v.apartments.status, "green");
});

test("hours: two authoritative sources conflict with no majority -> BOTH red (the Sona case)", () => {
  // Only Google + the website carry hours (Apartments.com dark). Google says Sat
  // closed, the website says Sat 10-5. No majority to name a winner, but BOTH are
  // prospect-facing authoritative sources, so the mismatch is a confirmed
  // conflict -> RED on both, not amber "verify".
  const website = { ...WEEK_9_5, saturday: "10 AM-5 PM" };
  const google = { ...WEEK_9_5, saturday: "Closed" };
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: website, authoritative: true },
    { key: "google", label: "Google", hours: google, authoritative: true },
  ])!;
  assert.equal(v.website.status, "red");
  assert.equal(v.google.status, "red");
  assert.match(v.google.note, /misleads prospects/i);
});

test("hours: a two-way tie where one side is a reader-derived ILS stays amber for that side", () => {
  // Website (authoritative) vs Apartments.com (reader-derived) disagree on Sat, no
  // majority. The authoritative website is RED; the lower-confidence ILS read is AMBER.
  const website = { ...WEEK_9_5, saturday: "10 AM-5 PM" };
  const apartments = { ...WEEK_9_5, saturday: "Closed" };
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: website, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: apartments, authoritative: false },
  ])!;
  assert.equal(v.website.status, "red");
  assert.equal(v.apartments.status, "amber");
});

test("hours: parses Apartments.com weekly schedule from raw HTML (incl. closed Monday)", () => {
  // The real Apartments.com markup — hours live in daysHoursContainer spans behind
  // "View All Hours", which the model reader misses (it only sees "open today").
  const raw =
    '<div class="hoursReview"><span class="hoursTitle">Office Hours</span>' +
    '<span class="daysHoursContainer"> Monday, Closed </span>' +
    '<span class="daysHoursContainer"> Tuesday - Friday, 9am - 5pm </span>' +
    '<span class="daysHoursContainer"> Saturday, 10am - 4pm </span>' +
    '<span class="daysHoursContainer"> Sunday, Closed </span></div>';
  const h = aptOfficeHoursFromRawHtml(raw)!;
  assert.ok(h);
  assert.match(h.monday, /closed/i); // the bug: was read as 9-5
  assert.match(h.tuesday, /9am - 5pm/i);
  assert.match(h.friday, /9am - 5pm/i);
  assert.match(h.saturday, /10am - 4pm/i);
  assert.match(h.sunday, /closed/i);
  // No hours block in this fetch -> null (caller must NOT fall back to the model guess).
  assert.equal(aptOfficeHoursFromRawHtml("<html><body>no hours here</body></html>"), null);
});

test("hours: parses Apartments.com '&'-grouped days (the Flats at Leland false-conflict bug)", () => {
  // Real markup: "Monday &amp; Tuesday, 9am - 5pm". The old parser only handled single
  // days and dash ranges, so "&"-grouped days defaulted to Closed -> a false conflict
  // with the website/Google (which correctly showed Mon-Tue 9-5).
  const raw =
    '<span class="daysHoursContainer">Monday &amp; Tuesday, 9am - 5pm</span>' +
    '<span class="daysHoursContainer">Wednesday, 12pm - 5pm</span>' +
    '<span class="daysHoursContainer">Thursday &amp; Friday, 9am - 5pm</span>' +
    '<span class="daysHoursContainer">Saturday &amp; Sunday, Closed</span>';
  const h = aptOfficeHoursFromRawHtml(raw)!;
  assert.match(h.monday, /9am - 5pm/i);
  assert.match(h.tuesday, /9am - 5pm/i); // NOT closed
  assert.match(h.wednesday, /12pm - 5pm/i);
  assert.match(h.thursday, /9am - 5pm/i);
  assert.match(h.friday, /9am - 5pm/i); // NOT closed
  assert.match(h.saturday, /closed/i);
  assert.match(h.sunday, /closed/i);
});

test("hours: raw-HTML apts hours reconcile clean with website+Google (no false conflict)", () => {
  const apts = aptOfficeHoursFromRawHtml(
    '<span class="daysHoursContainer">Monday, Closed</span>' +
      '<span class="daysHoursContainer">Tuesday - Friday, 9am - 5pm</span>' +
      '<span class="daysHoursContainer">Saturday, 10am - 4pm</span>' +
      '<span class="daysHoursContainer">Sunday, Closed</span>'
  )!;
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
    { key: "google", label: "Google", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: apts, authoritative: false },
  ])!;
  assert.equal(v.website.status, "green");
  assert.equal(v.google.status, "green");
  assert.equal(v.apartments.status, "green"); // now that apts is read correctly, all agree
});

test("hours: two authoritative sources disagree (no majority) -> BOTH red, null when <2", () => {
  const tie = reconcileOfficeHours([
    { key: "website", label: "the website", hours: { ...WEEK_9_5 }, authoritative: true },
    { key: "google", label: "Google", hours: { ...WEEK_9_5, monday: "Closed" }, authoritative: true },
  ])!;
  // Both are prospect-facing authoritative sources presenting conflicting hours,
  // so the mismatch is a confirmed operational conflict -> RED (not amber verify).
  assert.equal(tie.website.status, "red");
  assert.equal(tie.google.status, "red");
  // The note must still SHOW each side's actual hours for the differing day, not
  // just say "they differ" — so the user can resolve it without opening both.
  assert.match(tie.website.note, /Mon 9 AM.5 PM/i); // this cell's own value
  assert.match(tie.website.note, /Google shows Mon closed/i); // and the other side's
  assert.match(tie.google.note, /Mon closed/i);
  assert.match(tie.google.note, /website shows Mon 9 AM.5 PM/i);
  // Only one source with parseable hours -> nothing to compare.
  assert.equal(reconcileOfficeHours([{ key: "website", label: "the website", hours: WEEK_9_5, authoritative: true }]), null);
});

// ----- Website feature detection (JS-heavy sites hide features in sub-pages) -----

test("website-features: detects features from crawled nav/buttons/footer text", () => {
  // Signals as they survive in the crawled text of a Funnel/RENTCafe site like
  // Main & Stone, even when the interactive widget itself doesn't render.
  const siteText =
    "Amenities Floorplans Neighborhood Gallery Residents FAQs Contact Preferred Employer Program ... " +
    "Book Your Tour Find Your Home ... Davis Studio 1 bath 360 Virtual Tour ... Lease Now Check Availability";
  const f = detectWebsiteFeatures(siteText);
  assert.equal(f.preferredEmployer, true);
  assert.equal(f.virtualTour, true);
  assert.equal(f.tourScheduling, true);
  assert.equal(f.onlineApplication, true);
  assert.equal(f.gallery, true);
});

test("website-features: does not hallucinate features on a bare site", () => {
  const f = detectWebsiteFeatures("Welcome home. Contact us for availability. Pet friendly community.");
  assert.equal(f.preferredEmployer, false);
  assert.equal(f.virtualTour, false);
  assert.equal(f.tourScheduling, false);
  assert.equal(f.onlineApplication, false);
});

test("website-features: detects the leasing platform from raw HTML embed scripts", () => {
  // Main & Stone's real embed (confirmed live): integrations.funnelleasing.com.
  assert.equal(
    detectLeasingPlatform('<script src="https://integrations.funnelleasing.com/widget.js"></script>'),
    "Funnel"
  );
  assert.equal(detectLeasingPlatform('<iframe src="https://property.securecafe.com/..."></iframe>'), "RentCafe");
  assert.equal(detectLeasingPlatform('<script src="https://prospectportal.entrata.com/x.js">'), "Entrata");
  // Solas Glendale's real chat embed (confirmed live): cdn.eliseai.com / @meetelise.
  // Its office hours live only inside the chat, so recognizing it lets the audit
  // defer to Google instead of a false "couldn't read hours".
  assert.equal(detectLeasingPlatform('<script src="https://cdn.eliseai.com/@meetelise/chat"></script>'), "EliseAI");
  // A plain marketing site with no leasing widget -> null (we won't infer features).
  assert.equal(detectLeasingPlatform("<html><body>Welcome to our community</body></html>"), null);
});

// ----- Office hours & virtual tour from RAW HTML (rendered DOM) ----------------
// These read the DOM (footers/widgets/JSON-LD) that the visible-text crawl misses.
// Snippets mirror the real corpus (Pecan Creek JSON-LD, Cambridge DoubleMap widget,
// Asbury/Forest Cove footer text, and the Sixcord corporate site for the VT negative).

test("hours: officeHoursFromHtml reads JSON-LD OpeningHoursSpecification (Mon-Fri 9-6, Sat closed)", () => {
  // The real Pecan Creek shape: one spec per day, opens/closes "HH:MM:SS", and the
  // 00:00:00->00:00:00 "closed" encoding. Saturday is closed here; Sunday is omitted
  // entirely and must fill to "Closed".
  const mkDay = (d: string, o: string, c: string) =>
    `{"@type":"OpeningHoursSpecification","dayOfWeek":["${d}"],"opens":"${o}","closes":"${c}"}`;
  const raw =
    '<script type="application/ld+json">{"@type":"ApartmentComplex","openingHoursSpecification":[' +
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((d) => mkDay(d, "09:00:00", "18:00:00")).join(",") +
    "," +
    mkDay("Saturday", "00:00:00", "00:00:00") +
    "]}</script>";
  const h = officeHoursFromHtml(raw)!;
  assert.ok(h);
  assert.equal(h.monday, "9 AM - 6 PM");
  assert.equal(h.friday, "9 AM - 6 PM");
  assert.equal(h.saturday, "Closed"); // opens === closes -> closed
  assert.equal(h.sunday, "Closed"); // day omitted from the schema -> closed
  // Also accepts the string (non-array) dayOfWeek form and "HH:MM" without seconds.
  const strForm = officeHoursFromHtml(
    '"OpeningHoursSpecification","dayOfWeek":"Monday","opens":"10:00","closes":"17:00"'
  )!;
  assert.equal(strForm.monday, "10 AM - 5 PM");
});

test("hours: officeHoursFromHtml reads a DoubleMap <dt>/<dd><time> widget", () => {
  // The real Cambridge / liveatcf markup.
  const raw =
    '<dl class="open-hours-data">' +
    '<div class="open-hours-item"><dt day="0">Monday</dt> <dd> <time>9:00 am</time> - <time>6:00 pm</time> </dd></div>' +
    '<div class="open-hours-item"><dt day="5">Saturday</dt> <dd> <time>10:00 am</time> - <time>2:00 pm</time> </dd></div>' +
    '<div class="open-hours-item"><dt day="6">Sunday</dt> <dd>Closed</dd></div>' +
    "</dl>";
  const h = officeHoursFromHtml(raw)!;
  assert.ok(h);
  assert.equal(h.monday, "9:00 am - 6:00 pm");
  assert.equal(h.saturday, "10:00 am - 2:00 pm");
  assert.equal(h.sunday, "Closed"); // <dd>Closed</dd>
});

test("hours: officeHoursFromHtml falls back to plain footer text", () => {
  // The Asbury / Forest Cove / Vivian footer shape (no JSON-LD, no widget markup).
  const raw =
    "<footer><p>Office Hours</p> Monday - Friday: 10:00am - 6:00pm Saturday: 10:00am - 5:00pm Sunday: Closed</footer>";
  const h = officeHoursFromHtml(raw)!;
  assert.ok(h);
  assert.match(h.monday, /10:00am - 6:00pm/i); // range expanded across Mon-Fri
  assert.match(h.wednesday, /10:00am - 6:00pm/i);
  assert.match(h.saturday, /10:00am - 5:00pm/i);
  assert.match(h.sunday, /closed/i);
});

test("hours: officeHoursFromHtml returns null when the HTML has no hours anywhere", () => {
  assert.equal(officeHoursFromHtml("<html><body>Welcome home! Contact us for availability.</body></html>"), null);
  assert.equal(officeHoursFromHtml(""), null);
});

test("website-features: virtualTourFromHtml detects a tour host embed or a tour link", () => {
  // A Matterport iframe (host embed) -> true.
  assert.equal(virtualTourFromHtml('<iframe src="https://my.matterport.com/show/?m=abc123"></iframe>'), true);
  // A "Virtual Tours" nav link (visible-ish phrase) -> true.
  assert.equal(virtualTourFromHtml('<a href="/virtual-tours">Virtual Tours</a>'), true);
  // Other real hosts from the corpus JSON provider list.
  assert.equal(virtualTourFromHtml('{"providers":["kuula.co/share","ricoh360.com","cloudpano.com"]}'), true);
});

test("website-features: virtualTourFromHtml stays false on a bare corporate page (the Sixcord case)", () => {
  // Sixcord's raw HTML carries the bare words "tour" and "360" but NONE of the real
  // tour phrases/hosts -> must NOT false-fire.
  const corporate =
    "<html><body><h1>About Our Company</h1><p>Take a guided tour of our services and explore 360 degrees of innovation. Take a peek inside.</p></body></html>";
  assert.equal(virtualTourFromHtml(corporate), false);
  assert.equal(virtualTourFromHtml(""), false);
});

test("website-features: onlineApplicationFromHtml catches an Apply Now link the crawl text missed (the Hallmark Park case)", () => {
  // The floor-plan availability cards carry "Apply Now" anchors to an application
  // flow; the crawler's visible-text extraction dropped them, but the DOM has the
  // anchor + its href — so we detect it from the raw HTML.
  const applyLink = '<div class="unit"><a href="/floorplans/apply-now/?unit=411">Apply Now</a></div>';
  assert.equal(onlineApplicationFromHtml(applyLink), true);
  // Portal-href form (RentCafe/Entrata/ResMan applicant flows).
  assert.equal(onlineApplicationFromHtml('<a href="https://hallmark.securecafe.com/onlineleasing/apply">Apply</a>'), true);
  // Plain phrase in the nav.
  assert.equal(onlineApplicationFromHtml("<nav>Home · Floor Plans · Apply Online</nav>"), true);
});

test("website-features: onlineApplicationFromHtml does NOT fire on 'conditions apply' prose", () => {
  assert.equal(onlineApplicationFromHtml("<p>Restrictions apply. Terms and conditions apply to all offers.</p>"), false);
  assert.equal(onlineApplicationFromHtml(""), false);
});

// ----- Google review rank (SEO audit: property vs local Map Pack ratings) ----

test("review-rank: ranks the property against local competitors by stars", () => {
  // Competitors gathered across queries (with a dupe from repeated Map Pack hits),
  // plus a stray copy of the PROPERTY itself from its own Map Pack appearance.
  const competitors = [
    { name: "The Flats at Stone", rating: 3.4, reviews: 120 },
    { name: "Riverside Apartments", rating: 4.6, reviews: 88 },
    { name: "The Flats at Stone Apartments", rating: 3.4, reviews: 120 }, // dupe
    { name: "Main & Stone", rating: 4.1, reviews: 5 }, // property's own (unreliable) map-pack row
  ];
  const ranked = buildLocalReviewComparison(
    { name: "Main & Stone", rating: 4.4, reviews: 132 },
    competitors
  );
  // Deduped competitors (2) + the property (1) = 3 rows; the property's own map-pack
  // copy is dropped in favor of the authoritative 4.4 rating.
  assert.equal(ranked.length, 3);
  assert.deepEqual(ranked.map((r) => r.name), ["Riverside Apartments", "Main & Stone", "The Flats at Stone"]);
  const self = ranked.find((r) => r.isSelf)!;
  assert.equal(self.rating, 4.4);
  assert.equal(self.reviews, 132); // authoritative count, not the "5" from the map-pack copy
  const pos = selfReviewPosition(ranked)!;
  assert.deepEqual(pos, { pos: 2, total: 3 });
});

test("review-rank: no ratings anywhere -> empty (nothing to render)", () => {
  const ranked = buildLocalReviewComparison(
    { name: "Main & Stone", rating: null, reviews: null },
    [{ name: "Riverside Apartments", rating: null, reviews: null }]
  );
  assert.equal(ranked.length, 0);
  assert.equal(selfReviewPosition(ranked), null);
});

// ----- SEO query generation (autocomplete grounding + finalize) --------------

test("seo-queries: extractAutocompleteSuggestions reads the SerpAPI payload shape", () => {
  const payload = {
    suggestions: [
      { value: "apartments in aurora co" },
      { value: "apartments in aurora co under 1500" },
      "cheap apartments aurora", // tolerate a bare-string variant
      { value: "  " }, // dropped (blank)
      { notValue: "x" }, // dropped (no value)
    ],
  };
  assert.deepEqual(extractAutocompleteSuggestions(payload), [
    "apartments in aurora co",
    "apartments in aurora co under 1500",
    "cheap apartments aurora",
  ]);
  assert.deepEqual(extractAutocompleteSuggestions({}), []);
  assert.deepEqual(extractAutocompleteSuggestions(null), []);
});

test("seo-queries: bedroomGeoQueries emits one stock search per floorplan present", () => {
  assert.deepEqual(bedroomGeoQueries("Studio, 1 Bed, 2 Bed, 3 Bed", "Arapahoe County"), [
    "studio apartments to rent in Arapahoe County",
    "1 bedroom apartments to rent in Arapahoe County",
    "2 bedroom apartments to rent in Arapahoe County",
    "3 bedroom apartments to rent in Arapahoe County",
  ]);
  // Only the floorplans present, shared "bedroom" word ("1 & 2 bedroom").
  assert.deepEqual(bedroomGeoQueries("1 & 2 Bedroom", "Denver County"), [
    "1 bedroom apartments to rent in Denver County",
    "2 bedroom apartments to rent in Denver County",
  ]);
  // Ranges expand ("1-3 Bedrooms" -> 1, 2, 3).
  assert.deepEqual(bedroomGeoQueries("1-3 Bedrooms", "Adams County"), [
    "1 bedroom apartments to rent in Adams County",
    "2 bedroom apartments to rent in Adams County",
    "3 bedroom apartments to rent in Adams County",
  ]);
  // Bare word/number counts with NO "bedroom" word — the real Forest Cove entry.
  assert.deepEqual(bedroomGeoQueries("one, two, three", "Arapahoe County"), [
    "1 bedroom apartments to rent in Arapahoe County",
    "2 bedroom apartments to rent in Arapahoe County",
    "3 bedroom apartments to rent in Arapahoe County",
  ]);
  // No county -> none; no recognizable bedroom info -> none (never fabricates).
  assert.deepEqual(bedroomGeoQueries("Studio, 1 Bed", ""), []);
  assert.deepEqual(bedroomGeoQueries("", "Denver County"), []);
  assert.deepEqual(bedroomGeoQueries("call for details", "Denver County"), []);
});

test("seo-queries: isOffProfileQuery drops wrong-audience + sub-floor-price searches", () => {
  const mkt = { rentMin: 1000, rentMax: 4000, affordable: false, senior: false };
  assert.equal(isOffProfileQuery("low income apartments arapahoe county", mkt), true);
  assert.equal(isOffProfileQuery("income based apartments arapahoe county", mkt), true);
  assert.equal(isOffProfileQuery("section 8 apartments denver", mkt), true);
  assert.equal(isOffProfileQuery("62+ apartments denver", mkt), true);
  assert.equal(isOffProfileQuery("luxury apartments near university of denver", mkt), true); // value property, not luxury
  assert.equal(isOffProfileQuery("upscale apartments denver", mkt), true);
  assert.equal(isOffProfileQuery("1 bedroom apartments denver under $1,000", mkt), true); // below the $1000 floor
  assert.equal(isOffProfileQuery("apartments under $2000 denver", mkt), false); // within range
  assert.equal(isOffProfileQuery("cheap apartments denver", mkt), false);
  assert.equal(isOffProfileQuery("2 bedroom apartments denver", mkt), false);
  // An affordable / senior property KEEPS those searches.
  assert.equal(isOffProfileQuery("low income apartments denver", { affordable: true }), false);
  assert.equal(isOffProfileQuery("62+ apartments denver", { senior: true }), false);
  assert.equal(isOffProfileQuery("luxury apartments denver", { luxury: true }), false);
});

test("seo-queries: amenityGeoQueries emits searches only for amenities present, in priority order, capped", () => {
  assert.deepEqual(
    amenityGeoQueries("Swimming Pool, Pet Friendly, Fitness Center, Garage Parking, In-Unit Washer/Dryer", "Denver County", 3),
    [
      "apartments with a pool in Denver County",
      "pet friendly apartments in Denver County",
      "apartments with a gym in Denver County",
    ]
  );
  // Only amenities actually present.
  assert.deepEqual(amenityGeoQueries("Pool, Clubhouse", "Adams County"), ["apartments with a pool in Adams County"]);
  // No county / no tracked amenities -> none (never fabricates an amenity).
  assert.deepEqual(amenityGeoQueries("Pool", ""), []);
  assert.deepEqual(amenityGeoQueries("Clubhouse, Business Center, Package Lockers", "Denver County"), []);
});

test("seo-queries: searchUnitWord maps industry types to what renters actually type", () => {
  assert.equal(searchUnitWord("Multifamily"), "apartments");
  assert.equal(searchUnitWord("multi-family"), "apartments");
  assert.equal(searchUnitWord("Apartment Homes"), "apartments");
  assert.equal(searchUnitWord(""), "apartments");
  assert.equal(searchUnitWord("Townhome Community"), "townhomes");
  assert.equal(searchUnitWord("Condominiums"), "condos");
  assert.equal(searchUnitWord("Senior Living 55+"), "senior apartments");
  assert.equal(searchUnitWord("Student Housing"), "student apartments");
  assert.equal(searchUnitWord("Single-Family Rentals"), "houses for rent");
});

test("seo-queries: finalizeQuerySet drops sale-intent phrases and collapses base near-dupes", () => {
  // Sale/purchase intent is wrong for a rental audit -> dropped (brand always kept).
  assert.deepEqual(
    finalizeQuerySet("Forrest Cove", [
      "apartments for rent aurora",
      "multifamily for sale aurora",
      "apartments to buy denver",
      "cheap apartments aurora",
    ], 10),
    ["Forrest Cove", "apartments for rent aurora", "cheap apartments aurora"]
  );
  // "buckley afb" and "buckley space force base" are the same place -> one slot.
  const nd = finalizeQuerySet("X", ["apartments near buckley afb", "apartments near buckley space force base"], 10);
  assert.equal(nd.length, 2);
  assert.equal(nd.filter((q) => /buckley/i.test(q)).length, 1);
});

test("seo-queries: finalizeQuerySet leads with brand, dedupes, caps", () => {
  const q = finalizeQuerySet(
    "Forest Cove",
    [
      "apartments near Anschutz Medical Campus",
      "APARTMENTS NEAR ANSCHUTZ MEDICAL CAMPUS", // case-dupe -> dropped
      "2 bedroom apartments Stapleton",
      "apartments in Arapahoe County",
      "apartments in Stapleton Denver",
      "cheap apartments Aurora",
      "one more that exceeds the cap",
    ],
    6
  );
  assert.equal(q[0], "Forest Cove"); // brand always first
  assert.equal(q.length, 6); // capped
  assert.equal(new Set(q.map((s) => s.toLowerCase())).size, 6); // no dupes
  assert.ok(!q.includes("one more that exceeds the cap")); // trimmed by the cap
});

// ----- Model JSON extraction (first balanced object, ignore trailing junk) ---

test("json: extractFirstJsonObject returns the first balanced object, ignoring trailing content", () => {
  // The real failure: valid JSON followed by more text ("…after JSON at position N").
  assert.equal(extractFirstJsonObject('{"a":1}\n\nSome trailing note.'), '{"a":1}');
  // A second object after the first is ignored.
  assert.equal(extractFirstJsonObject('prose {"a":{"b":2}} then {"c":3}'), '{"a":{"b":2}}');
  // Braces inside strings don't break the balance.
  assert.equal(extractFirstJsonObject('{"note":"a } inside {"}'), '{"note":"a } inside {"}');
  // Escaped quote inside a string is handled.
  assert.equal(extractFirstJsonObject('{"q":"say \\"hi\\""}'), '{"q":"say \\"hi\\""}');
  // Truncated / unbalanced -> null (caller shows a retryable error).
  assert.equal(extractFirstJsonObject('{"a":1'), null);
  assert.equal(extractFirstJsonObject("no json here"), null);
});

// ----- Phantom phone pruning (dial-confirmed dead numbers) -------------------

test("phones: dropDeadDialedNumbers removes a dial-confirmed dead number, keeps live ones", () => {
  // The real Asbury Plaza case: a Funnel/RentCafe widget-injected tracking number
  // (569 = bogus area code) that the dial test confirmed dead, alongside live lines.
  const nums = [
    { number: "(833) 452-1183", dialStatus: "connected" },
    { number: "(569) 979-5276", dialStatus: "failed" },
    { number: "(303) 756-0651", dialStatus: "connected" },
  ];
  const kept = dropDeadDialedNumbers(nums);
  assert.equal(kept.length, 2);
  assert.ok(!kept.some((n) => n.number.includes("569")), "the dead phantom is dropped");
  // Dial-wide failure (nothing connected) -> keep everything, don't nuke the list.
  const allFailed = [{ number: "a", dialStatus: "failed" }, { number: "b", dialStatus: "failed" }];
  assert.equal(dropDeadDialedNumbers(allFailed).length, 2);
  // Untested / inconclusive numbers are left alone.
  assert.equal(dropDeadDialedNumbers([{ number: "x", dialStatus: null }]).length, 1);
  assert.equal(dropDeadDialedNumbers([{ number: "y", dialStatus: "unknown" }, { number: "z", dialStatus: "connected" }]).length, 2);
});

// ----- Bright Data fetch: retry past the intermittent empty body -------------

const restoreEnv = (key: string, val: string | undefined) => {
  if (val === undefined) delete process.env[key];
  else process.env[key] = val;
};

test("brightdata: retries past an empty 200 body and returns the full page", async () => {
  // Bright Data intermittently answers HTTP 200 with an EMPTY body; the SAME url
  // returns the full ~800KB page on an immediate retry. That empty response is what
  // turned a readable Apartments.com hours block into a false amber "couldn't read
  // this run." The helper must retry past it.
  const prevToken = process.env.BRIGHTDATA_API_TOKEN;
  const prevZone = process.env.BRIGHTDATA_ZONE;
  const prevFetch = globalThis.fetch;
  process.env.BRIGHTDATA_API_TOKEN = "test-token";
  process.env.BRIGHTDATA_ZONE = "cres";
  const bodies = ["", "", "<html>" + "x".repeat(9000) + "</html>"]; // two empties, then a full page
  let calls = 0;
  globalThis.fetch = (async () => {
    const body = bodies[Math.min(calls, bodies.length - 1)];
    calls++;
    return { ok: true, text: async () => body };
  }) as unknown as typeof fetch;
  try {
    const html = await brightDataRaw("https://www.apartments.com/x/", { minLength: 5000, attempts: 4 });
    assert.ok(html && html.length >= 5000, "returns the full page, not the empty body");
    assert.equal(calls, 3, "retried past both empty responses");
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv("BRIGHTDATA_API_TOKEN", prevToken);
    restoreEnv("BRIGHTDATA_ZONE", prevZone);
  }
});

test("brightdata: returns null without creds (never makes a live call)", async () => {
  const prevToken = process.env.BRIGHTDATA_API_TOKEN;
  const prevZone = process.env.BRIGHTDATA_ZONE;
  const prevFetch = globalThis.fetch;
  delete process.env.BRIGHTDATA_API_TOKEN;
  delete process.env.BRIGHTDATA_ZONE;
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return { ok: true, text: async () => "x".repeat(9000) };
  }) as unknown as typeof fetch;
  try {
    assert.equal(await brightDataRaw("https://www.apartments.com/x/"), null);
    assert.equal(called, false, "no creds -> short-circuits before fetching");
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv("BRIGHTDATA_API_TOKEN", prevToken);
    restoreEnv("BRIGHTDATA_ZONE", prevZone);
  }
});

// ----- Set-aside / mark-done matching (per-card, not by coarse topic) --------

test("set-aside: setting ONE review rec aside does not remove the others (the review-audit bug)", () => {
  const rc = (title: string) => ({ priority: "STRATEGIC" as const, title, what: "", why: "", effort: "", success: "", source: "" });
  const bonus = rc("Track and pay named-employee review incentives");
  const qr = rc("Deploy QR codes at high-traffic resident touchpoints");
  const respond = rc("Respond to all six unanswered reviews today");
  // User set aside ONLY the bonus card.
  const list = [{ key: setAsideKey(bonus), title: bonus.title, reason: "Not worth it", audit: "review" as const, setAsideAt: "" }];
  const keys = setAsideKeySet(list);
  assert.equal(isSetAside(bonus, keys), true); // the one set aside is filtered
  assert.equal(isSetAside(qr, keys), false); // a DIFFERENT review rec stays
  assert.equal(isSetAside(respond, keys), false); // and so does this one
});

test("set-aside: an OLD entry stored under a coarse topic key still matches its card by title", () => {
  const rc = (title: string) => ({ priority: "STRATEGIC" as const, title, what: "", why: "", effort: "", success: "", source: "" });
  const bonus = rc("Track and pay named-employee review incentives");
  const qr = rc("Deploy QR codes at high-traffic resident touchpoints");
  // Legacy entry saved under the old coarse bucket key, but the title is preserved.
  const legacy = [{ key: "review-generation", title: bonus.title, reason: "Completed", audit: "review" as const, setAsideAt: "" }];
  const keys = setAsideKeySet(legacy);
  assert.equal(isSetAside(bonus, keys), true); // matched by title, not the stale bucket key
  assert.equal(isSetAside(qr, keys), false); // and ONLY that card
});

// ----- Rating cost gate: no paid review incentives above 4.25 ----------------

test("recs: recommendsReviewIncentive fires on the paid programs, not the free tactics", () => {
  // The paid programs we gate out for a >4.25 property.
  assert.equal(recommendsReviewIncentive("Pay staff the $25 named-review incentive for every 5-star that names them."), true);
  assert.equal(recommendsReviewIncentive("Institute a monthly team bonus of $150 for zero 1-2 star reviews."), true);
  assert.equal(recommendsReviewIncentive("Award the $250 team bonus when the property hits 10 four/five-star reviews."), true);
  assert.equal(recommendsReviewIncentive("Launch a review incentive program for the leasing team."), true);
  // FREE tactics must NOT be gated out.
  assert.equal(recommendsReviewIncentive("Respond to all six unanswered reviews within 24 hours."), false);
  assert.equal(recommendsReviewIncentive("Text a one-tap Google review link to residents whose work order just closed."), false);
  assert.equal(recommendsReviewIncentive("Add framed QR review codes at the front desk and mail room."), false);
});

// --- SEO rec guards: outdated FAQ rich results + invented floorplans ----------

test("rec-guard: promisesFaqRichResult catches the discontinued Google FAQ rich-result promise", () => {
  assert.equal(promisesFaqRichResult("Add FAQPage schema to earn FAQ rich results in Google."), true);
  assert.equal(promisesFaqRichResult("Publish an FAQ page to win rich snippets."), true);
  // Plain FAQ-content recs (for AI visibility) are NOT dropped.
  assert.equal(promisesFaqRichResult("Add an FAQ section answering common renter questions for AI assistants."), false);
  assert.equal(promisesFaqRichResult("Write richer, longer homepage content."), false);
});

test("rec-guard: offeredBedroomCounts parses the free-text bedroomTypes field", () => {
  assert.deepEqual([...offeredBedroomCounts("Studio, 1, 2")].sort(), ["1", "2", "studio"]);
  assert.deepEqual([...offeredBedroomCounts("one, two, three bedroom")].sort(), ["1", "2", "3"]);
  assert.deepEqual([...offeredBedroomCounts("Studio - 2 Bed")].sort(), ["2", "studio"]);
  assert.equal(offeredBedroomCounts("").size, 0); // unknown
});

test("rec-guard: recInventsFloorplan drops a rec for a bedroom type the property lacks", () => {
  const offered = offeredBedroomCounts("Studio, 1, 2"); // no 3-bed
  assert.equal(recInventsFloorplan("Build a three-bedroom landing page targeting 3 bedroom apartments.", offered), true);
  assert.equal(recInventsFloorplan("Add 3 bedroom copy to the homepage.", offered), true);
  // A floorplan it DOES have is fine.
  assert.equal(recInventsFloorplan("Weave '2 bedroom apartments' into the homepage H1.", offered), false);
  // Bare numbers (sqft, price, counts) must NOT trip it.
  assert.equal(recInventsFloorplan("Unit 213 is 554 sq ft at $1,350 with 3 photos.", offered), false);
  // Unknown floorplans -> never filter.
  assert.equal(recInventsFloorplan("Build a three-bedroom page.", offeredBedroomCounts("")), false);
});

// --- Manual audit-cell overrides (team corrections) ---------------------------

test("overrides: overrideKey normalizes the label and is stable across spacing/case", () => {
  assert.equal(overrideKey("Virtual tour", "website"), overrideKey("  virtual   TOUR ", "website"));
  // Different platform -> different key (a website correction never touches Google).
  assert.notEqual(overrideKey("Virtual tour", "website"), overrideKey("Virtual tour", "google"));
});

test("overrides: applyConsistencyOverrides replaces ONLY the overridden cell, leaves others as auto", () => {
  const rows = [
    {
      label: "Virtual tour",
      apartments: { status: "na" as const, note: "Not advertising on Apartments.com." },
      google: { status: "na" as const, note: "Not a Google feature" },
      website: { status: "amber" as const, note: "Couldn't confirm a virtual tour from the capture." },
    },
  ];
  const overrides = withCellOverride(undefined, "Virtual tour", "website", {
    status: "red",
    note: "Confirmed no virtual tour on the site.",
  });
  const applied = applyConsistencyOverrides(rows, overrides);
  // Website cell is the team's correction…
  assert.equal(applied[0].website.status, "red");
  assert.equal(applied[0].website.note, "Confirmed no virtual tour on the site.");
  // …the other two columns are untouched.
  assert.equal(applied[0].google.status, "na");
  assert.equal(applied[0].apartments.note, "Not advertising on Apartments.com.");
  // Non-mutating: the source row is unchanged.
  assert.equal(rows[0].website.status, "amber");
});

test("overrides: withCellOverride sets, trims the note, and clears back to auto on null", () => {
  let map = withCellOverride(undefined, "Office hours listed", "google", { status: "green", note: "  Mon-Fri 9-5  " });
  assert.equal(cellOverride(map, "Office hours listed", "google")?.status, "green");
  assert.equal(cellOverride(map, "office HOURS listed", "google")?.note, "Mon-Fri 9-5"); // trimmed + label-insensitive
  // Reset to auto removes the key entirely.
  map = withCellOverride(map, "Office hours listed", "google", null);
  assert.equal(cellOverride(map, "Office hours listed", "google"), null);
  assert.deepEqual(map, {});
});

test("overrides: applyConsistencyOverrides is a no-op when there are no overrides", () => {
  const rows = [
    { label: "Photos quality", apartments: { status: "green" as const, note: "ok" }, google: { status: "green" as const, note: "ok" }, website: { status: "green" as const, note: "ok" } },
  ];
  assert.equal(applyConsistencyOverrides(rows, undefined), rows); // same reference back
  assert.equal(applyConsistencyOverrides(rows, {}), rows);
});

// --- Cross-device roster sync diff --------------------------------------------

test("sync: diffRosterProperties flags only changed/new refs to upsert and dropped ids to delete", () => {
  const a = { id: "a" } as any;
  const b = { id: "b" } as any;
  const c = { id: "c" } as any;
  const prev = [a, b];
  // a kept by reference (unchanged), b replaced by a new object (edited), c is new.
  const bEdited = { id: "b" } as any;
  const next = [a, bEdited, c];
  const { upsertIds, deleteIds } = diffRosterProperties(prev, next);
  assert.deepEqual(upsertIds.sort(), ["b", "c"]); // a is untouched -> not pushed
  assert.deepEqual(deleteIds, []);
});

test("sync: diffRosterProperties detects deletions (removed ids)", () => {
  const a = { id: "a" } as any;
  const b = { id: "b" } as any;
  const { upsertIds, deleteIds } = diffRosterProperties([a, b], [a]); // b removed
  assert.deepEqual(upsertIds, []); // a unchanged
  assert.deepEqual(deleteIds, ["b"]);
});

// --- Override lifecycle: recs from confirmed issues + cure recognition --------

const na = { status: "na" as const, note: "" };
const vtRow = (website: any) => ({ label: "Virtual tour", apartments: na, google: na, website });

test("override-recs: a cell marked Issue GAINS its fix card", () => {
  const consistency = [vtRow({ status: "amber" as const, note: "Couldn't confirm a virtual tour." })];
  const stored: any[] = []; // no issues auto-detected -> no cards
  const overrides = withCellOverride(undefined, "Virtual tour", "website", {
    status: "red",
    note: "Confirmed no virtual tour.",
  });
  const eff = effectiveMarketingRecommendations(stored as any, consistency, overrides);
  assert.equal(eff.some((c) => /virtual tour/i.test(c.title)), true);
});

test("override-recs: a cell marked Good DROPS the auto fix card", () => {
  const consistency = [vtRow({ status: "red" as const, note: "No virtual tour." })];
  // Auto-detected red -> stored recs include the virtual-tour fix card.
  const stored = effectiveMarketingRecommendations([] as any, consistency, { "x::x": { status: "red", note: "" } })
    .filter((c) => /virtual tour/i.test(c.title));
  assert.equal(stored.length >= 1, true); // sanity: the card exists when red
  const overrides = withCellOverride(undefined, "Virtual tour", "website", { status: "green", note: "Tour is live." });
  const eff = effectiveMarketingRecommendations(stored as any, consistency, overrides);
  assert.equal(eff.some((c) => /virtual tour/i.test(c.title)), false); // suppressed
});

test("override-recs: with no overrides the stored recs pass through untouched", () => {
  const stored = [{ priority: "CONTENT", title: "keep me", what: "", why: "", effort: "", success: "", source: "" }] as any;
  assert.equal(effectiveMarketingRecommendations(stored, [], undefined), stored); // same reference
  assert.equal(effectiveMarketingRecommendations(stored, [], {}), stored);
});

test("cure: a flagged Issue that the run now detects as Good is cleared + reported", () => {
  const overrides = withCellOverride(undefined, "Virtual tour", "website", { status: "red", note: "No tour." });
  const fresh = [vtRow({ status: "green" as const, note: "Virtual tour available on the site." })];
  const { next, resolved } = resolveCuredOverrides(overrides, fresh);
  assert.deepEqual(resolved, [{ label: "Virtual tour", platform: "website" }]);
  assert.deepEqual(next, {}); // override cleared
});

test("cure: a flagged Issue the detector STILL can't confirm is left in place", () => {
  const overrides = withCellOverride(undefined, "Virtual tour", "website", { status: "red", note: "No tour." });
  const fresh = [vtRow({ status: "amber" as const, note: "Couldn't confirm." })]; // not positively good
  const { next, resolved } = resolveCuredOverrides(overrides, fresh);
  assert.deepEqual(resolved, []);
  assert.equal(!!cellOverride(next, "Virtual tour", "website"), true); // still there
});

test("overrides: overridesExcludingPlatform drops one column, keeps the others", () => {
  let o = withCellOverride(undefined, "Office hours listed", "google", { status: "red", note: "conflict" });
  o = withCellOverride(o, "Currently advertising / active", "apartments", { status: "na", note: "stale edit" });
  o = withCellOverride(o, "Pricing / availability", "apartments", { status: "na", note: "stale edit" });
  const noApts = overridesExcludingPlatform(o, "apartments");
  // Apartments cells removed…
  assert.equal(cellOverride(noApts, "Currently advertising / active", "apartments"), null);
  assert.equal(cellOverride(noApts, "Pricing / availability", "apartments"), null);
  // …the Google edit survives.
  assert.equal(cellOverride(noApts, "Office hours listed", "google")?.status, "red");
});

test("website-features: faqLinkFromLinks finds an FAQ link hidden in a nav dropdown (the Farmhouse case)", () => {
  const origin = "https://farmhouseapts.com";
  const links = [
    { href: "https://farmhouseapts.com/floorplans/", text: "Floor Plans" },
    { href: "https://farmhouseapts.com/faqs/", text: "" }, // hidden dropdown item: no visible text
  ];
  assert.equal(faqLinkFromLinks(links, origin), "https://farmhouseapts.com/faqs/");
  assert.equal(faqLinkFromLinks([{ href: "https://x.com/about", text: "FAQ" }], "https://x.com"), "https://x.com/about");
  // Off-site FAQ links (e.g. a vendor's help center) don't count, nor do look-alike paths.
  assert.equal(faqLinkFromLinks([{ href: "https://vendor.com/faq", text: "FAQ" }], origin), null);
  assert.equal(faqLinkFromLinks([{ href: "https://farmhouseapts.com/faqsimile", text: "" }], origin), null);
});

test("detectors: concessionDeadlinePassed flags an expired special (the Farmhouse stale read)", () => {
  const nov4 = new Date(2026, 10, 4);
  assert.equal(concessionDeadlinePassed("6 weeks free m/i by September 25th", nov4), true);
  assert.equal(concessionDeadlinePassed("Move in by 9/25 and get a month free", nov4), true);
  assert.equal(concessionDeadlinePassed("Receive up to SIX WEEKS FREE when moved in by November 30th", nov4), false);
  // Same day still counts as live.
  assert.equal(concessionDeadlinePassed("Apply by Nov. 4", nov4), false);
  // A month that already passed this year by more than ~6 months means next year.
  assert.equal(concessionDeadlinePassed("Lease by January 15th for $500 off", nov4), false);
  assert.equal(concessionDeadlinePassed("Move in by 9/25/2027", nov4), false);
  // No deadline -> can't tell -> keep it.
  assert.equal(concessionDeadlinePassed("1 month free on select homes", nov4), false);
});

test("detectors: aptMediaCountsFromContent reads all three media buttons (Farmhouse: 6 tours)", () => {
  assert.deepEqual(aptMediaCountsFromContent("Farmhouse 36 Photos | 6 Virtual Tours | 1 Video Farmhouse Apartments"), {
    photos: 36, virtualTours: 6, videos: 1,
  });
  // No tour button next to the photos = unknown, never a confirmed zero.
  const noTour = aptMediaCountsFromContent("16 Photos");
  assert.equal(noTour?.photos, 16);
  assert.equal(noTour?.virtualTours, null);
  // A nearby listing's tour count far down the page doesn't count.
  const far = aptMediaCountsFromContent("16 Photos" + " x".repeat(400) + " Similar Rentals 3 Virtual Tours");
  assert.equal(far?.virtualTours, null);
  assert.equal(aptMediaCountsFromContent("no gallery here"), null);
});

test("detectors: recSetsUpInPlaceTactic drops recs to set up review tactics the property already has (Farmhouse)", () => {
  const all = ["qr_office", "direct_link", "door_hangers"];
  assert.equal(recSetsUpInPlaceTactic("Add a framed review QR code at the leasing office front desk", all), true);
  assert.equal(recSetsUpInPlaceTactic("Print maintenance door hangers with a review QR", all), true);
  assert.equal(recSetsUpInPlaceTactic("Create a direct Google review link", all), true);
  // Using an existing tactic better is kept.
  assert.equal(recSetsUpInPlaceTactic("Text the review link within 24 hours of a closed work order", all), false);
  // Not ticked -> nothing dropped.
  assert.equal(recSetsUpInPlaceTactic("Print maintenance door hangers with a review QR", ["qr_office"]), false);
  assert.equal(recSetsUpInPlaceTactic("Add a framed review QR code at the front desk", undefined), false);
  assert.equal(reviewTacticsPromptBlock([]), "");
  assert.match(reviewTacticsPromptBlock(["door_hangers"]), /door hangers/i);
});

test("detectors: scrubRecClaims removes rank claims the table contradicts (the Farmhouse SEO recs)", () => {
  const ranks = [
    { query: "Farmhouse Luxury Apartments", branded: true, mapPack: [1], organic: [4] },
    { query: "1 bedroom apartments to rent in Murfreesboro", branded: false, mapPack: [8], organic: [] },
    { query: "pet friendly apartments in Murfreesboro", branded: false, mapPack: [5], organic: [] },
    { query: "apartments near mtsu campus", branded: false, mapPack: [], organic: [] },
    { query: "luxury apartments near mtsu", branded: false, mapPack: [3], organic: [4] },
    { query: "apartment complexes near mtsu", branded: false, mapPack: [17], organic: [2] },
  ];
  // Wrong "all queries" range -> sentence removed, the rest kept.
  const r1 = scrubRecClaims("Respond within 48 hours. The property ranks Map Pack #8–#17 for all tested queries except its brand name. Keep going.", { ranks });
  assert.equal(r1, "Respond within 48 hours. Keep going.");
  // A specific range about two named searches (no "all") is left alone.
  const r2 = "Move from Map Pack #5–#6 to top 3 within 120 days.";
  assert.equal(scrubRecClaims(r2, { ranks }), r2);
  // Quoted search followed by its true position is kept; a wrong one is removed.
  const ok = 'It ranks "1 bedroom apartments to rent in Murfreesboro" #8 today.';
  assert.equal(scrubRecClaims(ok, { ranks }), ok);
  assert.equal(scrubRecClaims('Absent for "pet friendly apartments in Murfreesboro" (Map Pack #2). Ok.', { ranks }), "Ok.");
  // "#2 for <quoted>" phrasing is not misread as the previous quote's number.
  const r3 = 'It ranks organic #4 for "luxury apartments near mtsu" and #2 for "apartment complexes near mtsu".';
  assert.equal(scrubRecClaims(r3, { ranks }), r3);
  // Organic depth claims past page 1 (all we can see) become "page 1 of Google"; top 3 stays.
  assert.equal(scrubRecClaims("Absent from organic top 100 and the top 3.", { ranks }), "Absent from page 1 of Google and the top 3.");
  // In-place review tactic sentence removed from the body.
  assert.equal(
    scrubRecClaims("Text move-ins a review link. Place framed QR codes at the front desk and in common areas.", { inPlace: ["qr_office"] }),
    "Text move-ins a review link."
  );
});

test("detectors: reviewTacticsInText finds the tactics a Done card covers; door-hanger sentences are scrubbed after", () => {
  assert.deepEqual(reviewTacticsInText("Add review QR codes to maintenance door hangers"), ["door_hangers"]);
  assert.deepEqual(
    reviewTacticsInText("Trigger review requests. Place framed QR codes at the front desk and leave door hangers after work orders."),
    ["qr_office", "door_hangers"]
  );
  assert.deepEqual(reviewTacticsInText("Respond to every review within 48 hours"), []);
  // Once recorded, a reworded door-hanger sentence inside another card is removed.
  assert.equal(
    scrubRecClaims("Text move-ins a review link. Leave a QR door hanger after every closed work order.", { inPlace: ["door_hangers"] }),
    "Text move-ins a review link."
  );
});

test("detectors: isCarrierIntercept catches carrier 'not in service' recordings, not greetings", () => {
  for (const t of [
    "We're sorry, you have reached a number that has been disconnected or is no longer in service.",
    "The number you have dialed is not in service. Please check the number and dial again.",
    "Your call cannot be completed as dialed.",
    "The number you dialed has been changed or disconnected",
    "this is not a working number",
  ]) assert.equal(isCarrierIntercept(t), true, t);
  for (const t of [
    "Thank you for calling Farmhouse Apartments, our office is currently closed.",
    "Hello?",
    "Please leave a message after the tone and we'll call you back.",
    "",
  ]) assert.equal(isCarrierIntercept(t), false, t);
  assert.equal(isCarrierIntercept(null), false);
});

test("detectors: classifyHeard tells a phone menu, voicemail and a dead line apart (Farmhouse text-back menu)", () => {
  assert.equal(
    classifyHeard("Thank you for calling. Can I text you after our call at this number with details of this community? If so, please press 1 to decline, press 2."),
    "menu"
  );
  assert.equal(classifyHeard("You've reached Farmhouse Apartments. Please leave a message after the tone."), "voicemail");
  assert.equal(classifyHeard("The number you have dialed is not in service."), "intercept");
  assert.equal(classifyHeard("Hello, Farmhouse Apartments, this is Katherine."), null);
  assert.equal(classifyHeard(""), null);
});

test("hours: aptOfficeHoursFromPageText reads the full week from the backup reader's page text", () => {
  const page = "(629) 219-4874\n\nOpen 9am - 6pm Today\n\nView All Hours Office Hours Monday - Friday, 9am - 6pm Saturday, 10am - 5pm Sunday, Closed\n\nLanguage: English";
  assert.deepEqual(aptOfficeHoursFromPageText(page), {
    monday: "9am - 6pm", tuesday: "9am - 6pm", wednesday: "9am - 6pm", thursday: "9am - 6pm", friday: "9am - 6pm",
    saturday: "10am - 5pm", sunday: "Closed",
  });
  const table = "Office Hours\n\n| Monday | 9am - 6pm |\n| Tuesday | 9am - 6pm |\n| Wednesday | 9am - 6pm |\n| Thursday | 9am - 6pm |\n| Friday | 9am - 6pm |\n| Saturday | 10am - 5pm |\n| Sunday | Closed |";
  assert.equal(Object.keys(aptOfficeHoursFromPageText(table) || {}).length, 7);
  // A partial week is never returned as if complete.
  assert.equal(aptOfficeHoursFromPageText("Office Hours Monday - Friday, 9am - 6pm"), null);
  assert.equal(aptOfficeHoursFromPageText("no hours here"), null);
});

test("detectors: classifyHeard recognizes a live answer (Loch Haven: 'This is Destiny. How can I assist?')", () => {
  assert.equal(classifyHeard("Thank you for calling the Lock Haven Apartments. This is Destiny. How can I assist?"), "person");
  assert.equal(classifyHeard("Farmhouse Apartments, Katherine speaking"), "person");
  // Recordings stay recordings.
  assert.equal(classifyHeard("This is the leasing office. Please leave a message after the tone."), "voicemail");
  assert.equal(classifyHeard("How can I help you today? For leasing, press 1."), "menu");
  assert.equal(classifyHeard("This is the Lock Haven leasing office."), null);
});

test("detectors: classifyHeard counts 'How can we assist?' as a person (Loch Haven, all three lines)", () => {
  assert.equal(classifyHeard("Thank you for calling the Lock Haven Apartments. How can we assist?"), "person");
  assert.equal(classifyHeard("Thanks for calling, how can we help you today? For leasing press 1."), "menu");
});

test("Edge 26: hours with 'to -', a hold message, and entity-encoded specials", () => {
  const contact = "Monday: 10:00 AM to - 6:00 PM Tuesday: 10:00 AM to - 6:00 PM Wednesday: 10:00 AM to - 6:00 PM Thursday: 10:00 AM to - 6:00 PM Friday: 10:00 AM to - 6:00 PM Saturday: 10:00 AM to - 5:00 PM Sunday: Closed";
  const h = parseWeekHours(contact);
  assert.equal(Object.keys(h).length, 7);
  assert.match(h.saturday, /10:00 AM to - 5:00 PM/);
  // And it must COMPARE as real hours (it read as unparsed, so the website cell showed only "Sun closed").
  assert.deepEqual(parseHoursToken(h.saturday), { open: 600, close: 1020 });
  assert.deepEqual(parseHoursToken("10:00 AM \nto\n- 6:00 PM"), { open: 600, close: 1080 });
  assert.equal(classifyHeard("We will be with you shortly, this call may be recorded for quality assurance and training purposes."), "hold");
  assert.equal(decodeEntities("first full month&rsquo;s rent &mdash;so you can settle &amp; relax"), "first full month’s rent —so you can settle & relax");
  assert.doesNotMatch(detectWebsiteSpecial("Enjoy waived admin fees, plus $250 off your first full month&rsquo;s rent!") || "", /&rsquo;/);
});

test("detectors: detectWebsiteSpecial prefers the headline special over a program perk (Edge 26)", () => {
  const site =
    "4 WEEKS FREE ON SELECT UNITS! MOVE IN BY 12/15/26!! HOME AMENITIES FLOOR PLANS. " +
    "Edge 26 Apartments is proud to offer a Preferred Employer Program. As a thank-you to the professionals who help our community thrive, we're offering waived application and admin fees, plus $250 off your first full month&rsquo;s rent &mdash;so you can settle in.";
  const got = detectWebsiteSpecial(site) || "";
  assert.match(got, /4 WEEKS FREE ON SELECT UNITS/i);
  assert.match(got, /MOVE IN BY 12\/15\/26/i);
  assert.doesNotMatch(got, /\$250/);
});

test("Edge 26: website 'to -' hours join the vote, so Google is the lone Saturday outlier", () => {
  const site = parseWeekHours(
    "Monday: 10:00 AM \nto\n- 6:00 PM Tuesday: 10:00 AM \nto\n- 6:00 PM Wednesday: 10:00 AM \nto\n- 6:00 PM Thursday: 10:00 AM \nto\n- 6:00 PM Friday: 10:00 AM \nto\n- 6:00 PM Saturday: 10:00 AM \nto\n- 5:00 PM Sunday: Closed"
  );
  const wk = { monday: "10 AM–6 PM", tuesday: "10 AM–6 PM", wednesday: "10 AM–6 PM", thursday: "10 AM–6 PM", friday: "10 AM–6 PM", sunday: "Closed" };
  const v = reconcileOfficeHours([
    { key: "website", label: "the website", hours: site, authoritative: true },
    { key: "google", label: "Google", hours: { ...wk, saturday: "10 AM–6 PM" }, authoritative: true },
    { key: "apartments", label: "Apartments.com", hours: { ...wk, saturday: "10am - 5pm" }, authoritative: false },
  ])!;
  assert.equal(v.website.status, "green");
  assert.equal(v.apartments.status, "green");
  assert.equal(v.google.status, "red");
  assert.match(v.google.note, /the website and Apartments\.com/);
});

test("coverage: hours card states the finding cleanly (no nested parentheses or advice tail)", async () => {
  const { missingFindingCards } = await import("../lib/coverage");
  const [c] = missingFindingCards(
    [{ label: "Office hours listed", google: { status: "red", note: "Lists Sat 10 AM–6 PM, but the website and Apartments.com show Sat 10am–5pm. This conflict misleads prospects. Align it." } }],
    [],
    { aptIsDark: false }
  );
  assert.match(c.what, /The Google Business Profile lists Sat 10 AM–6 PM, but the website and Apartments\.com show Sat 10am–5pm\. Decide/);
  assert.doesNotMatch(c.what, /\(|misleads prospects/);
});

test("Reserve at Sawmill: organic claims past page 1 are restated (Google returns ~10 results)", () => {
  const s = (t: string) => scrubRecClaims(t, { ranks: [] });
  assert.equal(s("It is absent from organic top 30 for all."), "It is absent from page 1 of Google for all.");
  assert.equal(s("The site is not in the top 30 organic results."), "The site is not on page 1 of Google.");
  assert.equal(s("Organic top 20 is all aggregators."), "Page 1 of Google is all aggregators.");
  // Map Pack "top 3" and page-1 "top 10" are untouched.
  assert.equal(s("Move into the visible top 3 and organic top 10."), "Move into the visible top 3 and organic top 10.");
});

test("Reserve at Sawmill: a review card bundling the door hanger is split into its own card", () => {
  const cards = [
    {
      priority: "MAP PACK",
      title: "Text direct Google review links to move-in and renewal residents",
      what: "Within 7 days of move-in and within 30 days of a renewal, send a one-tap Google review link by text. Include the link in the automated work-order-complete notice and place a QR code on the maintenance door hanger left after every completed repair. The property has 57 reviews at 3.9 stars.",
      why: "w",
      effort: "e",
      success: "s",
      source: "src",
    },
  ];
  const out = unbundleReviewTactics(cards, []);
  assert.equal(out.length, 2);
  assert.doesNotMatch(out[0].what, /door hanger/i);
  assert.match(out[0].what, /57 reviews/);
  assert.equal(out[1].title, "Add a review QR code to maintenance door hangers");
  // Already in place (marked Done): sentence removed, no new card.
  const done = unbundleReviewTactics(cards, ["door_hangers"]);
  assert.equal(done.length, 1);
  assert.doesNotMatch(done[0].what, /door hanger/i);
  // A separate door-hanger card already exists: no duplicate.
  const both = unbundleReviewTactics([...cards, { ...cards[0], title: "Leave review door hangers after work orders", what: "Hang them." }], []);
  assert.equal(both.filter((c) => /door hanger/i.test(c.title)).length, 1);
});

test("seoFromRawHtml reads real tags from a rescued page (no false 'missing meta/H1/schema')", async () => {
  const { seoFromRawHtml } = await import("../lib/website-features");
  const html = `<html><head><title>Reserve at Sawmill | Milford, DE</title>
    <meta property="og:title" content="x"><meta content="Spacious 1, 2 &amp; 3 bedroom apartments in Milford, DE." name="description">
    <link rel="canonical" href="https://www.reserveatsawmillapartments.com/">
    <script type="application/ld+json">{"@type":"ApartmentComplex"}</script></head>
    <body><h1 class="hero">Welcome <span>Home</span></h1><a href="/floorplans">Floor plans</a>
    <a href="https://www.reserveatsawmillapartments.com/amenities">Amenities</a><a href="https://other.com/">x</a><a href="tel:555">call</a>
    <script>var junk = "lots of words here";</script><p>Live where you love.</p></body></html>`;
  const s = seoFromRawHtml(html, "https://www.reserveatsawmillapartments.com/");
  assert.equal(s.title, "Reserve at Sawmill | Milford, DE");
  assert.equal(s.metaDescription, "Spacious 1, 2 & 3 bedroom apartments in Milford, DE.");
  assert.equal(s.h1Count, 1);
  assert.equal(s.h1Text, "Welcome Home");
  assert.equal(s.hasCanonical, true);
  assert.equal(s.hasSchema, true);
  assert.equal(s.internalLinks, 2);
  assert.ok(!/junk/.test(String(s.wordCount)) && s.wordCount > 5 && s.wordCount < 20);
  const bare = seoFromRawHtml("<html><head><title>t</title></head><body><p>hi</p></body></html>", "https://a.com/");
  assert.equal(bare.metaDescription, "");
  assert.equal(bare.h1Count, 0);
  assert.equal(bare.hasSchema, false);
});

// URS Nov 2026 reports: the page speed verdict must agree with the numbers in its row.
test("speedAssessment: The Grove mobile real-user data (all passing) grades Good, not 'Needs work'", () => {
  const a = speedAssessment({ lcp: "1.4 s", cls: "0.01", inp: "128 ms" });
  assert.equal(a.verdict, "good");
  assert.deepEqual(a.misses, []);
});
test("speedAssessment: The Grove desktop lab grades Poor and names CLS + TBT as the reasons", () => {
  const a = speedAssessment({ lcp: "1.4 s", cls: "0.324", tbt: "2,130 ms" });
  assert.equal(a.verdict, "poor");
  assert.equal(a.misses.length, 2);
  assert.match(a.misses[0], /^CLS 0\.324 .*0\.1 or less/);
  assert.match(a.misses[1], /^TBT 2,130 ms .*200 ms or less/);
});
test("speedAssessment: Saddlebrook mobile with no INP still grades on LCP + CLS", () => {
  assert.equal(speedAssessment({ lcp: "2.1 s", cls: "0.02", inp: "—" }).verdict, "good");
});
test("speedAssessment: Saddlebrook desktop lab (CLS 0.299, TBT 810 ms) is Poor; borderline values are Needs work", () => {
  assert.equal(speedAssessment({ lcp: "1.6 s", cls: "0.299", tbt: "810 ms" }).verdict, "poor");
  assert.equal(speedAssessment({ lcp: "2.9 s", cls: "0", tbt: "10 ms" }).verdict, "needs");
  assert.equal(speedAssessment({ lcp: "—", cls: "—", tbt: "—" }).verdict, null);
});

test("psiFixList: a PASSING check with a savings figure is not a fix; CLS causes are (Latitude desktop)", () => {
  const fixes = psiFixList({
    "server-response-time": { title: "Initial server response time was short", score: 1, details: { type: "opportunity", overallSavingsMs: 191 } },
    "unused-css-rules": { title: "Reduce unused CSS", score: 0.5, details: { type: "opportunity", overallSavingsMs: 600 } },
    "unsized-images": { title: "Image elements do not have explicit width and height", score: 0.5, metricSavings: { CLS: 0.3 } },
    "cumulative-layout-shift": { title: "Cumulative Layout Shift", score: 0, metricSavings: { CLS: 0.6 } },
    "bootup-time": { title: "Reduce JavaScript execution time", score: 0.4, metricSavings: { TBT: 450 } },
    "tiny": { title: "Tiny win", score: 0.5, details: { type: "opportunity", overallSavingsMs: 40 } },
  });
  assert.deepEqual(fixes.map((f) => f.title), [
    "Reduce unused CSS",
    "Reduce JavaScript execution time",
    "Image elements do not have explicit width and height",
  ]);
  assert.equal(fixes[2].savingsMs, null);
});
