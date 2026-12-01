import {
    clearPendingNativeLinkPrompt,
    installOfflineBanner,
    isConnectivityError,
    isOffline,
    LINK_PROMPT_NATIVE_HEADER,
    nativeProviderIdToken,
    pendingNativeLinkPrompt,
    requestJson,
    SESSION_EXPIRED_PRESERVED_MESSAGE,
    setBeforeAuthenticationRequired,
    triggerAuthenticationRequired,
} from "./app-api.js";
import {
    shouldRenderTodayAdSlot,
    shouldShowAndroidBanner,
} from "./ads-policy.js";
import {
    displayWeightUnit,
    savedWeightUnit,
    weightFromGrams,
} from "./weight-display.js";
import {
    accountRoutes,
    accountTitles,
    handleAccountAction,
    handleAccountSubmit,
    isAccountRoute,
    renderAccountRoute,
} from "./app-account.js";
import {
    downscaleImageFile,
    installPhotoCapture,
    photoCaptureMarkup,
    setPhotoCaptureFiles,
} from "./photo-capture.js";
import { defaultMealType } from "./meal-slot.js";
import { formatRecipeQuantity } from "./quantity-format.js";
import {
    PROGRESS_HUB_SEGMENTS,
    ROUTE_FEATURE_MODULES,
    applyFeatureNav,
    kitchenHubSegments,
    moduleOffNotice,
    normalizeFeatureFlags,
    queueModuleOffNotice,
    takeModuleOffNotice,
} from "./feature-nav.js";
import { renderPantryView } from "./pantry-view.js";
import {
    applyRangeTap,
    eachDateInRange,
    emptyRangeSelection,
    rangeAverageBasis,
    rangeAverageLine,
    rangeCellState,
} from "./range-selection.js";

installPhotoCapture();

const state = {
    bootstrap: null,
    linkPromptChecked: false,
    postAuthRestoreChecked: false,
    route: "today",
    date: null,
    mealHistoryDays: 1,
    mealHistoryQuery: "",
    trendsRangeKey: "month",
    trendsEditing: false,
    trendsData: null,
    trendsCheckin: null,
    trendsDonutModes: new Map(),
    // Today navigation (brief items 1–2): month summaries cached per
    // displayed month ("YYYY-MM" → Map<date, counts>) so flipping back
    // to a seen month never refetches; todayDayData stashes the day's
    // meals/totals/goals for the macro breakdown sheet (item 5).
    calendarMonths: new Map(),
    todayDayData: null,
    // Forward view: the rendered future day's projection, stashed for
    // the planned breakdown sheet (same pattern as todayDayData).
    plannedDayData: null,
    // Range mode (cohesion slice 2): todayRange is the committed
    // { start, end } the Today view is re-based on (null = single
    // day); rangeSelection is the calendar's in-progress picking
    // state (see range-selection.js); rangeDayData stashes the last
    // range payload for the breakdown sheet.
    todayRange: null,
    rangeSelection: emptyRangeSelection(),
    rangeDayData: null,
    shoppingMode: false,
    // "Already have it": pantry items the run-out prompt has already
    // covered this session ("scope:pantry_item_id") — asked once per
    // list session, never nagged again.
    pantryRunOutPrompted: new Set(),
    // Cross-work slice 5: the plan → pantry shortfall rundown for the
    // current week (null = no indicator: modules off, nothing short,
    // or not loaded yet). Items gain `added: true` as the user adds
    // them from the rundown — nothing is ever added automatically.
    shortfall: null,
    // Recipes library (cross-work slice 2): the last fetched library,
    // the search query, and the sort selection. The sort is session
    // view state (sessionStorage, like shopping mode) — there is no
    // settings surface for it.
    recipeLibrary: [],
    recipeQuery: "",
    recipeSort: "most-cooked",
    cookQuery: "",
    cookFilters: {
        dish: "",
        method: "",
        flavor: "",
        dateFrom: "",
        dateTo: "",
        status: "all",
    },
    waterEntries: [],
    weightEntries: [],
    guided: { context: null, draft: null, groceries: null, latestSwap: null },
    controller: null,
};

const mealComposer = {
    items: [],
    options: new Map(),
    searchTimer: null,
    searchSeq: 0,
    searchController: null,
    usuals: new Map(),
    yesterday: null,
    mealTypeTouched: false,
    idempotencyKey: null,
};

const mealDraftReview = {
    draft: null,
    options: new Map(),
    pendingManual: [],
    searchTimer: null,
    searchSeq: 0,
    searchController: null,
    addTextMessage: null,
    // Photo-flow audit (2026-11-12): honest in-place feedback inside
    // the modal dialog — toasts render outside the dialog and are
    // painted under its top layer, so anything the review's buttons
    // need to say must be said here, in the dialog itself.
    addTextWorking: false,
    actionNote: null,
    // Simplified review (2026-11-12 approval): while a note is being
    // applied, the review renders its re-analyzing state from this.
    addTextBusy: null,
    // Multi-photo (2026-11-12): true while the draft is being
    // re-estimated from a changed session photo set.
    photoBusy: false,
    // Photo-flow P4 (one coherent save model): unsaved edits are
    // tracked explicitly, survive re-renders via a DOM snapshot, and
    // are committed by the single Save changes action.
    dirtyItems: new Set(),
    detailsDirty: false,
    expandedItems: new Set(),
    savedMessage: null,
    suppressSnapshot: false,
};

const recipeComposer = {
    ingredients: [],
    options: new Map(),
    searchTimer: null,
    searchSeq: 0,
    searchController: null,
};

const recipeCompose = {
    groceryItems: [],
};

const recipeImport = {
    draft: null,
    progressTimer: null,
    controller: null,
};

const recipeImportSteps = [
    {
        label: "Checking the URL",
        detail: "Verifying the address and contacting the public recipe page.",
    },
    {
        label: "Parsing recipe details",
        detail: "Reading ingredients, servings, timing, and instructions.",
    },
    {
        label: "Interpreting ingredient language",
        detail: "Applying reasonable defaults to alternatives, ranges, and preparation words.",
    },
    {
        label: "Matching ingredients",
        detail: "Comparing ingredients with nutrition sources.",
    },
    {
        label: "Preparing your review",
        detail: "Calculating nutrition and building the editable recipe.",
    },
];

const savedFoodManager = {
    options: new Map(),
    foods: [],
    searchSeq: 0,
    searchController: null,
};

const webMealImport = {
    table: null,
    mapping: {},
    dateFormat: "iso",
    energyUnit: "kcal",
    sourceApp: "",
    rows: [],
    skipped: 0,
    warnings: [],
    preview: null,
    result: null,
    fileName: "",
    busy: false,
};

const recipeNutrientFields = [
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "fiber_g",
    "sugar_g",
    "sodium_mg",
];

const content = document.getElementById("app-content");
const toastRegion = document.getElementById("toast-region");
const dialog = document.getElementById("app-dialog");

const routes = {
    "/app": "today",
    "/app/": "today",
    "/app/log": "log",
    "/app/insights": "insights",
    "/app/trends": "trends",
    "/app/foods": "foods",
    "/app/recipes": "recipes",
    "/app/cooks": "cooks",
    "/app/plan": "plan",
    "/app/pantry": "pantry",
    "/app/groceries": "groceries",
    "/app/chat": "chat",
    ...accountRoutes,
};

// Per-route names. The visible header band that used to display these
// was removed (the sidebar and bottom nav already name the page); the
// second element of each pair still feeds the browser-tab title. The
// first element is the retired band's kicker, retained so every pair
// keeps the shape of the shared accountTitles map from app-account.js.
const titles = {
    today: ["Daily workspace", "Today"],
    log: ["Nutrition history", "History"],
    trends: ["Patterns and progress", "Trends"],
    foods: ["Reusable nutrition data", "Saved foods"],
    recipes: ["Structured cooking memory", "Recipes"],
    cooks: ["Cooking sessions", "Cooks"],
    plan: ["Personal and household", "Meal Plan"],
    pantry: ["Kitchen inventory", "Pantry"],
    groceries: ["Shopping workspace", "Groceries"],
    chat: ["AI chat agent", "Chat"],
    ...accountTitles,
};

const sourceLabels = {
    usda: "USDA",
    open_food_facts: "Open Food Facts",
    published_restaurant: "Published restaurant",
    saved_food: "Saved food",
    past_meal: "Past meal",
    user_supplied: "User supplied",
    model_estimate: "Model estimate",
    legacy_aggregate: "Legacy entry",
};

const sourceClasses = {
    usda: "source-usda",
    open_food_facts: "source-off",
    published_restaurant: "source-restaurant",
    saved_food: "source-saved",
    past_meal: "source-saved",
    user_supplied: "confidence-chip",
    model_estimate: "source-estimate",
    legacy_aggregate: "confidence-chip",
};

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

// One idempotency key per form/composer session (W2 logging math
// Findings 5 & 6): minted when a form opens, reused by every retry
// of that form's submit, and rotated only on success or an explicit
// fresh start — so a timeout/network retry or a post-401 reload
// deduplicates server-side instead of double-logging.
function createIdempotencyKey() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return `client-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function dateInTimezone(timeZone, instant = new Date()) {
    const value = instant instanceof Date ? instant : new Date(instant);
    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: timeZone || "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    });
    const parts = Object.fromEntries(
        formatter
            .formatToParts(value)
            .filter((part) => part.type !== "literal")
            .map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftDate(date, days) {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

function formatDate(date, options = {}) {
    return new Intl.DateTimeFormat("en-US", {
        month: "long",
        day: "numeric",
        year: options.year ? "numeric" : undefined,
        weekday: options.weekday ? "long" : undefined,
        timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
}

function formatTime(value, timezone) {
    if (!value) return "Time not recorded";
    return new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: timezone || state.bootstrap?.profile?.timezone || "UTC",
    }).format(new Date(value));
}

const MEAL_TYPE_OPTIONS = [
    ["breakfast", "Breakfast"],
    ["lunch", "Lunch"],
    ["dinner", "Dinner"],
    ["snack", "Snack"],
];

/** The four meal-type <option>s with `selected` on the given type. */
function mealTypeOptionsHtml(selected) {
    return MEAL_TYPE_OPTIONS.map(
        ([value, label]) =>
            `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`,
    ).join("");
}

function number(value, digits = 0) {
    if (value == null || Number.isNaN(Number(value))) return "—";
    return new Intl.NumberFormat("en-US", {
        maximumFractionDigits: digits,
    }).format(Number(value));
}

function percent(value, target) {
    if (!target || target <= 0) return null;
    return Math.max(
        0,
        Math.min(100, Math.round((Number(value || 0) / target) * 100)),
    );
}

function sourceBadge(type) {
    const label = sourceLabels[type] || type || "Source unavailable";
    const className = sourceClasses[type] || "confidence-chip";
    return `<span class="source-chip ${className}">${escapeHtml(label)}</span>`;
}

function confidenceLabel(value) {
    if (value == null) return "";
    return value >= 0.85
        ? "High confidence"
        : value >= 0.6
          ? "Medium confidence"
          : "Low confidence";
}

function confidenceBadge(value) {
    const label = confidenceLabel(value);
    return label ? `<span class="confidence-chip">${label}</span>` : "";
}

/**
 * Owner ruling (2026-11-22): an estimate that came from a meal photo
 * says "Photo estimate", not "Model estimate" — the item's source
 * snapshot records the photo grounding layer, so the label follows
 * the record. Estimates from any other route keep "Model estimate".
 */
function isPhotoDerivedItem(item) {
    return item?.sourceSnapshot?.resolution_layer === "meal_photo_grounding";
}

function sourceLabelFor(item) {
    if (item?.sourceType === "model_estimate" && isPhotoDerivedItem(item))
        return "Photo estimate";
    return (
        sourceLabels[item?.sourceType] ||
        item?.sourceType ||
        "Source unavailable"
    );
}

/**
 * Owner ruling (2026-11-22): item assumptions are never printed by
 * default — they take up the card. When an item carries assumptions,
 * its source chip becomes the toggle that reveals them inline; items
 * without assumptions keep the plain chip.
 */
function sourceBadgeToggle(item) {
    const label = sourceLabelFor(item);
    const className = sourceClasses[item.sourceType] || "confidence-chip";
    if (!item.assumptions?.length)
        return `<span class="source-chip ${className}">${escapeHtml(label)}</span>`;
    return `<button type="button" class="source-chip ${className} chip-toggle" data-action="toggle-item-assumptions" aria-expanded="false">${escapeHtml(label)} <span class="chip-caret" aria-hidden="true">▸</span></button>`;
}

function itemAssumptionsHtml(item) {
    if (!item.assumptions?.length) return "";
    return `<small class="item-assumptions" hidden>Assumptions: ${escapeHtml(item.assumptions.join("; "))}</small>`;
}

// Toast top layer (extracted from closed PR #342): the region is a
// manual popover, so toasts paint in the browser's top layer above
// modal dialogs instead of underneath them. Shown on first append,
// hidden again once the last toast leaves.
function showToastRegion() {
    if (typeof toastRegion.showPopover !== "function") return;
    if (!toastRegion.matches(":popover-open")) {
        try {
            toastRegion.showPopover();
        } catch {
            // The region stays visible through the stylesheet fallback.
        }
    }
}

function hideToastRegionIfEmpty() {
    if (toastRegion.childElementCount > 0) return;
    if (typeof toastRegion.hidePopover !== "function") return;
    if (toastRegion.matches(":popover-open")) {
        try {
            toastRegion.hidePopover();
        } catch {
            // Nothing to hide when the popover is already closed.
        }
    }
}

function toast(message, kind = "success") {
    const element = document.createElement("div");
    element.className = "toast";
    element.textContent = message;
    if (kind === "error") element.style.borderColor = "var(--danger-700)";
    toastRegion.append(element);
    showToastRegion();
    window.setTimeout(() => {
        element.remove();
        hideToastRegionIfEmpty();
    }, 4200);
}

// A toast carrying one action (recipe experience R3: the grocery
// confirmation reports added/merged counts with a one-tap jump to
// the list). Lives longer than a plain toast because it asks for a tap.
function toastAction(message, actionLabel, onAction) {
    const element = document.createElement("div");
    element.className = "toast toast-action";
    const text = document.createElement("span");
    text.textContent = message;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-secondary button-small";
    button.textContent = actionLabel;
    button.addEventListener("click", () => {
        element.remove();
        hideToastRegionIfEmpty();
        onAction();
    });
    element.append(text, button);
    toastRegion.append(element);
    showToastRegion();
    window.setTimeout(() => {
        element.remove();
        hideToastRegionIfEmpty();
    }, 9000);
}

async function api(path, options = {}) {
    if (state.controller) state.controller.abort();
    const controller = new AbortController();
    if (!options.keepPrevious) state.controller = controller;
    return requestJson(path, {
        ...options,
        signal: options.signal || controller.signal,
    });
}

// Food-search race guard (W2 Finding 2): each search surface owns a
// monotonic sequence token and an AbortController. Starting a search
// aborts the surface's previous request and bumps the token; a
// response may render only while its token is still current AND the
// surface's input still holds the query it was fired with (the input
// check closes the debounce gap before the next search fires).
function beginSurfaceSearch(surface) {
    surface.searchController?.abort();
    const controller = new AbortController();
    surface.searchController = controller;
    surface.searchSeq = (surface.searchSeq || 0) + 1;
    return { seq: surface.searchSeq, controller };
}

function isCurrentSurfaceSearch(surface, seq, inputId, expectedQuery) {
    if (seq !== surface.searchSeq) return false;
    if (inputId !== null) {
        const input = document.getElementById(inputId);
        if (
            input &&
            input.value.trim() !== String(expectedQuery ?? "").trim()
        ) {
            return false;
        }
    }
    return true;
}

// The native banner renders INSIDE the in-flow Today slot (Amendment D
// placement law): the web layer measures the slot's viewport geometry
// and forwards it with every placement sync, and the native plugins
// glue the banner to exactly that rect — never a bottom-anchored
// overlay. A visible sync with no slot on screen forwards slotRect:
// null and the plugins hold the banner back until a rect arrives.
function measureTodayAdSlotRect() {
    const slot = document.querySelector('[data-testid="today-ad-slot"]');
    if (!slot) return null;
    const rect = slot.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

let lastAdPayloadKey = null;

function syncAndroidAdPlacement() {
    if (typeof window.MunchAds?.setBannerVisible !== "function") return;
    // ADS DEMO (test distributions only): the packaged runtime carries
    // window.__MUNCH_ADS_DEMO_TEST_BUILD__ when the bundle was built with
    // MUNCH_ADS_DEMO_TEST_BUILD=1 (Michael, 2026-11-12). The demo state
    // overrides the flag + Premium gates here so the slot renders, but
    // the native plugins honor it only in non-store distributions and
    // only ever load Google TEST units under it — a store build ignores
    // the flag even if a marked bundle were promoted to the store.
    const demoTestBuild = window.__MUNCH_ADS_DEMO_TEST_BUILD__ === true;
    const adFree = demoTestBuild
        ? false
        : state.bootstrap?.androidEntitlements?.adFree;
    // ADS-FOUNDATION: bootstrap.ads.enabled is the server-driven remote
    // flag (MUNCH_ADS_ENABLED, DEFAULT OFF). It is forwarded to the
    // native plugin, which fail-closes on anything but an explicit
    // true — so a stale or flag-less bootstrap makes no ad load attempt.
    const adsEnabled = demoTestBuild ? true : state.bootstrap?.ads?.enabled;
    const visible = shouldShowAndroidBanner({
        route: state.route,
        pathname: location.pathname,
        dialogOpen: dialog.open,
        adFree,
        adsEnabled,
    });
    const payload = {
        visible,
        adFree: adFree !== false,
        adsEnabled: adsEnabled === true,
        demoTestAds: demoTestBuild,
        slotRect: visible ? measureTodayAdSlotRect() : null,
    };
    // Scroll/resize re-syncs fire constantly while Today scrolls; the
    // native side is stateful, so an unchanged payload (same gates,
    // same slot geometry) is a no-op — skip the bridge hop. A failed
    // hop clears the key so the next sync retries.
    const payloadKey = JSON.stringify(payload);
    if (payloadKey === lastAdPayloadKey) return;
    lastAdPayloadKey = payloadKey;
    void window.MunchAds.setBannerVisible(payload).catch(() => {
        if (lastAdPayloadKey === payloadKey) lastAdPayloadKey = null;
    });
}

// S6 slice 1: the app's single ad slot (Amendment D final placement
// law) — an in-flow reserve on Today, directly under the "Today's
// guidance" panel and above Meals. Behind the ADS-FOUNDATION remote
// flag (DEFAULT OFF): while the flag is off, for Premium, or on the
// website (no native ad surface), this returns an empty string and the
// slot renders nothing at all — no element, no reserved space.
function todayAdSlotMarkup() {
    const demoTestBuild = window.__MUNCH_ADS_DEMO_TEST_BUILD__ === true;
    const show = shouldRenderTodayAdSlot({
        route: state.route,
        adsEnabled: demoTestBuild ? true : state.bootstrap?.ads?.enabled,
        adFree: demoTestBuild
            ? false
            : state.bootstrap?.androidEntitlements?.adFree,
        nativeAdsAvailable:
            typeof window.MunchAds?.setBannerVisible === "function",
    });
    if (!show) return "";
    return `<div class="today-ad-slot" data-testid="today-ad-slot" role="complementary" aria-label="Advertisement"><span class="today-ad-tag" aria-hidden="true">Ad</span><span class="today-ad-label" aria-hidden="true">Advertisement</span></div>`;
}

// Chat v2 placement (Contextual only, brief Rulings addendum 4): the
// chat agent has NO global entry — no nav item, no tab, no More row.
// Each surface that earns one carries this single entry row, which
// opens the chat pre-seeded with that surface's context (the
// concept-2 pattern from the placement comparison book: hairline
// rules, serif label, italic subline naming the attached context,
// green arrow; grammar in app-overrides.css). Premium gating is not
// copy here: the row is identical for every tier, and the chat view
// itself renders the honest gate for Free accounts.
function chatEntryRow(surface, label, subline) {
    return `<a class="entry-row" href="/app/chat?surface=${surface}" data-testid="chat-entry-${surface}"><span class="entry-row-text"><span class="entry-row-label">${label}</span><span class="entry-row-sub">${subline}</span></span><span class="entry-row-arrow" aria-hidden="true">→</span></a>`;
}

// The brain glyph (design-authority addendum): ONE icon with ONE
// meaning app-wide — "talk to the assistant about this." It lives in a
// surface's header area, never as a floating button, never badged,
// filled, or gold; the accessible label carries the words because the
// glyph alone does not teach itself.
const BRAIN_ICON_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4.2C10.3 2.9 7.2 3.5 6.4 6 4.9 6.9 4.3 9 5.1 10.7 4.3 12.5 5 14.9 6.6 15.5 7.1 18 9.9 19 12 17.9"/><path d="M12 4.2c1.7-1.3 4.8-0.7 5.6 1.8 1.5 0.9 2.1 3 1.3 4.7 0.8 1.8 0.1 4.2-1.5 4.8-0.5 2.5-3.3 3.5-5.4 2.4"/><path d="M12 4.2v13.7"/><path d="M6.9 8.6c1-0.5 2.1-0.2 2.8 0.6"/><path d="M7.2 13c0.9 0.5 2 0.4 2.8-0.2"/><path d="M17.1 8.6c-1-0.5-2.1-0.2-2.8 0.6"/><path d="M16.8 13c-0.9 0.5-2 0.4-2.8-0.2"/></svg>`;

function brainChatLink(surface, label) {
    return `<a class="brain-link" href="/app/chat?surface=${surface}" data-testid="brain-entry-${surface}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${BRAIN_ICON_SVG}</a>`;
}

function setLoading(label = "Loading your Munch workspace…") {
    // Motion pass (design-authority-addendum-motion rule 2): in-view
    // loading is the held skeleton layout only — the label stays as a
    // screen-reader status, never as visible text on the surface.
    content.innerHTML = `<div class="loading-state"><div><div class="skeleton" style="width:180px;height:18px"></div><div class="skeleton spacer-top" style="width:min(70vw,360px);height:54px"></div><p class="sr-only" role="status">${escapeHtml(label)}</p></div></div>`;
}

function errorState(error) {
    if (error?.name === "AbortError") return;
    // S4: an unreachable API (device offline or service down) is a
    // designed state, not a raw error or a hanging spinner. The session
    // is untouched by connectivity failures — a stored session stays
    // signed in and data loads when the connection returns. Writes are
    // never queued (Decision 6); the transport says so at the attempt.
    if (isConnectivityError(error) || isOffline()) {
        content.innerHTML = `<div class="error-state offline-state" data-testid="api-down-state"><div><p class="section-kicker">Connection</p><h2>Can't reach Munch</h2><p>Munch can't load this view right now — you're offline, or the service is briefly unavailable. If you're signed in, your session stays saved on this device and your data will load as soon as the connection returns.</p><button class="button button-primary spacer-top" data-action="refresh">Try again</button></div></div>`;
        return;
    }
    content.innerHTML = `<div class="error-state"><div><h2>That view could not be loaded.</h2><p>${escapeHtml(error?.message || "An unexpected error occurred.")}</p><button class="button button-primary spacer-top" data-action="refresh">Try again</button></div></div>`;
}

function hubTabsMarkup(segments, activeRoute, ariaLabel) {
    if (!segments?.length || segments.length < 2) return "";
    return `<nav class="hub-tabs" aria-label="${escapeHtml(ariaLabel)}">${segments
        .map((seg) => {
            const active = seg.route === activeRoute;
            return `<a class="hub-tab${active ? " is-active" : ""}" href="${escapeHtml(seg.href)}"${active ? ' aria-current="page"' : ""}>${escapeHtml(seg.label)}</a>`;
        })
        .join("")}</nav>`;
}

function progressHubTabsMarkup(activeRoute) {
    return hubTabsMarkup(
        PROGRESS_HUB_SEGMENTS,
        activeRoute,
        "Progress sections",
    );
}

function kitchenHubTabsMarkup(activeRoute) {
    return hubTabsMarkup(
        kitchenHubSegments(state.bootstrap?.features),
        activeRoute,
        "Kitchen sections",
    );
}

const KITCHEN_LAST_KEY = "munch-kitchen-last";

function rememberKitchenRoute(route) {
    try {
        sessionStorage.setItem(KITCHEN_LAST_KEY, route);
    } catch {
        // Storage unavailable
    }
}

function preferredKitchenHref(features) {
    const segments = kitchenHubSegments(features);
    if (!segments.length) return "/app";
    try {
        const last = sessionStorage.getItem(KITCHEN_LAST_KEY);
        const match = segments.find((seg) => seg.route === last);
        if (match) return match.href;
    } catch {
        // Storage unavailable
    }
    return segments[0].href;
}

function setActiveRoute(route) {
    const progressRoutes = new Set(["trends", "log", "foods"]);
    const kitchenRoutes = new Set(["plan", "recipes", "pantry", "cooks"]);
    const moreRoutes = new Set([
        "more",
        "goals",
        "household",
        "settings",
        "settings-profile",
        "settings-features",
        "settings-goals",
        "settings-billing",
        "settings-connections",
        "settings-data",
        "settings-account",
    ]);
    if (kitchenRoutes.has(route)) rememberKitchenRoute(route);
    const primaryRoute = route.startsWith("settings-") ? "settings" : route;
    document.querySelectorAll("[data-route]").forEach((link) => {
        const requested = link.dataset.route;
        if (requested === "kitchen") {
            link.href = preferredKitchenHref(state.bootstrap?.features);
        }
        const active =
            requested === primaryRoute ||
            (requested === "progress" && progressRoutes.has(route)) ||
            (requested === "kitchen" && kitchenRoutes.has(route)) ||
            (requested === "more" && moreRoutes.has(route));
        link.classList.toggle("is-active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
    const [, title] = titles[route] || titles.today;
    document.title = `${title} — Munch`;
}

function metricCard(
    label,
    value,
    unit,
    target,
    primary = false,
    detail = null,
) {
    const progress = percent(value, target);
    const targetText = target
        ? `${number(target, 1)} ${escapeHtml(unit)} target`
        : "No target set";
    if (!detail) {
        return `<article class="summary-card ${primary ? "primary" : ""}"><span>${escapeHtml(label)}</span><strong>${number(value, 1)}${unit ? `<small>${escapeHtml(unit)}</small>` : ""}</strong><small>${targetText}</small>${progress == null ? "" : `<div class="progress" aria-label="${progress}% of target"><span style="width:${progress}%"></span></div>`}</article>`;
    }
    // UX fix wave F2: a totals card with a decomposition is a toggle —
    // one tap expands the breakdown inline under the totals (Michael's
    // ruling), a second tap collapses it. No navigation, no sheet.
    // F9: on Today the target line links to Settings → Nutrition
    // targets, the surface that owns the values it displays.
    const targetLine = detail.targetLink
        ? `<a class="metric-target-link" href="/app/settings/goals">${targetText}</a>`
        : targetText;
    // Tools-to-top N6: a card may carry a compact add action at its
    // head (Today's Water / Weight cards), wired to the same
    // data-action dialog as the full-size buttons — one tap from the
    // card itself instead of a scroll to the Daily-details foot.
    const headAction = detail.headAction
        ? `<button type="button" class="metric-head-add" data-action="${detail.headAction.action}" aria-label="${escapeHtml(detail.headAction.label)}" title="${escapeHtml(detail.headAction.label)}">+</button>`
        : "";
    return `<article class="summary-card ${primary ? "primary" : ""}"><button type="button" class="summary-card-toggle" data-action="toggle-metric-detail" aria-expanded="false" aria-controls="metric-detail-${detail.key}"><span>${escapeHtml(label)}</span><strong>${number(value, 1)}${unit ? `<small>${escapeHtml(unit)}</small>` : ""}</strong><span class="metric-chevron" aria-hidden="true">▾</span></button>${headAction}<small>${targetLine}</small>${progress == null ? "" : `<div class="progress" aria-label="${progress}% of target"><span style="width:${progress}%"></span></div>`}<div class="metric-detail" id="metric-detail-${detail.key}" hidden>${detail.body}</div></article>`;
}

function metricDetailRow(label, valueText) {
    return `<div class="metric-detail-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(valueText)}</strong></div>`;
}

// Photo-flow P5 (client belt-and-braces): photo meals confirmed
// before the server-side fix can still carry the placeholder
// description. On every surface a confirmed meal is named from its
// items instead — the first item, plus how many more.
const PHOTO_PLACEHOLDER_DESCRIPTION = "Photo estimate — check portions";

function mealDisplayName(meal) {
    const description = String(meal?.description ?? "").trim();
    if (description && description !== PHOTO_PLACEHOLDER_DESCRIPTION) {
        return description;
    }
    const items = meal?.items ?? [];
    const firstName = String(items[0]?.name ?? "").trim();
    if (firstName) {
        const extra = items.length - 1;
        return extra > 0 ? `${firstName} + ${extra} more` : firstName;
    }
    return description || "Untitled meal";
}

// The decomposition behind a meal-based total (F2): every meal's
// contribution, so the aggregate visibly adds up. Multi-day ranges
// group by day — a per-meal list for a 90-day total would bury the
// math it exists to show.
// The local calendar day a meal belongs to, for grouping History
// breakdowns: the server-supplied loggedOn (profile timezone) when
// present, else the logged_at instant converted into the workspace /
// profile timezone — never the raw UTC date slice.
function mealLocalDay(meal, timezone) {
    if (meal?.loggedOn && /^\d{4}-\d{2}-\d{2}$/.test(meal.loggedOn)) {
        return meal.loggedOn;
    }
    if (!meal?.logged_at) return "";
    const tz = timezone || state.bootstrap?.profile?.timezone || "UTC";
    try {
        return dateInTimezone(tz, meal.logged_at);
    } catch {
        return String(meal.logged_at).slice(0, 10);
    }
}

function mealMetricDetail(
    meals,
    field,
    unit,
    { groupByDay = false, timezone } = {},
) {
    const list = meals || [];
    if (!list.length)
        return `<p class="metric-detail-empty">No meals logged for this period.</p>`;
    const digits = field === "calories" ? 0 : 1;
    const format = (value) => `${number(value || 0, digits)}${unit}`;
    let total = 0;
    let rows = "";
    if (groupByDay) {
        const byDay = new Map();
        for (const meal of list) {
            const day = mealLocalDay(meal, timezone);
            byDay.set(day, (byDay.get(day) || 0) + (meal[field] || 0));
            total += meal[field] || 0;
        }
        rows = [...byDay.entries()]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([day, value]) =>
                metricDetailRow(formatDate(day), format(value)),
            )
            .join("");
    } else {
        rows = list
            .map((meal) => {
                total += meal[field] || 0;
                return metricDetailRow(
                    `${formatTime(meal.logged_at)} · ${mealDisplayName(meal)}`,
                    format(meal[field]),
                );
            })
            .join("");
    }
    return `${rows}<div class="metric-detail-row metric-detail-total"><span>Total</span><strong>${escapeHtml(format(total))}</strong></div>`;
}

// Water bottle presets (Michael, 2026-11-13): most people drink from
// a bottle, so the Add water dialog leads with one-tap chips for real
// bottle sizes. A chip tap IS the log — it posts the converted ml to
// the same endpoint the manual form uses, closes the dialog, and
// confirms with the action toast's Undo (a real delete of the entry
// just created). Storage stays amount_ml everywhere; ounces exist
// only at this entry surface. "My bottle" was rejected — the six
// presets suffice — and there is deliberately no flavored-drink
// handoff: water entries stay hydration-only and Notes stays a
// personal-reference label, never parsed.
const WATER_ML_PER_FL_OZ = 29.5735;

function waterOzToMl(oz) {
    return Math.round(Number(oz) * WATER_ML_PER_FL_OZ);
}

function waterBottlePresets() {
    return [12, 16.9, 20, 24, 32, 40].map((oz) => ({
        oz,
        ozLabel: String(oz),
        ml: waterOzToMl(oz),
    }));
}

// The manual form's stored amount: fl oz converts at the same rate
// the chips use; ml stores the typed value (rounded — the endpoint
// takes whole ml). Unusable input returns NaN so the endpoint's
// validation answers, exactly as the typed-ml form behaved before.
function waterFormAmountMl(amount, unit) {
    if (amount === "" || amount == null) return NaN;
    const value = Number(amount);
    if (!Number.isFinite(value)) return NaN;
    return unit === "oz" ? waterOzToMl(value) : Math.round(value);
}

function waterPresetChipsMarkup() {
    const chips = waterBottlePresets()
        .map(
            (preset) =>
                `<button class="preset-chip" type="button" data-action="water-preset" data-ml="${preset.ml}" data-oz-label="${preset.ozLabel}"><span class="oz">${preset.ozLabel} oz</span><span class="ml">${number(preset.ml)} ml</span></button>`,
        )
        .join("");
    return `<div class="preset-grid" role="group" aria-label="Bottle sizes">${chips}</div>`;
}

function addWaterDialogMarkup() {
    return `${waterPresetChipsMarkup()}<div class="form-divider"><span>Or enter an amount</span></div><form id="water-form" class="auth-form"><div class="field"><span>Amount</span><div class="amount-row"><input class="amount-input" name="amount" type="number" step="any" required value="12" /><select class="unit-select" name="unit" aria-label="Amount unit"><option value="ml">ml</option><option value="oz" selected>fl oz</option></select></div><p class="convert-hint">≈ ${number(waterOzToMl(12))} ml</p></div><label class="field"><span>Notes</span><input name="notes" placeholder="Optional" /></label><button class="button button-primary" type="submit">Add water</button></form>`;
}

// The live stored-ml hint under the manual amount row: visible only
// in fl oz mode, always showing what will actually be stored.
function updateWaterConvertHint(form) {
    const hint = form?.querySelector?.(".convert-hint");
    if (!hint) return;
    const ml = waterFormAmountMl(
        form.elements?.amount?.value,
        form.elements?.unit?.value,
    );
    if (form.elements?.unit?.value === "oz" && Number.isFinite(ml)) {
        hint.hidden = false;
        hint.textContent = `≈ ${number(ml)} ml`;
    } else {
        hint.hidden = true;
    }
}

// F8 via F2 + 2026-11-29 Today declutter: the Water & Weight cards'
// decompositions carry the day's entries WITH inline Edit/Delete and
// the Add action, eliminating the duplicate Hydration/Weight entry
// panels that previously sat at the bottom of Today.
function waterMetricDetail(entries) {
    const rows = [...(entries || [])]
        .reverse()
        .map((entry) => {
            const id = entry.id;
            const amount = entry.amount_ml ?? entry.amountMl;
            const loggedAt = entry.logged_at ?? entry.loggedAt;
            const actions = id
                ? `<div class="auth-actions metric-detail-entry-actions"><button class="button button-quiet button-small" type="button" data-action="edit-water" data-id="${escapeHtml(id)}">Edit</button><button class="button button-quiet button-small" type="button" data-action="delete-water" data-id="${escapeHtml(id)}">Delete</button></div>`
                : "";
            return `<div class="food-row metric-detail-entry"><div class="metric-detail-entry-copy"><strong>${number(amount)} ml</strong><small>${escapeHtml(formatTime(loggedAt))}${entry.notes ? ` · ${escapeHtml(entry.notes)}` : ""}</small></div>${actions}</div>`;
        })
        .join("");
    return `${rows || `<p class="metric-detail-empty">No water entries yet today.</p>`}<div class="auth-actions metric-detail-actions"><button class="button button-secondary button-small" type="button" data-action="add-water">Add water</button></div>`;
}

function weightMetricDetail(entries, unit) {
    const rows = [...(entries || [])]
        .reverse()
        .map((entry) => {
            const id = entry.id;
            const entryUnit = entry.unit || unit;
            const value =
                entry.value ??
                (entry.weight_g == null
                    ? null
                    : weightFromGrams(entry.weight_g, entryUnit));
            const loggedAt = entry.logged_at ?? entry.loggedAt;
            const actions = id
                ? `<div class="auth-actions metric-detail-entry-actions"><button class="button button-quiet button-small" type="button" data-action="edit-weight" data-id="${escapeHtml(id)}">Edit</button><button class="button button-quiet button-small" type="button" data-action="delete-weight" data-id="${escapeHtml(id)}">Delete</button></div>`
                : "";
            return `<div class="food-row metric-detail-entry"><div class="metric-detail-entry-copy"><strong>${value == null ? "—" : `${number(value, 1)} ${escapeHtml(entryUnit)}`}</strong><small>${escapeHtml(formatTime(loggedAt))}${entry.notes ? ` · ${escapeHtml(entry.notes)}` : ""}</small></div>${actions}</div>`;
        })
        .join("");
    return `${rows || `<p class="metric-detail-empty">No weight entries yet today.</p>`}<div class="auth-actions metric-detail-actions"><button class="button button-secondary button-small" type="button" data-action="add-weight">Add weight</button></div>`;
}

/** The share as a short fraction for card lines ("1/12"); integers stay whole. */
function shareFractionShort(share) {
    if (!(share > 0)) return "0";
    for (let d = 1; d <= 16; d += 1) {
        const n = Math.round(share * d);
        if (n > 0 && Math.abs(n / d - share) < 1e-6) {
            const divisor = gcdInt(n, d);
            return d / divisor === 1
                ? String(n / divisor)
                : `${n / divisor}/${d / divisor}`;
        }
    }
    return String(Number(share.toFixed(3)));
}

/** What the user entered, as it reads on a logged meal ("1 cup", "1/4"). */
function portionEnteredText(portion) {
    if (portion.mode === "amount" && portion.entered_amount != null) {
        return yieldAmountText(portion.entered_amount, portion.entered_unit);
    }
    if (portion.mode === "fraction") {
        if (
            portion.fraction_numerator === 1 &&
            portion.fraction_denominator === 1
        )
            return "the whole recipe";
        if (portion.fraction_numerator != null)
            return `${portion.fraction_numerator}/${portion.fraction_denominator}`;
        return shareFractionShort(portion.share);
    }
    return null;
}

function mealItems(items, meal) {
    if (!items?.length)
        return `<div class="food-items"><div class="food-row"><div><strong>Legacy aggregate entry</strong><small>Item-level details were not recorded for this meal.</small></div></div></div>`;
    const row = (item) =>
        `<div class="food-row"><div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.portionLabel || (item.quantity ? `${number(item.quantity, 2)} serving` : "Portion not recorded"))}</small><div class="demo-source-row">${sourceBadgeToggle(item)}${confidenceBadge(item.confidence)}</div>${itemAssumptionsHtml(item)}</div><strong>${item.calories == null ? "—" : `${number(item.calories)} kcal`}</strong></div>`;
    const portion = meal?.recipePortion;
    if (!portion) {
        return `<div class="food-items">${items.map(row).join("")}</div>`;
    }
    // Unit-logged recipe meal (owner ruling, 2026-11-13): the card's
    // visible rows are the top three ingredients by calorie
    // contribution (share-scaled kcal, descending); the opened meal
    // keeps the full list in recipe order. The "+ N more" count is
    // computed from the real ingredient count.
    const sorted = [...items].sort(
        (a, b) => (b.calories ?? -1) - (a.calories ?? -1),
    );
    const visible = sorted.slice(0, 3);
    const moreCount = items.length - visible.length;
    const entered = portionEnteredText(portion);
    const portionLine =
        portion.mode === "servings" || !entered
            ? ""
            : `<p class="meal-portion-line">${escapeHtml(entered)} · ${escapeHtml(shareFractionShort(portion.share))} of the recipe</p>`;
    const more =
        moreCount > 0
            ? `<div class="food-row meal-more-row"><div><small>+ ${moreCount} more ingredient${moreCount === 1 ? "" : "s"}, each scaled to ${escapeHtml(shareFractionShort(portion.share))}</small></div></div>`
            : "";
    return `${portionLine}<div class="food-items">${visible.map(row).join("")}${more}</div>`;
}

function waterEntryRows(entries) {
    const visible = [...(entries || [])].reverse().slice(0, 100);
    if (!visible.length)
        return `<div class="empty-state"><div><h3>No water entries</h3><p>Add a hydration entry to track intake here.</p></div></div>`;
    return `<div class="food-items">${visible
        .map((entry) => {
            const id = entry.id;
            const amount = entry.amount_ml ?? entry.amountMl;
            const loggedAt = entry.logged_at ?? entry.loggedAt;
            return `<div class="food-row"><div><strong>${number(amount)} ml</strong><small>${escapeHtml(formatTime(loggedAt))}${entry.loggedOn ? ` · ${escapeHtml(formatDate(entry.loggedOn, { year: true }))}` : ""}${entry.notes ? ` · ${escapeHtml(entry.notes)}` : ""}</small></div><div class="auth-actions"><button class="button button-secondary button-small" type="button" data-action="edit-water" data-id="${escapeHtml(id)}">Edit</button><button class="button button-quiet button-small" type="button" data-action="delete-water" data-id="${escapeHtml(id)}">Delete</button></div></div>`;
        })
        .join(
            "",
        )}</div>${entries.length > visible.length ? `<p class="tiny">Showing the most recent ${visible.length} of ${entries.length} entries.</p>` : ""}`;
}

function weightEntryRows(entries, fallbackUnit) {
    const visible = [...(entries || [])].reverse().slice(0, 100);
    if (!visible.length)
        return `<div class="empty-state"><div><h3>No weight entries</h3><p>Add a measurement to build a trend.</p></div></div>`;
    return `<div class="food-items">${visible
        .map((entry) => {
            const id = entry.id;
            const unit = entry.unit || fallbackUnit;
            const value =
                entry.value ??
                (entry.weight_g == null
                    ? null
                    : weightFromGrams(entry.weight_g, unit));
            const loggedAt = entry.logged_at ?? entry.loggedAt;
            return `<div class="food-row"><div><strong>${number(value, 1)} ${escapeHtml(unit)}</strong><small>${escapeHtml(formatTime(loggedAt))}${entry.loggedOn ? ` · ${escapeHtml(formatDate(entry.loggedOn, { year: true }))}` : ""}${entry.notes ? ` · ${escapeHtml(entry.notes)}` : ""}</small></div><div class="auth-actions"><button class="button button-secondary button-small" type="button" data-action="edit-weight" data-id="${escapeHtml(id)}">Edit</button><button class="button button-quiet button-small" type="button" data-action="delete-weight" data-id="${escapeHtml(id)}">Delete</button></div></div>`;
        })
        .join(
            "",
        )}</div>${entries.length > visible.length ? `<p class="tiny">Showing the most recent ${visible.length} of ${entries.length} entries.</p>` : ""}`;
}

function mealCardItemsPreview(meal) {
    const portion = meal?.recipePortion;
    if (portion && portion.mode !== "servings") {
        const entered = portionEnteredText(portion);
        if (entered) {
            return `${entered} · ${shareFractionShort(portion.share)} of recipe`;
        }
    }
    const items = meal?.items || [];
    if (!items.length) return "Legacy aggregate entry";
    const names = items
        .slice(0, 3)
        .map((item) => String(item.name || "").trim())
        .filter(Boolean);
    const extra = items.length - names.length;
    if (!names.length)
        return `${items.length} food${items.length === 1 ? "" : "s"}`;
    return extra > 0 ? `${names.join(", ")} + ${extra} more` : names.join(", ");
}

function mealCard(meal) {
    mealDescriptionsById.set(
        String(meal.id),
        meal.description || "Untitled meal",
    );
    mealTypesById.set(String(meal.id), meal.meal_type || "snack");
    const macros = [
        `P ${number(meal.protein_g, 1)}g`,
        `C ${number(meal.carbs_g, 1)}g`,
        `F ${number(meal.fat_g, 1)}g`,
    ].join(" · ");
    const preview = mealCardItemsPreview(meal);
    return `<article class="meal-card meal-card-compact" data-meal-id="${escapeHtml(meal.id)}"><button class="meal-summary-card" type="button" data-action="view-meal-details" data-id="${escapeHtml(meal.id)}"><div class="meal-summary-top"><span class="meal-summary-name">${escapeHtml(mealDisplayName(meal))}</span><span class="meal-summary-kcal">${meal.calories == null ? "—" : `${number(meal.calories)} kcal`}<span class="meal-summary-chev" aria-hidden="true">›</span></span></div><div class="meal-summary-meta"><span>${escapeHtml(formatTime(meal.logged_at))}</span><span>${macros}</span>${meal.notes ? `<span>${escapeHtml(meal.notes)}</span>` : ""}</div><div class="meal-summary-items">${escapeHtml(preview)}</div></button></article>`;
}

function groupedMeals(meals, collapseEmptyGroups = false) {
    const order = ["breakfast", "lunch", "dinner", "snack"];
    const groups = Object.groupBy(
        meals || [],
        (meal) => meal.meal_type || "snack",
    );
    return `<div class="meal-groups">${order
        .map((type) => {
            const entries = groups[type] || [];
            const total = entries.reduce(
                (sum, meal) => sum + (meal.calories || 0),
                0,
            );
            // Tightening pass (2026-11-21): on Today, an empty slot
            // collapses to its header row only — the header already
            // reads "No entries", so the empty card under it was pure
            // vertical cost. History keeps the empty card.
            return `<section class="meal-group"><header class="meal-group-header"><div><span class="meal-dot ${type}"></span><strong>${type[0].toUpperCase() + type.slice(1)}</strong></div><span>${entries.length ? `${number(total)} kcal` : "No entries"}</span></header>${entries.length ? entries.map(mealCard).join("") : collapseEmptyGroups ? "" : `<div class="meal-card"><p>No ${type} logged.</p></div>`}</section>`;
        })
        .join("")}</div>`;
}

function pendingDraftCard(draft) {
    const status =
        draft.openQuestionCount > 0
            ? `${draft.openQuestionCount} question${draft.openQuestionCount === 1 ? "" : "s"}`
            : draft.status === "awaiting_confirmation"
              ? "Ready to confirm"
              : "Needs review";
    return `<div class="pending-draft-row"><div class="pending-draft-row-copy"><strong>${escapeHtml(draft.description || `${draft.sourceMode} meal`)}</strong><small>${escapeHtml(status)} · ${draft.itemCount} item${draft.itemCount === 1 ? "" : "s"}</small></div><button class="button button-secondary button-small" type="button" data-action="open-meal-draft" data-id="${escapeHtml(draft.id)}">Review</button></div>`;
}

function pendingDraftsStrip(drafts) {
    if (!drafts?.length) return "";
    return `<section class="pending-drafts-strip" aria-label="Pending meal drafts"><div class="pending-drafts-head"><span>Pending drafts</span><span>${drafts.length}</span></div>${drafts.map(pendingDraftCard).join("")}</section>`;
}

async function renderToday() {
    // Range mode re-bases the whole screen (renderRangeToday); the
    // single-day path below is untouched when no range is committed.
    if (state.todayRange) return renderRangeToday();
    setLoading("Loading today’s meals and progress…");
    const data = await api(
        `/api/app/today?date=${encodeURIComponent(state.date)}`,
    );
    // Forward view: a future date is a projection, not a day — the
    // server attaches plannedProjection for it.
    const isFutureDay = Boolean(data.plannedProjection);
    state.waterEntries = data.water?.entries || [];
    state.weightEntries = data.weight || [];
    const goals = data.goals || {};
    const latestWeight = data.weight?.at(-1);
    const weightUnit = displayWeightUnit(
        state.bootstrap?.profile?.preferred_weight_unit,
    );
    const latestWeightValue = latestWeight
        ? weightFromGrams(latestWeight.weight_g, weightUnit)
        : null;
    const macrosSection = isFutureDay
        ? data.plannedMeals?.length
            ? plannedMacrosPanel(data.plannedProjection, goals)
            : `<div class="panel-title"><h3>Planned</h3></div><div class="empty-state"><div><h3>Nothing planned for this day</h3>${state.bootstrap?.features?.plan === false ? "" : `<div class="auth-actions spacer-top"><button class="button button-secondary button-small" type="button" data-action="open-plan-view">Plan this day</button></div>`}</div></div>`
        : todayMacrosPanel(data, goals);
    const mealsPanel = isFutureDay
        ? `<div class="panel-title"><h3>Planned meals</h3><span>${data.plannedMeals.length} planned</span></div>${plannedDayMeals(data.plannedMeals)}`
        : `<div class="panel-title"><h3>Meals</h3><span>${data.meals.length} logged</span></div>${groupedMeals(data.meals, true)}`;
    // 2026-11-29 UX declutter: Water & Weight live ONCE in Daily
    // details (each card expands to show entries with inline Edit /
    // Delete), removing the duplicate Hydration/Weight entry panels at
    // the foot of Today. Pending drafts surface directly above Meals
    // whenever any exist so unfinished photo/text drafts aren't buried.
    const dailyDetailsPanel = `<section class="panel panel-span-12"><div class="panel-title"><h3>Daily details</h3></div><div class="summary-grid">${metricCard("Water", data.water.totalMl, " ml", goals.daily_water_ml, false, { key: "today-water", targetLink: true, headAction: { action: "add-water", label: "Add water" }, body: waterMetricDetail(data.water.entries) })}${metricCard("Weight", latestWeightValue, ` ${weightUnit}`, null, false, { key: "today-weight", headAction: { action: "add-weight", label: "Add weight" }, body: weightMetricDetail(data.weight, weightUnit) })}</div></section>`;
    const plannedTodayBlock =
        !isFutureDay && data.plannedMeals?.length
            ? `<div class="panel-title spacer-top"><h3>Planned today</h3><span>${data.plannedMeals.length}</span></div>${data.plannedMeals
                  .map((meal) => {
                      const prompt =
                          !meal.logged &&
                          (data.plannedPrompts || []).some(
                              (candidate) =>
                                  candidate.planned_meal_id ===
                                  meal.planned_meal_id,
                          ) &&
                          !plannedPromptSkipped(meal.planned_meal_id);
                      const viewButton = `<button class="button button-quiet button-small" type="button" data-action="view-recipe" data-id="${escapeHtml(meal.recipe_id)}">View recipe</button>`;
                      let actions = viewButton;
                      if (meal.logged) {
                          actions = `<span class="macro-chip">Logged</span>${viewButton}`;
                      } else if (prompt) {
                          actions = `${plannedLogButton(meal, "Log it")}<button class="button button-secondary button-small" type="button" data-action="meal-swap" data-id="${escapeHtml(meal.planned_meal_id)}" data-version="${escapeHtml(String(meal.version))}">Swap</button><button class="button button-quiet button-small" type="button" data-action="planned-prompt-skip" data-id="${escapeHtml(meal.planned_meal_id)}">Skip</button>`;
                      } else if (data.isToday) {
                          actions = `${plannedLogButton(meal, "Log as planned")}${viewButton}`;
                      }
                      return `<div class="food-row"><div><strong>${escapeHtml(meal.recipe_name)}</strong><small>${escapeHtml(meal.meal_slot || "Meal")} · ${number(meal.servings, 1)} servings</small></div><span>${meal.nutrition_per_serving?.calories ? `${number(meal.nutrition_per_serving.calories * meal.servings)} kcal` : ""}</span><span class="planned-actions">${actions}</span></div>`;
                  })
                  .join("")}`
            : "";
    const draftsStrip = !isFutureDay ? pendingDraftsStrip(data.drafts) : "";
    const mealsSection = `<section class="panel panel-span-12">${draftsStrip}${mealsPanel}${plannedTodayBlock}</section>`;
    content.innerHTML = `<div class="operate-view today-view"><div class="page-heading"><div class="today-heading-row"><h2>${escapeHtml(formatDate(state.date, { weekday: true }))}</h2>${isFutureDay ? `<span class="day-kind-chip">Planned</span>` : ""}<div class="today-heading-icons"><button class="button button-secondary button-small trends-icon-btn" type="button" data-action="open-calendar" aria-label="Open calendar" title="Calendar"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/></svg></button>${brainChatLink("today", "Talk to the AI about today")}</div></div><div class="auth-actions"></div></div><section class="panel">${macrosSection}</section>${isFutureDay ? "" : todayAdSlotMarkup()}<div class="dashboard-grid">${isFutureDay ? `${mealsSection}${dailyDetailsPanel}` : `${dailyDetailsPanel}${mealsSection}`}</div></div>`;
}

// =====================================================================
// Range mode: the Today screen re-based on a calendar range, per the
// owner-approved rendering (Nov 11, "Looks great!!!"). Frame by
// frame:
// - Heading: the short range label ("Nov 2 – Nov 6"); under it the
//   range bar carries the full label · N days and ✕ Clear.
// - Macro tiles: the range TOTAL against the period target (daily ×
//   calendar days), then the average with its signed delta against
//   the daily target — "avg 2,023 · −77/day" — or the plain average
//   where no goal exists; then "On target · X of N days", shown only
//   when every day in the range is logged (a mixed range's tiles
//   instead carry their Logged · Planned split). Averages divide by
//   logged days (the server aggregate's convention); when logged
//   days < calendar days the average line discloses that basis in
//   the tile ("· per logged day", QC-gate F2). Tiles open a
//   per-day breakdown sheet, like the single-day tiles.
// - Micronutrients: the same treatment — totals with per-day
//   averages, a ±/day where a target is set, plain where none is.
// - Daily details stack FULL WIDTH: Water is the range total against
//   the period target with a per-day breakdown and a Total row;
//   Weight is the latest entry in the range, never summed.
// - Meals: ranges up to a week collapse to one row per day (a day
//   expands to its meal groups in place); longer ranges nest
//   month → week → day from the payload's hierarchy, whose sums
//   reconcile at every level. Logged and planned stay visually
//   separate everywhere: a split row over the tiles, per-tile split
//   lines, Planned tags on future days, planned meals in their own
//   labeled block inside an expanded day.
// - NOT rendered in range mode (deliberate, from #269): Next up and
//   the ad slot (single-day guidance surfaces), Add water / Add
//   weight (day-scoped entry actions — clear the range to log), and
//   Pending drafts (account state, not range data).
// =====================================================================

function formatShortDate(date) {
    return new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
}

/** The range heading, as the rendering draws it: "Nov 2 – Nov 6". */
function formatRangeHeading(start, end) {
    const part = (date, withYear) =>
        new Intl.DateTimeFormat("en-US", {
            month: "short",
            day: "numeric",
            year: withYear ? "numeric" : undefined,
            timeZone: "UTC",
        }).format(new Date(`${date}T12:00:00Z`));
    const crossYear = start.slice(0, 4) !== end.slice(0, 4);
    return `${part(start, crossYear)} – ${part(end, crossYear)}`;
}

/**
 * The on-target line appears only when every day in the range is
 * logged (approved rendering, frame 4's caption): a range with an
 * untracked or planned day makes no on-target claim.
 */
function rangeFullyLogged(aggregate) {
    return (
        aggregate.daysWithMeals === aggregate.days &&
        aggregate.plannedDays === 0
    );
}

function rangeMacroTilesMarkup(aggregate, goals, plannedOnly) {
    const mixed = !plannedOnly && Boolean(aggregate.plannedTotals);
    const tile = (key, label, macro, unit, digits) => {
        const targetLine =
            macro.periodTarget != null
                ? `of ${number(macro.periodTarget, 0)}${unit} target`
                : "No target set";
        let metaLines;
        if (mixed) {
            const plannedValue =
                aggregate.plannedTotals[
                    {
                        calories: "calories",
                        protein: "proteinG",
                        carbs: "carbsG",
                        fat: "fatG",
                    }[key]
                ] || 0;
            metaLines = [
                `Logged ${number(macro.total, digits)} · Planned ${number(plannedValue, digits)}`,
            ];
        } else if (plannedOnly) {
            metaLines = [
                rangeAverageLine(
                    macro.dailyAverage,
                    null,
                    unit,
                    digits,
                    rangeAverageBasis(aggregate, true),
                ),
            ];
        } else {
            metaLines = [
                rangeAverageLine(
                    macro.dailyAverage,
                    macro.averageDelta,
                    unit,
                    digits,
                    rangeAverageBasis(aggregate),
                ),
            ];
            if (macro.daysOnTarget != null && rangeFullyLogged(aggregate)) {
                metaLines.push(
                    `On target · ${number(macro.daysOnTarget)} of ${number(aggregate.days)} days`,
                );
            }
        }
        const displayTotal = mixed
            ? macro.total +
              (aggregate.plannedTotals[
                  {
                      calories: "calories",
                      protein: "proteinG",
                      carbs: "carbsG",
                      fat: "fatG",
                  }[key]
              ] || 0)
            : macro.total;
        const displayProgress = percent(displayTotal, macro.periodTarget);
        return `<button type="button" class="macro-tile" data-action="open-range-breakdown" data-macro="${key}"><span class="macro-tile-label">${label}${plannedOnly ? `<span class="planned-tag">Planned</span>` : ""}<span class="macro-tile-chev" aria-hidden="true">›</span></span><span class="macro-tile-value">${number(displayTotal, 0)}<small>${unit}</small></span><span class="macro-tile-target">${targetLine}</span>${metaLines.map((line) => `<span class="macro-tile-meta">${escapeHtml(line)}</span>`).join("")}${displayProgress == null ? "" : `<span class="macro-tile-bar" aria-hidden="true"><i style="width:${displayProgress}%"></i></span>`}</button>`;
    };
    const macros = plannedOnly
        ? {
              calories: {
                  total: aggregate.plannedTotals.calories,
                  dailyAverage:
                      aggregate.plannedDays > 0
                          ? aggregate.plannedTotals.calories /
                            aggregate.plannedDays
                          : 0,
                  periodTarget:
                      goals.daily_calories != null
                          ? goals.daily_calories * aggregate.days
                          : null,
                  dailyTarget: goals.daily_calories ?? null,
                  daysOnTarget: null,
                  daysJudged: aggregate.plannedDays,
              },
              protein: {
                  total: aggregate.plannedTotals.proteinG,
                  dailyAverage:
                      aggregate.plannedDays > 0
                          ? aggregate.plannedTotals.proteinG /
                            aggregate.plannedDays
                          : 0,
                  periodTarget:
                      goals.daily_protein_g != null
                          ? goals.daily_protein_g * aggregate.days
                          : null,
                  dailyTarget: goals.daily_protein_g ?? null,
                  daysOnTarget: null,
                  daysJudged: aggregate.plannedDays,
              },
              carbs: {
                  total: aggregate.plannedTotals.carbsG,
                  dailyAverage:
                      aggregate.plannedDays > 0
                          ? aggregate.plannedTotals.carbsG /
                            aggregate.plannedDays
                          : 0,
                  periodTarget:
                      goals.daily_carbs_g != null
                          ? goals.daily_carbs_g * aggregate.days
                          : null,
                  dailyTarget: goals.daily_carbs_g ?? null,
                  daysOnTarget: null,
                  daysJudged: aggregate.plannedDays,
              },
              fat: {
                  total: aggregate.plannedTotals.fatG,
                  dailyAverage:
                      aggregate.plannedDays > 0
                          ? aggregate.plannedTotals.fatG / aggregate.plannedDays
                          : 0,
                  periodTarget:
                      goals.daily_fat_g != null
                          ? goals.daily_fat_g * aggregate.days
                          : null,
                  dailyTarget: goals.daily_fat_g ?? null,
                  daysOnTarget: null,
                  daysJudged: aggregate.plannedDays,
              },
          }
        : aggregate.macros;
    return `<div class="macro-grid">${tile("calories", "Calories", macros.calories, " kcal", 0)}${tile("protein", "Protein", macros.protein, " g", 1)}${tile("carbs", "Carbohydrates", macros.carbs, " g", 1)}${tile("fat", "Fat", macros.fat, " g", 1)}</div>`;
}

const RANGE_MICROS = [
    ["Fiber", "fiber", " g", 1],
    ["Sugar", "sugar", " g", 1],
    ["Sodium", "sodium", " mg", 0],
    ["Sat. fat", "saturatedFat", " g", 1],
    ["Potassium", "potassium", " mg", 0],
    ["Cholesterol", "cholesterol", " mg", 0],
    ["Alcohol", "alcohol", " g", 1],
];

// Planned projections carry fiber/sugar/sodium only; the other
// micros have no planned component to split out.
const RANGE_MICRO_PLANNED_FIELDS = {
    fiber: "fiberG",
    sugar: "sugarG",
    sodium: "sodiumMg",
};

function rangeMicrosMarkup(aggregate, plannedOnly = false) {
    const mixed = !plannedOnly && Boolean(aggregate.plannedTotals);
    const entries = RANGE_MICROS.filter(([, key]) => {
        if (key !== "alcohol") return true;
        const micro = aggregate.micros[key];
        return micro && (micro.total > 0 || micro.dailyTarget != null);
    });
    const rows = entries.map(([label, key, unit, digits]) => {
        const micro = aggregate.micros[key];
        const plannedField = RANGE_MICRO_PLANNED_FIELDS[key];
        const plannedValue =
            (mixed || plannedOnly) && plannedField
                ? aggregate.plannedTotals?.[plannedField] || 0
                : 0;
        if (plannedOnly && !plannedField) {
            // Projections carry no value for this micro; a zero would
            // read as a fact, so the row says nothing was counted.
            return `<div class="macro-micro-row"><span>${label}</span><span class="micro-val">—</span></div>`;
        }
        const total = plannedOnly ? plannedValue : micro.total + plannedValue;
        const averageLine = plannedOnly
            ? rangeAverageLine(
                  aggregate.plannedDays > 0
                      ? plannedValue / aggregate.plannedDays
                      : 0,
                  null,
                  unit,
                  digits,
                  rangeAverageBasis(aggregate, true),
              )
            : mixed && plannedField
              ? `Logged ${number(micro.total, digits)} · Planned ${number(plannedValue, digits)}`
              : rangeAverageLine(
                    micro.dailyAverage,
                    micro.averageDelta,
                    unit,
                    digits,
                    rangeAverageBasis(aggregate),
                );
        return `<div class="macro-micro-row"><span>${label}</span><span class="micro-val">${number(total, digits)}${unit}<span class="micro-avg">${escapeHtml(averageLine)}</span></span></div>`;
    });
    const half = Math.ceil(rows.length / 2);
    const columns = `<div><div class="macro-micro-col">${rows.slice(0, half).join("")}</div></div><div><div class="macro-micro-col">${rows.slice(half).join("")}</div></div>`;
    return `<button type="button" class="macro-expand" data-action="toggle-micros" aria-expanded="false" aria-controls="today-micros"><span>Micronutrients</span><span class="macro-expand-chev" aria-hidden="true">▾</span></button><div class="macro-micros" id="today-micros" hidden><div class="macro-micros-cols">${columns}</div></div>`;
}

/** A day's kcal/meal-count line: logged values when the day has
 * logged meals, its planned projection when it has only planned
 * ones — the two never blend into one unlabeled number. */
function rangeDayMeta(day) {
    if (day.meals.length) {
        return `${number(day.totals.calories)} kcal · ${number(day.meals.length)} meal${day.meals.length === 1 ? "" : "s"}`;
    }
    if (day.plannedProjection) {
        const count = day.plannedMeals.length;
        return `${number(day.plannedProjection.totals.calories)} kcal · ${number(count)} meal${count === 1 ? "" : "s"}`;
    }
    return day.relation === "future" ? "Nothing planned" : "No meals logged";
}

function rangeDayTag(day) {
    if (day.relation === "today")
        return `<span class="day-tag today">Today</span>`;
    if (day.relation === "future")
        return `<span class="day-tag planned">Planned</span>`;
    return "";
}

/** An expanded day's content: its logged meal groups, then its
 * planned meals as their own labeled block (rendering frame 3/4). */
function rangeDayDetailMarkup(day) {
    const plannedBlock = day.plannedMeals.length
        ? `<div class="panel-title spacer-top"><h3>Planned</h3><span>${number(day.plannedMeals.length)} planned</span></div>${plannedDayMeals(day.plannedMeals)}`
        : "";
    const mealsBlock = day.meals.length
        ? groupedMeals(day.meals, true)
        : day.plannedMeals.length
          ? ""
          : `<p class="tiny">${day.relation === "future" ? "Nothing planned." : "No meals logged."}</p>`;
    return `${mealsBlock}${plannedBlock}`;
}

function rangeDayRowMarkup(day, levelClass = "") {
    const detailId = `range-day-detail-${day.date}`;
    return `<button type="button" class="range-day ${levelClass}" data-action="toggle-range-day" data-date="${day.date}" aria-expanded="false" aria-controls="${detailId}"><span class="range-day-name">${escapeHtml(formatShortDate(day.date))}${rangeDayTag(day)}</span><span class="range-day-meta">${escapeHtml(rangeDayMeta(day))}<span class="range-day-chev" aria-hidden="true">›</span></span></button><div class="range-day-detail ${levelClass === "lvl-day" ? "hier-meals" : ""}" id="${detailId}" hidden>${rangeDayDetailMarkup(day)}</div>`;
}

/** Week row label: a single day names itself ("Nov 1"); a span
 * inside one month shares it ("Nov 2 – 8"). */
function rangeWeekLabel(week) {
    const first = week.days[0].date;
    const last = week.days.at(-1).date;
    const monthDay = (date) =>
        new Intl.DateTimeFormat("en-US", {
            month: "short",
            day: "numeric",
            timeZone: "UTC",
        }).format(new Date(`${date}T12:00:00Z`));
    if (first === last) return monthDay(first);
    if (first.slice(0, 7) === last.slice(0, 7)) {
        return `${monthDay(first)} – ${Number(last.slice(8, 10))}`;
    }
    return `${monthDay(first)} – ${monthDay(last)}`;
}

/**
 * Long ranges (> 7 days) nest month → week → day from the payload
 * hierarchy (approved rendering, frame 6). Weeks split at month
 * boundaries, so month = Σ weeks = Σ days exactly; every level
 * carries its own totals on its row and everything off the open
 * path stays collapsed.
 */
function rangeHierarchyMarkup(data) {
    const dayByDate = new Map(data.days.map((day) => [day.date, day]));
    return (data.hierarchy || [])
        .map((month) => {
            const monthName = new Intl.DateTimeFormat("en-US", {
                month: "long",
                timeZone: "UTC",
            }).format(new Date(`${month.month}-15T12:00:00Z`));
            const monthDetailId = `range-month-detail-${month.month}`;
            const weeks = month.weeks
                .map((week) => {
                    const weekDetailId = `range-week-detail-${month.month}-${week.weekStart}`;
                    const days = week.days
                        .map((entry) => {
                            const day = dayByDate.get(entry.date);
                            return day ? rangeDayRowMarkup(day, "lvl-day") : "";
                        })
                        .join("");
                    return `<button type="button" class="range-day lvl-week" data-action="toggle-range-week" aria-expanded="false" aria-controls="${weekDetailId}"><span class="range-day-name">${escapeHtml(rangeWeekLabel(week))}</span><span class="range-day-meta">${number(week.calories)} kcal · ${number(week.mealCount)} meal${week.mealCount === 1 ? "" : "s"}<span class="range-day-chev" aria-hidden="true">›</span></span></button><div id="${weekDetailId}" hidden>${days}</div>`;
                })
                .join("");
            return `<button type="button" class="range-day lvl-month" data-action="toggle-range-month" aria-expanded="false" aria-controls="${monthDetailId}"><span class="range-day-name">${escapeHtml(monthName)}</span><span class="range-day-meta">${number(month.calories)} kcal · ${number(month.mealCount)} meal${month.mealCount === 1 ? "" : "s"}<span class="range-day-chev" aria-hidden="true">›</span></span></button><div id="${monthDetailId}" hidden>${weeks}</div>`;
        })
        .join("");
}

function openRangeMacroBreakdown(key) {
    const config = MACRO_BREAKDOWN[key];
    const data = state.rangeDayData;
    if (!config || !data) return;
    const format = (value) =>
        `${number(value || 0, config.digits)}${config.unit}`;
    const aggregateMacro =
        data.aggregate.daysWithMeals > 0 ? data.aggregate.macros[key] : null;
    const rangeTotal = aggregateMacro
        ? aggregateMacro.total
        : data.aggregate.plannedTotals?.[
              {
                  calories: "calories",
                  protein: "proteinG",
                  carbs: "carbsG",
                  fat: "fatG",
              }[key]
          ] || 0;
    const rows = data.days
        .map((day) => {
            const actual = day.totals[config.totalsField] || 0;
            const plannedValue =
                day.plannedProjection?.totals[config.totalsField];
            const plannedNote =
                plannedValue != null
                    ? `<span class="macro-sheet-item-portion">Planned ${format(plannedValue)} — not counted in the range total</span>`
                    : "";
            return `<div class="macro-sheet-item"><span class="macro-sheet-item-name">${escapeHtml(formatDate(day.date, { weekday: true }))}${plannedNote}</span><span class="macro-sheet-item-value">${day.meals.length ? format(actual) : "—"}</span></div>`;
        })
        .join("");
    openDialog(
        `${config.label} — ${formatRangeLabel(data.start, data.end)}`,
        `<p class="macro-sheet-total"><b>${format(rangeTotal)}</b> across ${number(data.aggregate.days)} days</p><div class="macro-sheet-group">${rows}</div>`,
        `<div class="macro-sheet-foot"><span>Range total</span><b>${format(rangeTotal)}</b></div>`,
    );
}

async function renderRangeToday() {
    const { start, end } = state.todayRange;
    setLoading("Loading the selected range…");
    const data = await api(
        `/api/app/today/range?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
    );
    state.rangeDayData = data;
    const goals = data.goals || {};
    const aggregate = data.aggregate;
    const weightUnit = displayWeightUnit(
        state.bootstrap?.profile?.preferred_weight_unit,
    );
    const allWaterEntries = data.days.flatMap((day) => day.water.entries);
    const allWeightEntries = data.days.flatMap((day) => day.weight);
    state.waterEntries = allWaterEntries;
    state.weightEntries = allWeightEntries;
    const totalWaterMl = data.days.reduce(
        (sum, day) => sum + day.water.totalMl,
        0,
    );
    const latestWeight = allWeightEntries.at(-1);
    const latestWeightValue = latestWeight
        ? weightFromGrams(latestWeight.weight_g, weightUnit)
        : null;

    const plannedOnly =
        aggregate.daysWithMeals === 0 && aggregate.plannedTotals;
    const mixed = !plannedOnly && Boolean(aggregate.plannedTotals);
    const macrosSection =
        aggregate.daysWithMeals === 0 && !aggregate.plannedTotals
            ? `<div class="panel-title"><h3>Range totals</h3></div><div class="empty-state"><div><h3>No meals logged or planned in this range</h3></div></div>`
            : `${mixed ? `<div class="range-split"><span>Logged <b>${number(aggregate.macros.calories.total)} kcal</b></span><span class="split-planned">Planned <b>${number(aggregate.plannedTotals.calories)} kcal</b></span></div>` : ""}${rangeMacroTilesMarkup(aggregate, goals, Boolean(plannedOnly))}${rangeMicrosMarkup(aggregate, Boolean(plannedOnly))}`;

    const totalLogged = data.days.reduce(
        (sum, day) => sum + day.meals.length,
        0,
    );
    const totalPlanned = data.days.reduce(
        (sum, day) => sum + day.plannedMeals.length,
        0,
    );
    const mealsCountLabel = mixed
        ? `${number(totalLogged)} logged · ${number(totalPlanned)} planned`
        : plannedOnly
          ? `${number(totalPlanned)} planned`
          : `${number(totalLogged)} logged`;
    const mealsBody =
        aggregate.days > 7
            ? rangeHierarchyMarkup(data)
            : data.days.map((day) => rangeDayRowMarkup(day)).join("");

    // Daily details, full width (rendering frame 3): Water's detail
    // is its per-day breakdown closing on the range Total; Weight is
    // the latest entry in the range, dated — never a sum or a delta.
    const waterDetailBody = `${data.days.map((day) => metricDetailRow(formatShortDate(day.date), `${number(day.water.totalMl)} ml`)).join("")}<div class="metric-detail-row metric-detail-total"><span>Total</span><strong>${number(totalWaterMl)} ml</strong></div>`;
    const waterCard = metricCard(
        "Water",
        totalWaterMl,
        " ml",
        aggregate.water.periodTargetMl,
        false,
        { key: "range-water", body: waterDetailBody },
    );
    const weightCard = latestWeight
        ? `<article class="summary-card"><span>Weight</span><strong>${number(latestWeightValue, 1)}<small> ${escapeHtml(weightUnit)}</small></strong><small>Latest in range · ${escapeHtml(formatShortDate(latestWeight.loggedOn))}</small></article>`
        : `<article class="summary-card"><span>Weight</span><strong>—</strong><small>No entries in range</small></article>`;

    content.innerHTML = `<div class="operate-view today-view"><div class="page-heading"><div class="today-heading-row"><h2>${escapeHtml(formatRangeHeading(start, end))}</h2><div class="today-heading-icons"><button class="button button-secondary button-small trends-icon-btn" type="button" data-action="open-calendar" aria-label="Open calendar" title="Calendar"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/></svg></button><button class="button button-secondary button-small trends-icon-btn" type="button" data-action="open-trends" aria-label="Open Trends" title="Trends"><svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><rect x="4" y="12" width="3.4" height="7" rx="1"/><rect x="10.3" y="7" width="3.4" height="12" rx="1"/><rect x="16.6" y="9.5" width="3.4" height="9.5" rx="1"/></svg></button></div></div></div><div class="range-bar"><span class="range-dates">${escapeHtml(formatRangeLabel(start, end))} · ${number(aggregate.days)} day${aggregate.days === 1 ? "" : "s"}</span><button class="button button-secondary" type="button" data-action="calendar-clear-range">✕ Clear</button></div><section class="panel">${macrosSection}</section><section class="panel"><div class="panel-title"><h3>Daily details</h3></div><div class="summary-grid summary-grid-range">${waterCard}${weightCard}</div></section><section class="panel"><div class="panel-title"><h3>Meals</h3><span>${mealsCountLabel}</span></div>${mealsBody}</section></div>`;
}

// =====================================================================
// Today navigation — calendar + macro breakdown (brief items 1–6).
// The calendar icon in Today's header is the only day navigation on
// Today: it opens a house-themed month calendar whose dots come from
// ONE month-summary request per displayed month. The macros are the
// winning 2×2 tile grid; a tile opens the breakdown sheet (by meal,
// then by ingredient) instead of expanding inline, so the page never
// reflows. Design reference: today-macros-2x2-popup.html.
// =====================================================================

function calendarMonthOf(date) {
    return String(date).slice(0, 7);
}

function shiftMonth(month, delta) {
    const [year, mon] = month.split("-").map(Number);
    const value = new Date(Date.UTC(year, mon - 1 + delta, 1));
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}`;
}

function calendarGridDates(month) {
    // Sunday-start, six rows; adjacent-month days ride along muted.
    const first = `${month}-01`;
    const startDow = new Date(`${first}T12:00:00Z`).getUTCDay();
    const start = shiftDate(first, -startDow);
    return Array.from({ length: 42 }, (_, index) => shiftDate(start, index));
}

const calendarView = { month: null, token: 0, picking: false };

async function openCalendar(month) {
    // A fresh open (dialog closed) starts from the committed state:
    // single-day mode, with the active range (if any) painted as the
    // selection. Range picking is an explicit mode inside the sheet
    // (the header Range toggle) so a plain tap keeps its meaning
    // — land on that day. Month stepping mid-pick keeps the anchor.
    if (!dialog.open) {
        calendarView.picking = false;
        state.rangeSelection = {
            anchor: null,
            range: state.todayRange ? { ...state.todayRange } : null,
        };
    }
    calendarView.month = month || calendarMonthOf(state.date);
    const token = ++calendarView.token;
    paintCalendar();
    if (state.calendarMonths.has(calendarView.month)) return;
    try {
        const summary = await api(
            `/api/app/calendar/month?month=${encodeURIComponent(calendarView.month)}`,
            { keepPrevious: true },
        );
        state.calendarMonths.set(
            calendarView.month,
            new Map((summary.days || []).map((day) => [day.date, day])),
        );
    } catch {
        // The calendar still navigates without dots; absence of a dot
        // must never block picking a day.
        state.calendarMonths.set(calendarView.month, new Map());
    }
    if (
        calendarView.token === token &&
        dialog.open &&
        dialog.querySelector(".cal-grid")
    ) {
        paintCalendar();
    }
}

function paintCalendar() {
    const month = calendarView.month;
    const title = new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    }).format(new Date(`${month}-15T12:00:00Z`));
    const summary = state.calendarMonths.get(month);
    const todayDate = dateInTimezone(
        state.bootstrap?.profile?.timezone || "UTC",
    );
    const cells = calendarGridDates(month)
        .map((date) => {
            const classes = ["cal-day"];
            if (calendarMonthOf(date) !== month) classes.push("is-outside");
            if (date === todayDate) classes.push("is-today");
            if (
                date === state.date &&
                !state.rangeSelection.anchor &&
                !state.rangeSelection.range
            )
                classes.push("is-selected");
            const cellState = rangeCellState(state.rangeSelection, date);
            // Approved rendering, frame 2: endpoints keep the shipped
            // selected fill (as is-range-start / is-range-end, so the
            // band's outer corners round), the days between sit in
            // one soft-green span.
            if (cellState === "anchor") classes.push("is-selected");
            if (cellState === "start") classes.push("is-range-start");
            if (cellState === "end") classes.push("is-range-end");
            if (cellState === "in") classes.push("is-in-range");
            const dotted = summary?.has(date);
            return `<button type="button" class="${classes.join(" ")}" data-action="calendar-day" data-date="${date}" aria-label="${escapeHtml(formatDate(date, { weekday: true, year: true }))}"${date === todayDate ? ' aria-current="date"' : ""}><span class="cal-day-num">${Number(date.slice(8, 10))}</span><span class="${dotted ? "cal-dot" : "cal-dot-space"}" aria-hidden="true"></span></button>`;
        })
        .join("");
    const selection = state.rangeSelection;
    // The note row under the grid (rendering frames 1–2): in single
    // mode it states the tap contract; while picking it states the
    // anchor; with a range committed it names the span and its day
    // count — and nothing else: clearing a committed range lives
    // only in the Today range bar's ✕ Clear (the approved frame
    // carries no second clear action here; QC-gate F1). The Range
    // toggle itself lives in the sheet header.
    const rangeStatus = calendarView.picking
        ? selection.anchor
            ? `<div class="cal-range-row cal-range-note"><span><b>Start ${escapeHtml(formatShortDate(selection.anchor))}</b> — tap an end day, or the same day for a single day</span><button type="button" class="button button-quiet button-small" data-action="calendar-range-cancel">Cancel</button></div>`
            : `<div class="cal-range-row cal-range-note"><span>Tap a start day, then an end day</span><button type="button" class="button button-quiet button-small" data-action="calendar-range-cancel">Cancel</button></div>`
        : selection.range
          ? `<div class="cal-range-row cal-range-note"><span><b>${escapeHtml(formatRangeLabel(selection.range.start, selection.range.end))}</b> · ${number(eachDateInRange(selection.range.start, selection.range.end).length)} days</span></div>`
          : `<div class="cal-range-row cal-range-note"><span><b>${escapeHtml(formatShortDate(state.date))}</b> — tap a day to jump Today to it</span></div>`;
    // The toggle reads ON whenever range mode is active in this
    // sheet — while picking AND when a committed range is painted
    // (reopening the calendar on a range-mode Today must not show
    // the toggle as off; QC-gate F1). aria-pressed="true" is the
    // styling hook: direction C's filled primary (app-overrides.css).
    const rangeTogglePressed = calendarView.picking || Boolean(selection.range);
    openDialog(
        "Calendar",
        `<div class="cal-nav"><button type="button" class="cal-chevron" data-action="calendar-prev-month" aria-label="Previous month">‹</button><span class="cal-nav-label">${escapeHtml(title)}</span><button type="button" class="cal-chevron" data-action="calendar-next-month" aria-label="Next month">›</button></div><div class="cal-week" aria-hidden="true">${["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => `<span>${day}</span>`).join("")}</div><div class="cal-grid">${cells}</div>${rangeStatus}<button type="button" class="cal-history-row" data-action="calendar-history"><span>Search history</span><span aria-hidden="true">›</span></button>`,
        "",
        `<button class="button button-secondary range-toggle" type="button" data-action="calendar-range-mode" aria-pressed="${rangeTogglePressed ? "true" : "false"}">Range</button>`,
    );
}

function formatRangeLabel(start, end) {
    const format = (date) =>
        new Intl.DateTimeFormat("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            timeZone: "UTC",
        }).format(new Date(`${date}T12:00:00Z`));
    return `${format(start)} – ${format(end)}`;
}

const MACRO_BREAKDOWN = {
    calories: {
        label: "Calories",
        mealField: "calories",
        itemField: "calories",
        totalsField: "calories",
        unit: " kcal",
        digits: 0,
        goal: (goals) => goals.daily_calories,
    },
    protein: {
        label: "Protein",
        mealField: "protein_g",
        itemField: "proteinG",
        totalsField: "proteinG",
        unit: " g",
        digits: 1,
        goal: (goals) => goals.daily_protein_g,
    },
    carbs: {
        label: "Carbohydrates",
        mealField: "carbs_g",
        itemField: "carbsG",
        totalsField: "carbsG",
        unit: " g",
        digits: 1,
        goal: (goals) => goals.daily_carbs_g,
    },
    fat: {
        label: "Fat",
        mealField: "fat_g",
        itemField: "fatG",
        totalsField: "fatG",
        unit: " g",
        digits: 1,
        goal: (goals) => goals.daily_fat_g,
    },
};

const MICRO_BREAKDOWN = [
    ["Fiber", "fiberG", " g", 1],
    ["Sugar", "sugarG", " g", 1],
    ["Sodium", "sodiumMg", " mg", 0],
    ["Sat. fat", "saturatedFatG", " g", 1],
    ["Potassium", "potassiumMg", " mg", 0],
    ["Cholesterol", "cholesterolMg", " mg", 0],
];

function macroTilesMarkup(totals, goals, action) {
    const tile = (key, label, value, target) => {
        const progress = percent(value, target);
        return `<button type="button" class="macro-tile" data-action="${action}" data-macro="${key}"><span class="macro-tile-label">${label}<span class="macro-tile-chev" aria-hidden="true">›</span></span><span class="macro-tile-value">${number(value, 0)}<small>${key === "calories" ? " kcal" : " g"}</small></span><span class="macro-tile-target">${target ? `of ${number(target, 0)}${key === "calories" ? " kcal" : " g"} target` : "No target set"}</span>${progress == null ? "" : `<span class="macro-tile-bar" aria-hidden="true"><i style="width:${progress}%"></i></span>`}</button>`;
    };
    return `<div class="macro-grid">${tile("calories", "Calories", totals.calories, goals.daily_calories)}${tile("protein", "Protein", totals.proteinG, goals.daily_protein_g)}${tile("carbs", "Carbohydrates", totals.carbsG, goals.daily_carbs_g)}${tile("fat", "Fat", totals.fatG, goals.daily_fat_g)}</div>`;
}

function microsMarkup(microValues) {
    const microRows = MICRO_BREAKDOWN.map(
        ([label, field, unit, digits]) =>
            `<div class="macro-micro-row"><span>${label}</span><span>${number(microValues[field], digits)}${unit}</span></div>`,
    );
    const microColumns = `<div><div class="macro-micro-col">${microRows.slice(0, 3).join("")}</div></div><div><div class="macro-micro-col">${microRows.slice(3).join("")}</div></div>`;
    return `<button type="button" class="macro-expand" data-action="toggle-micros" aria-expanded="false" aria-controls="today-micros"><span>Micronutrients</span><span class="macro-expand-chev" aria-hidden="true">▾</span></button><div class="macro-micros" id="today-micros" hidden><div class="macro-micros-cols">${microColumns}</div></div>`;
}

function todayMacrosPanel(data, goals) {
    // Stash the day for the breakdown sheet: the sheet reads the same
    // meals the tiles summarize, so its numbers always add up.
    state.todayDayData = {
        meals: data.meals || [],
        totals: data.totals || {},
        goals: goals || {},
    };
    const microValues = {};
    for (const [, field] of MICRO_BREAKDOWN) {
        microValues[field] = (data.meals || []).reduce(
            (sum, meal) =>
                sum +
                (meal.items || []).reduce(
                    (itemSum, item) => itemSum + (item[field] || 0),
                    0,
                ),
            0,
        );
    }
    return `${macroTilesMarkup(data.totals, goals, "open-macro-breakdown")}${microsMarkup(microValues)}`;
}

// Forward view: a future day's macros are a PROJECTION from its planned
// meals (server-computed, src/planned-projection.ts) — same tile grammar
// as an actual day, labeled "Planned" so a projection never reads as a
// fact about what was eaten. Planned recipes carry fiber/sugar/sodium
// only; the other micros render "—" rather than a false zero.
function plannedMacrosPanel(projection, goals) {
    state.plannedDayData = { projection, goals: goals || {} };
    const totals = projection.totals || {};
    const microValues = {
        fiberG: totals.fiberG,
        sugarG: totals.sugarG,
        sodiumMg: totals.sodiumMg,
        saturatedFatG: null,
        potassiumMg: null,
        cholesterolMg: null,
    };
    const plannedCount =
        projection.countedMeals + (projection.notCounted || []).length;
    const note = projection.partial
        ? `<p class="planned-note">Nutrition counted for ${number(projection.countedMeals)} of ${number(plannedCount)} planned meals. Not counted: ${escapeHtml((projection.notCounted || []).map((meal) => meal.recipe_name).join(", "))}.</p>`
        : `<p class="planned-note">From ${number(plannedCount)} planned meal${plannedCount === 1 ? "" : "s"}.</p>`;
    if (!projection.countedMeals) {
        // Every planned recipe lacks nutrition: zero tiles would read
        // as a real day of zeros, so the panel is the note alone.
        return `<div class="panel-title"><h3>Planned</h3><span>Partially planned</span></div>${note}`;
    }
    return `<div class="panel-title"><h3>Planned</h3><span>${projection.partial ? "Partially planned" : "Projected from your plan"}</span></div>${macroTilesMarkup(totals, goals, "open-planned-breakdown")}${microsMarkup(microValues)}${note}`;
}

function openPlannedMacroBreakdown(key) {
    const config = MACRO_BREAKDOWN[key];
    const stashed = state.plannedDayData;
    if (!config || !stashed) return;
    const { projection, goals } = stashed;
    const fieldByKey = {
        calories: "calories",
        protein: "proteinG",
        carbs: "carbsG",
        fat: "fatG",
    };
    const field = fieldByKey[key];
    const format = (value) =>
        `${number(value || 0, config.digits)}${config.unit}`;
    const dayTotal = projection.totals[field] || 0;
    const target = config.goal(goals);
    const rows = (projection.meals || [])
        .map(
            (meal) =>
                `<div class="macro-sheet-item"><span class="macro-sheet-item-name">${escapeHtml(meal.recipe_name)}<span class="macro-sheet-item-portion">${escapeHtml(meal.meal_slot || "Meal")} · ${number(meal.servings, 1)} servings</span></span><span class="macro-sheet-item-value">${format(meal[field])}</span></div>`,
        )
        .join("");
    const notCounted = (projection.notCounted || []).length
        ? `<p class="tiny">Not counted — nutrition unavailable: ${escapeHtml(projection.notCounted.map((meal) => meal.recipe_name).join(", "))}.</p>`
        : "";
    openDialog(
        `${config.label} — planned`,
        `<p class="macro-sheet-total"><b>${format(dayTotal)}</b>${target ? ` of ${format(target)} target` : ""} planned</p><div class="macro-sheet-group">${rows}</div>${notCounted}`,
        `<div class="macro-sheet-foot"><span>Planned total</span><b>${format(dayTotal)}</b></div>`,
    );
}

// A future day's planned meals, grouped by slot in the same order the
// logged-meal groups use. A meal whose recipe nutrition is unavailable
// says so on its row instead of showing a false zero.
function plannedDayMeals(plannedMeals) {
    const order = ["breakfast", "lunch", "dinner", "snack"];
    const groups = Object.groupBy(
        plannedMeals || [],
        (meal) => meal.meal_slot || "meal",
    );
    const keys = [
        ...order.filter((slot) => groups[slot]?.length),
        ...Object.keys(groups).filter((slot) => !order.includes(slot)),
    ];
    return `<div class="meal-groups">${keys
        .map((slot) => {
            const entries = groups[slot] || [];
            const label =
                slot === "meal"
                    ? "Meal"
                    : slot[0].toUpperCase() + slot.slice(1);
            const counted = entries.reduce(
                (sum, meal) =>
                    sum +
                    (meal.nutrition_per_serving?.calories
                        ? meal.nutrition_per_serving.calories * meal.servings
                        : 0),
                0,
            );
            const anyCounted = entries.some(
                (meal) => meal.nutrition_per_serving?.calories,
            );
            return `<section class="meal-group"><header class="meal-group-header"><div><span class="meal-dot ${escapeHtml(slot)}"></span><strong>${escapeHtml(label)}</strong></div><span>${anyCounted ? `${number(counted)} kcal planned` : "Nutrition not counted"}</span></header>${entries
                .map(
                    (meal) =>
                        `<div class="food-row"><div><strong>${escapeHtml(meal.recipe_name)}</strong><small>${number(meal.servings, 1)} servings</small></div><span>${meal.nutrition_per_serving?.calories ? `${number(meal.nutrition_per_serving.calories * meal.servings)} kcal` : "Nutrition not counted"}</span><button class="button button-quiet button-small" type="button" data-action="view-recipe" data-id="${escapeHtml(meal.recipe_id)}">View recipe</button></div>`,
                )
                .join("")}</section>`;
        })
        .join("")}</div>`;
}

function openMacroBreakdown(key) {
    const config = MACRO_BREAKDOWN[key];
    const day = state.todayDayData;
    if (!config || !day) return;
    const format = (value) =>
        `${number(value || 0, config.digits)}${config.unit}`;
    const dayTotal = day.totals[config.totalsField] || 0;
    const target = config.goal(day.goals);
    const groups = (day.meals || [])
        .map((meal) => {
            const items = meal.items || [];
            const rows = items
                .map(
                    (item) =>
                        `<div class="macro-sheet-item"><span class="macro-sheet-item-name">${escapeHtml(item.name)}<span class="macro-sheet-item-portion">${escapeHtml(item.portionLabel || (item.quantity ? `${number(item.quantity, 2)} serving` : "Portion not recorded"))}</span></span><span class="macro-sheet-item-value">${format(item[config.itemField])}</span></div>`,
                )
                .join("");
            const mealType = meal.meal_type
                ? `${meal.meal_type[0].toUpperCase()}${meal.meal_type.slice(1)} · `
                : "";
            return `<div class="macro-sheet-group"><div class="macro-sheet-group-head"><div><strong>${escapeHtml(mealDisplayName(meal))}</strong><small>${escapeHtml(mealType)}${escapeHtml(formatTime(meal.logged_at))}</small></div><b>${format(meal[config.mealField])}</b></div>${rows || `<p class="tiny">Item-level details were not recorded for this meal.</p>`}</div>`;
        })
        .join("");
    openDialog(
        config.label,
        `<p class="macro-sheet-total"><b>${format(dayTotal)}</b>${target ? ` of ${format(target)} target` : ""} today</p>${groups || `<p class="tiny">No meals logged for this day.</p>`}`,
        `<div class="macro-sheet-foot"><span>Day total</span><b>${format(dayTotal)}</b></div>`,
    );
}

function mealSearchSummary(search) {
    if (!search) return "";
    const variations = search.variations || [];
    return `<section class="panel spacer-top"><div class="panel-title"><div><h3>Recurring variations</h3><span>${number(search.resultCount)} matching entr${search.resultCount === 1 ? "y" : "ies"}</span></div><span class="source-chip source-saved">Search</span></div>${variations.length ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Variation</th><th>Typical nutrition</th><th>Last logged</th></tr></thead><tbody>${variations.map((variation) => `<tr><td><strong>${escapeHtml(variation.label)}</strong><br /><small>${number(variation.count)} logged</small></td><td>${variation.typicalCalories == null ? "—" : `${number(variation.typicalCalories)} kcal · P ${number(variation.typicalProteinG, 1)}g · C ${number(variation.typicalCarbsG, 1)}g · F ${number(variation.typicalFatG, 1)}g`}</td><td>${escapeHtml(formatDate(variation.lastLoggedAt.slice(0, 10), { year: true }))}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><div><h3>No matching variations</h3><p>Try a shorter food name or a different keyword.</p></div></div>`}</section>`;
}

async function renderLog() {
    setLoading("Loading your food history…");
    const historyDays = [1, 30, 90, 365].includes(state.mealHistoryDays)
        ? state.mealHistoryDays
        : 1;
    const start = shiftDate(state.date, -(historyDays - 1));
    const query = state.mealHistoryQuery.trim();
    const search = query ? `&q=${encodeURIComponent(query)}` : "";
    const data = await api(
        `/api/app/meals?start=${encodeURIComponent(start)}&end=${encodeURIComponent(state.date)}${search}`,
    );
    const rangeButtons = [1, 30, 90, 365]
        .map(
            (range) =>
                `<button class="button ${range === historyDays ? "button-primary" : "button-secondary"} button-small" data-action="meal-history-range" data-days="${range}" aria-pressed="${range === historyDays}">${range === 1 ? "Day" : `${range} days`}</button>`,
        )
        .join("");
    const heading =
        historyDays === 1
            ? formatDate(state.date, { weekday: true })
            : `Last ${historyDays} days`;
    const resultText = query
        ? `${number(data.meals.length)} matching meal${data.meals.length === 1 ? "" : "s"} · ${escapeHtml(formatDate(start))} – ${escapeHtml(formatDate(state.date))}`
        : `${escapeHtml(formatDate(start))} – ${escapeHtml(formatDate(state.date))}`;
    content.innerHTML = `<div class="operate-view log-view">${progressHubTabsMarkup("log")}<div class="page-heading"><div><h2>${escapeHtml(heading)}</h2><p>${resultText}</p></div><div class="auth-actions"><button class="button button-secondary button-small" data-action="date-prev">Previous</button><button class="button button-secondary button-small" data-action="date-today">Today</button><button class="button button-secondary button-small" data-action="date-next">Next</button></div></div><section class="panel"><form id="meal-history-search-form" class="meal-composer-search-row"><label class="field" style="flex:1"><span>Search meal history</span><input class="input" id="meal-history-search" name="query" type="search" value="${escapeHtml(query)}" placeholder="Search chicken, peanut butter, restaurant…" autocomplete="off" /></label><div class="auth-actions"><button class="button button-primary button-small" type="submit">Search</button>${query ? '<button class="button button-quiet button-small" type="button" data-action="clear-meal-search">Clear</button>' : ""}</div></form><div class="auth-actions spacer-top log-range-row" role="group" aria-label="History range">${rangeButtons}</div></section><section class="panel spacer-top"><div class="summary-grid">${metricCard("Calories", data.totals.calories, " kcal", null, true, { key: "log-calories", body: mealMetricDetail(data.meals, "calories", " kcal", { groupByDay: historyDays > 1, timezone: data.timezone }) })}${metricCard("Protein", data.totals.proteinG, "g", null, false, { key: "log-protein", body: mealMetricDetail(data.meals, "protein_g", "g", { groupByDay: historyDays > 1, timezone: data.timezone }) })}${metricCard("Carbohydrates", data.totals.carbsG, "g", null, false, { key: "log-carbs", body: mealMetricDetail(data.meals, "carbs_g", "g", { groupByDay: historyDays > 1, timezone: data.timezone }) })}${metricCard("Fat", data.totals.fatG, "g", null, false, { key: "log-fat", body: mealMetricDetail(data.meals, "fat_g", "g", { groupByDay: historyDays > 1, timezone: data.timezone }) })}</div></section>${mealSearchSummary(data.search)}<div class="spacer-top">${data.meals.length ? groupedMeals(data.meals) : `<div class="empty-state"><div><h3>${query ? "No matching meals" : "No meals logged"}</h3><p>${query ? "Try another keyword or expand the date range." : "Log a meal on Today to build your history."}</p></div></div>`}</div></div>`;
}

function savedFoodListMarkup(foods) {
    if (!foods?.length) {
        return `<div class="empty-state"><div><h3>No saved foods yet</h3><p>Search for a verified food below to save a reusable snapshot.</p></div></div>`;
    }
    return `<div class="food-items">${foods
        .map((food) => {
            const snapshot = food.food || {};
            const portion = foodPortion(snapshot, food.defaultPortionId);
            return `<div class="food-row"><div><strong>${escapeHtml(food.label)}</strong><small>${sourceBadge(food.provider || snapshot.provider)} ${escapeHtml(foodTitle(snapshot))} · ${escapeHtml(portion?.label || "Choose a portion when logging")} · used ${number(food.useCount)} time${food.useCount === 1 ? "" : "s"}</small></div><button class="button button-quiet button-small" type="button" data-action="delete-saved-food" data-id="${escapeHtml(food.id)}">Remove</button></div>`;
        })
        .join("")}</div>`;
}

function savedFoodManagerMarkup(data) {
    const limit =
        data.limit == null
            ? "No limit"
            : `${number(data.total)} of ${number(data.limit)}`;
    return `<p class="tiny">Saved foods retain the verified nutrition snapshot, so the same food can be reused even when a provider is unavailable.</p><form id="saved-food-search-form" class="meal-composer-search-row"><label class="field" style="flex:1"><span>Find a verified food to save</span><input class="input" id="saved-food-search" name="query" type="search" placeholder="Search oats, yogurt, chicken…" autocomplete="off" /></label><button class="button button-secondary" type="submit">Search</button></form><div id="saved-food-search-results" class="meal-food-results"><p class="tiny">Search for a provider food, then choose its label and default portion.</p></div><section class="meal-draft-section"><div class="panel-title"><div><h3>Your saved foods</h3><span>${escapeHtml(limit)}</span></div></div><div id="saved-food-list">${savedFoodListMarkup(data.foods)}</div></section>`;
}

async function openSavedFoodsManager() {
    savedFoodManager.searchController?.abort();
    savedFoodManager.searchSeq = (savedFoodManager.searchSeq || 0) + 1;
    const data = await api("/api/app/foods", { keepPrevious: true });
    savedFoodManager.foods = data.foods || [];
    savedFoodManager.options.clear();
    openDialog("Saved foods", savedFoodManagerMarkup(data));
}

function renderSavedFoodSearchResults(data) {
    const root = document.getElementById("saved-food-search-results");
    if (!root) return;
    savedFoodManager.options.clear();
    if (!data.candidates?.length) {
        root.innerHTML = `<p class="tiny">No verified provider foods matched that search.</p>`;
        return;
    }
    root.innerHTML = `<div class="meal-search-section"><h4>Verified foods</h4>${data.candidates
        .map((candidate, index) => {
            const key = `candidate:${index}`;
            savedFoodManager.options.set(key, {
                candidateId: candidate.candidate_id,
            });
            return `<button class="meal-search-result" type="button" data-action="select-saved-food-candidate" data-key="${key}"><span><strong>${escapeHtml([candidate.brand, candidate.name].filter(Boolean).join(" — ") || candidate.name)}</strong><small>${sourceBadge(candidate.provider)} ${escapeHtml(candidate.default_portion?.label || "Details available after selection")}</small></span><span class="button button-secondary button-small">Save</span></button>`;
        })
        .join("")}</div>`;
}

async function searchSavedFoodCandidates() {
    const input = document.getElementById("saved-food-search");
    const root = document.getElementById("saved-food-search-results");
    if (!input || !root) return;
    const query = input.value.trim();
    const { seq, controller } = beginSurfaceSearch(savedFoodManager);
    if (!query) {
        root.innerHTML = `<p class="tiny">Enter a food name to search verified providers.</p>`;
        return;
    }
    root.innerHTML = `<p class="tiny">Searching verified foods…</p>`;
    try {
        const data = await api(
            `/api/app/food-search?query=${encodeURIComponent(query)}&limit=8`,
            { keepPrevious: true, signal: controller.signal },
        );
        if (
            !isCurrentSurfaceSearch(
                savedFoodManager,
                seq,
                "saved-food-search",
                query,
            )
        ) {
            return;
        }
        renderSavedFoodSearchResults(data);
    } catch (error) {
        // The submit handler above this function toasts thrown errors;
        // an abort (or any late failure from a superseded search) must
        // resolve silently instead of surfacing as a spurious toast.
        if (
            error?.name === "AbortError" ||
            seq !== savedFoodManager.searchSeq
        ) {
            return;
        }
        throw error;
    }
}

async function openSavedFoodCandidate(key) {
    const option = savedFoodManager.options.get(key);
    if (!option) return;
    const data = await api(
        `/api/app/food-details?candidate_id=${encodeURIComponent(option.candidateId)}`,
        { keepPrevious: true },
    );
    const food = data.food;
    if (!food) throw new Error("Food details are no longer available");
    const portions = food.portions || [];
    openDialog(
        "Save reusable food",
        `<form id="saved-food-form" class="auth-form" data-candidate-id="${escapeHtml(food.candidate_id)}"><p class="tiny">${escapeHtml(foodTitle(food))} · ${sourceBadge(food.provider)}</p><label class="field"><span>Your label</span><input name="label" maxlength="200" value="${escapeHtml(foodTitle(food))}" placeholder="My usual yogurt" required /></label><label class="field"><span>Default portion</span><select name="default_portion_id"><option value="">Choose when logging</option>${portions.map((portion, index) => `<option value="${escapeHtml(portion.id)}" ${index === 0 ? "selected" : ""}>${escapeHtml(portionOptionLabelJs(portion))}</option>`).join("")}</select></label><div class="auth-actions"><button class="button button-quiet" type="button" data-action="manage-saved-foods">Back</button><button class="button button-primary" type="submit">Save food</button></div></form>`,
    );
}

// TRENDS-START
// Trends dashboard (brief T1-T14). The server computes every card
// payload (src/trends.ts); this block renders payloads as inline SVG
// with collision-aware on-chart labels (T13/T14) and wires the global
// range, edit mode, the two-step catalog, and drill-down sheets (T11).

// Five ranges: three day-count windows plus two calendar shapes the
// server resolves (YTD from January 1, All time from the account's
// first entry). `days` is null for the calendar shapes.
const TRENDS_RANGES = [
    { key: "week", label: "Week", days: 7 },
    { key: "month", label: "Month", days: 30 },
    { key: "quarter", label: "3 Mo", days: 90 },
    { key: "ytd", label: "YTD", days: null },
    { key: "all", label: "All time", days: null },
];

const TRENDS_RANGE_TITLES = {
    week: "Last 7 days",
    month: "Last 30 days",
    quarter: "Last 3 months",
    ytd: "Year to date",
    all: "All time",
};

function trendsRangeKey() {
    return TRENDS_RANGES.some((range) => range.key === state.trendsRangeKey)
        ? state.trendsRangeKey
        : "month";
}

function trendsRangeDays() {
    return (
        TRENDS_RANGES.find((range) => range.key === trendsRangeKey())?.days ??
        null
    );
}

/** The /api/app/trends path for the selected range ending at `end`. */
function trendsRequestPath(end) {
    const key = trendsRangeKey();
    if (key === "ytd" || key === "all") {
        return `/api/app/trends?range=${key}&end=${encodeURIComponent(end)}`;
    }
    const days = trendsRangeDays() ?? 30;
    return `/api/app/trends?start=${encodeURIComponent(shiftDate(end, -(days - 1)))}&end=${encodeURIComponent(end)}`;
}

function trendsCardKey(card) {
    return `${card.shape}:${card.data}`;
}

function trendsRound2(value) {
    return Math.round(value * 100) / 100;
}

function trendsBoxesOverlap(a, b) {
    return (
        a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
    );
}

// Collision-aware label placement (T14): try each candidate anchor in
// order; the first whose box clears every obstacle (bar tops, line
// points, other labels) and stays inside the plot wins. Falls back to
// above the plot, clamped inside.
function trendsPlaceLabel(text, candidates, obstacles, width, height) {
    const w = Math.ceil(text.length * 5.9) + 6;
    const h = 13;
    for (const candidate of candidates) {
        const box = {
            x: candidate.anchor === "end" ? candidate.x - w : candidate.x,
            y: candidate.y - 10,
            w,
            h,
        };
        if (box.x < 0 || box.x + w > width || box.y < 0 || box.y + h > height)
            continue;
        if (obstacles.some((o) => trendsBoxesOverlap(box, o))) continue;
        return {
            x: candidate.x,
            y: candidate.y,
            anchor: candidate.anchor,
            box,
        };
    }
    return {
        x: width - 2,
        y: 11,
        anchor: "end",
        box: { x: Math.max(0, width - 2 - w), y: 1, w, h },
    };
}

function trendsReferenceLabel(reference, yTop, obstacles, width, height) {
    const candidates = [
        { x: width - 2, y: yTop - 4, anchor: "end" },
        { x: 2, y: yTop - 4, anchor: "start" },
        { x: width - 2, y: yTop + 14, anchor: "end" },
        { x: 2, y: yTop + 14, anchor: "start" },
        { x: width - 2, y: 11, anchor: "end" },
        { x: 2, y: 11, anchor: "start" },
    ];
    const placed = trendsPlaceLabel(
        reference.label,
        candidates,
        obstacles,
        width,
        height,
    );
    obstacles.push(placed.box);
    return `<text data-chart-label x="${placed.x}" y="${placed.y}" text-anchor="${placed.anchor}" class="trends-ref-label">${escapeHtml(reference.label)}</text>`;
}

function trendsMonthLabel(date) {
    return new Intl.DateTimeFormat("en-US", {
        month: "short",
        timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
}

function trendsDayLabel(date, rangeDays) {
    if (rangeDays <= 7)
        return "SMTWTFS"[new Date(`${date}T12:00:00Z`).getUTCDay()];
    return String(Number(date.slice(8, 10)));
}

function trendsHourLabel(hour) {
    const h24 = Math.floor(hour);
    const minutes = Math.round((hour - h24) * 60);
    const suffix = h24 >= 12 ? "p" : "a";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(minutes).padStart(2, "0")}${suffix}`;
}

function trendsBarChart(card) {
    const chart = card.chart;
    const W = 326;
    const H = card.size === "compact" ? 96 : 118;
    const top = 18;
    const plotH = H - top - 4;
    const baseY = top + plotH;
    const days = chart.days;
    const refHigh = chart.reference
        ? chart.reference.type === "band"
            ? chart.reference.value2
            : chart.reference.value
        : 0;
    const dataMax = Math.max(0, ...days.map((d) => d.value ?? 0));
    const domain = Math.max(dataMax, refHigh) * 1.15 || 1;
    const slot = W / days.length;
    const barW = Math.max(2, Math.min(30, slot * 0.6));
    const yFor = (v) => baseY - (v / domain) * plotH;
    const obstacles = [];
    const bars = [];
    const hits = [];
    days.forEach((day, i) => {
        const cx = (slot * i + slot / 2).toFixed(2);
        if (day.value != null && day.value > 0) {
            const h = Math.max(3, (day.value / domain) * plotH);
            const rect = {
                x: Number(cx) - barW / 2,
                y: baseY - h,
                w: barW,
                h,
            };
            obstacles.push(rect);
            bars.push(
                `<rect data-bar-date="${day.date}"${day.bucket ? ` data-bucket="${day.bucket}"` : ""} x="${trendsRound2(rect.x)}" y="${trendsRound2(rect.y)}" width="${trendsRound2(barW)}" height="${trendsRound2(h)}" rx="2.5" class="trends-bar" />`,
            );
        } else if (day.value != null) {
            bars.push(
                `<rect x="${trendsRound2(Number(cx) - barW / 2)}" y="${baseY - 1.5}" width="${trendsRound2(barW)}" height="1.5" class="trends-tick" />`,
            );
        }
        // Bucketed points drill into their bucket's day list first;
        // day points drill straight into the day sheet.
        hits.push(
            day.bucket
                ? `<rect class="trends-hit" data-action="trends-drill-bucket" data-cardkey="${escapeHtml(trendsCardKey(card))}" data-start="${day.date}" x="${trendsRound2(slot * i)}" y="${top}" width="${trendsRound2(slot)}" height="${plotH}" fill="transparent"><title>${escapeHtml(day.date)} – ${escapeHtml(day.endDate || day.date)}</title></rect>`
                : `<rect class="trends-hit" data-action="trends-drill-day" data-date="${day.date}" data-metric="${escapeHtml(chart.metric)}" x="${trendsRound2(slot * i)}" y="${top}" width="${trendsRound2(slot)}" height="${plotH}" fill="transparent"><title>${escapeHtml(day.date)}</title></rect>`,
        );
    });
    let rollingSvg = "";
    if (chart.rolling) {
        const points = [];
        chart.rolling.forEach((point, i) => {
            if (point.value != null)
                points.push({
                    x: slot * i + slot / 2,
                    y: yFor(point.value),
                });
        });
        points.forEach((p) =>
            obstacles.push({ x: p.x - 3, y: p.y - 3, w: 6, h: 6 }),
        );
        if (points.length > 1)
            rollingSvg = `<polyline points="${points.map((p) => `${trendsRound2(p.x)},${trendsRound2(p.y)}`).join(" ")}" class="trends-rolling" />`;
    }
    let referenceBg = "";
    let referenceLabel = "";
    if (chart.reference) {
        if (chart.reference.type === "band") {
            const y1 = yFor(chart.reference.value2);
            const y2 = yFor(chart.reference.value);
            referenceBg = `<rect x="0" y="${trendsRound2(y1)}" width="${W}" height="${trendsRound2(Math.max(2, y2 - y1))}" class="trends-band" />`;
            referenceLabel = trendsReferenceLabel(
                chart.reference,
                y1,
                obstacles,
                W,
                H,
            );
        } else {
            const y = yFor(chart.reference.value);
            referenceBg = `<line x1="0" y1="${trendsRound2(y)}" x2="${W}" y2="${trendsRound2(y)}" class="trends-refline" />`;
            referenceLabel = trendsReferenceLabel(
                chart.reference,
                y,
                obstacles,
                W,
                H,
            );
        }
    }
    const rangeDays = state.trendsData?.rangeDays || 30;
    const bucketed = Boolean(chart.bucket);
    const dayLabels = days
        .map((day, i) => {
            const show = bucketed
                ? days.length <= 14 || i % 2 === 0
                : days.length <= 31 ||
                  i % 7 === 0 ||
                  Number(day.date.slice(8, 10)) === 1;
            const label = bucketed
                ? chart.bucket === "month"
                    ? trendsMonthLabel(day.date)
                    : trendsDayLabel(day.date, 90)
                : trendsDayLabel(day.date, rangeDays);
            return `<span>${show ? escapeHtml(label) : ""}</span>`;
        })
        .join("");
    return `<div class="trends-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${escapeHtml(card.title)} chart">${referenceBg}${bars.join("")}${rollingSvg}${hits.join("")}${referenceLabel}</svg><div class="trends-daylabels" aria-hidden="true">${dayLabels}</div></div>`;
}

function trendsLineChart(card) {
    const chart = card.chart;
    const W = 326;
    const H = 112;
    const top = 18;
    const plotH = H - top - 6;
    const baseY = top + plotH;
    const trendPoints = (chart.trend || []).filter((p) => p.value != null);
    const domainValues = [
        ...trendPoints.map((p) => p.value),
        ...(chart.target != null ? [chart.target] : []),
    ];
    let lo;
    let hi;
    if (chart.metric === "weight") {
        const min = Math.min(...domainValues);
        const max = Math.max(...domainValues);
        const span = Math.max(1, max - min);
        lo = min - span * 0.18;
        hi = max + span * 0.18;
    } else {
        lo = 0;
        hi = (Math.max(1, ...domainValues) || 1) * 1.15;
    }
    const startMs = Date.parse(`${chart.startLabel}T00:00:00Z`);
    const totalDays = Math.max(
        1,
        (Date.parse(`${chart.endLabel}T00:00:00Z`) - startMs) / 86400000,
    );
    const xFor = (date) =>
        4 +
        ((Date.parse(`${date}T00:00:00Z`) - startMs) / 86400000 / totalDays) *
            (W - 8);
    const yFor = (v) => baseY - ((v - lo) / (hi - lo)) * plotH;
    const clampY = (y) => Math.min(baseY, Math.max(top, y));
    const obstacles = trendPoints.map((p) => ({
        x: xFor(p.date) - 3,
        y: yFor(p.value) - 3,
        w: 6,
        h: 6,
    }));
    let area = "";
    if (chart.area && trendPoints.length > 1) {
        const line = trendPoints
            .map(
                (p) =>
                    `${trendsRound2(xFor(p.date))},${trendsRound2(yFor(p.value))}`,
            )
            .join(" ");
        area = `<polygon points="4,${baseY} ${line} ${trendsRound2(xFor(trendPoints[trendPoints.length - 1].date))},${baseY}" class="trends-area" />`;
    }
    const path = trendPoints.length
        ? `<polyline points="${trendPoints.map((p) => `${trendsRound2(xFor(p.date))},${trendsRound2(yFor(p.value))}`).join(" ")}" class="trends-line" />`
        : "";
    const dots = (chart.points || [])
        .map((p) => {
            const cx = xFor(p.date);
            const cy = clampY(yFor(p.value));
            obstacles.push({ x: cx - 3, y: cy - 3, w: 6, h: 6 });
            return `<circle data-chart-dot data-date="${p.date}" cx="${trendsRound2(cx)}" cy="${trendsRound2(cy)}" r="3" class="trends-dot" /><circle class="trends-hit" data-action="trends-drill-day" data-date="${p.date}" data-metric="${escapeHtml(chart.metric)}" cx="${trendsRound2(cx)}" cy="${trendsRound2(cy)}" r="11" fill="transparent"><title>${escapeHtml(p.date)}</title></circle>`;
        })
        .join("");
    let targetSvg = "";
    let targetLabel = "";
    if (chart.target != null) {
        const y = yFor(chart.target);
        targetSvg = `<line x1="0" y1="${trendsRound2(y)}" x2="${W}" y2="${trendsRound2(y)}" class="trends-refline" />`;
        targetLabel = trendsReferenceLabel(
            {
                label: `target ${chart.target} ${chart.unit}`,
                value: chart.target,
            },
            y,
            obstacles,
            W,
            H,
        );
    }
    return `<div class="trends-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${escapeHtml(card.title)} chart">${targetSvg}${area}${path}${dots}${targetLabel}</svg><div class="trends-daylabels trends-endlabels" aria-hidden="true"><span>${escapeHtml(formatDate(chart.startLabel))}</span><span>${escapeHtml(formatDate(chart.endLabel))}</span></div></div>`;
}

function trendsDonutChart(card) {
    const chart = card.chart;
    const key = trendsCardKey(card);
    const mode = state.trendsDonutModes.get(key) || "snapshot";
    const colors = {
        protein_g: "#2E5B34",
        carbs_g: "#C9BFA3",
        fat_g: "#8A6D3B",
        alcohol_g: "#C0562F",
    };
    const legend = chart.segments
        .map(
            (segment) =>
                `<div class="trends-legend-row"><span class="trends-legend-dot" style="background:${colors[segment.key] || "#6E7462"}"></span><span>${escapeHtml(segment.label)}</span><b>${segment.share}%</b><small>${number(segment.grams)} g</small></div>`,
        )
        .join("");
    const toggle = `<div class="trends-toggle" role="group" aria-label="Macro split view"><button type="button" class="${mode === "snapshot" ? "is-on" : ""}" data-action="trends-donut-mode" data-cardkey="${key}" data-mode="snapshot">Snapshot</button><button type="button" class="${mode === "columns" ? "is-on" : ""}" data-action="trends-donut-mode" data-cardkey="${key}" data-mode="columns">Over time</button></div>`;
    if (mode === "columns") {
        const columns = chart.columns
            .map((column) => {
                const parts = chart.segments
                    .map((segment) => {
                        const share = column.shares[segment.key] || 0;
                        return share > 0
                            ? `<i style="height:${share}%;background:${colors[segment.key] || "#6E7462"}"></i>`
                            : "";
                    })
                    .join("");
                return `<div class="trends-column"><div class="trends-column-stack">${parts}</div><span>${escapeHtml(formatDate(column.label))}</span></div>`;
            })
            .join("");
        return `<div class="trends-donut-wrap"><div class="trends-columns">${columns}</div><div class="trends-legend">${legend}${toggle}</div></div>`;
    }
    const C = 2 * Math.PI * 34;
    let acc = 0;
    const rings = chart.segments
        .map((segment) => {
            const len = (segment.share / 100) * C;
            const el = `<circle data-action="trends-drill-segment" data-metric="${segment.key}" cx="46" cy="46" r="34" fill="none" stroke="${colors[segment.key] || "#6E7462"}" stroke-width="15" stroke-dasharray="${trendsRound2(Math.max(0, len - 1.5))} ${trendsRound2(C)}" stroke-dashoffset="${trendsRound2(-acc)}" transform="rotate(-90 46 46)" class="trends-ring"><title>${escapeHtml(segment.label)} ${segment.share}%</title></circle>`;
            acc += len;
            return el;
        })
        .join("");
    return `<div class="trends-donut-wrap"><svg viewBox="0 0 92 92" class="trends-donut" role="img" aria-label="Macro split donut">${rings}<text x="46" y="43" text-anchor="middle" class="trends-donut-value">${escapeHtml(number(chart.centerValue))}</text><text x="46" y="56" text-anchor="middle" class="trends-donut-unit">kcal</text></svg><div class="trends-legend">${legend}${toggle}</div></div>`;
}

function trendsStackedChart(card) {
    const chart = card.chart;
    const colors = {
        breakfast: "#C9A86A",
        lunch: "#2E5B34",
        dinner: "#22301F",
        snack: "#8A6D3B",
    };
    const bar = chart.segments
        .map(
            (segment) =>
                `<i style="width:${segment.share}%;background:${colors[segment.key] || "#6E7462"}" title="${escapeHtml(segment.label)} ${segment.share}%"></i>`,
        )
        .join("");
    const legend = chart.segments
        .map(
            (segment) =>
                `<div class="trends-legend-row"><span class="trends-legend-dot" style="background:${colors[segment.key] || "#6E7462"}"></span><span>${escapeHtml(segment.label)}</span><b>${segment.share}%</b><small>${number(segment.kcal)} kcal</small></div>`,
        )
        .join("");
    return `<div class="trends-stacked">${bar}</div><div class="trends-legend">${legend}</div>`;
}

function trendsWeekdayChart(card) {
    const chart = card.chart;
    const W = 326;
    const H = 118;
    const top = 18;
    const plotH = H - top - 4;
    const baseY = top + plotH;
    const dataMax = Math.max(0, ...chart.days.map((d) => d.avg ?? 0));
    const domain = Math.max(dataMax, chart.reference?.value ?? 0) * 1.15 || 1;
    const slot = W / 7;
    const barW = Math.min(30, slot * 0.6);
    const yFor = (v) => baseY - (v / domain) * plotH;
    const obstacles = [];
    const bars = [];
    const hits = [];
    chart.days.forEach((day, i) => {
        const cx = slot * i + slot / 2;
        if (day.avg != null && day.avg > 0) {
            const h = Math.max(3, (day.avg / domain) * plotH);
            const rect = { x: cx - barW / 2, y: baseY - h, w: barW, h };
            obstacles.push(rect);
            bars.push(
                `<rect data-bar-dow="${day.dow}" x="${trendsRound2(rect.x)}" y="${trendsRound2(rect.y)}" width="${trendsRound2(barW)}" height="${trendsRound2(h)}" rx="2.5" class="trends-bar${day.weekend ? " is-weekend" : ""}" />`,
            );
        }
        hits.push(
            `<rect class="trends-hit" data-action="trends-drill-weekday" data-cardkey="${escapeHtml(trendsCardKey(card))}" data-dow="${day.dow}" x="${trendsRound2(slot * i)}" y="${top}" width="${trendsRound2(slot)}" height="${plotH}" fill="transparent"><title>${escapeHtml(day.label)}</title></rect>`,
        );
    });
    let referenceBg = "";
    let referenceLabel = "";
    if (chart.reference) {
        const y = yFor(chart.reference.value);
        referenceBg = `<line x1="0" y1="${trendsRound2(y)}" x2="${W}" y2="${trendsRound2(y)}" class="trends-refline" />`;
        referenceLabel = trendsReferenceLabel(
            chart.reference,
            y,
            obstacles,
            W,
            H,
        );
    }
    const labels = chart.days
        .map((day) => `<span>${escapeHtml(day.label)}</span>`)
        .join("");
    return `<div class="trends-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${escapeHtml(card.title)} chart">${referenceBg}${bars.join("")}${hits.join("")}${referenceLabel}</svg><div class="trends-daylabels" aria-hidden="true">${labels}</div></div>`;
}

function trendsConsistencyChart(card) {
    const chart = card.chart;
    const cell = (c) =>
        `<button type="button" class="trends-cell l${c.level}${c.active ? "" : " is-off"}" data-action="trends-drill-day" data-date="${c.date}" data-metric="${escapeHtml(chart.metric)}" title="${escapeHtml(c.date)}" aria-label="${escapeHtml(c.date)}"></button>`;
    if (!chart.full)
        return `<div class="trends-dots">${chart.cells.map(cell).join("")}</div>`;
    const firstDow =
        (new Date(`${chart.cells[0].date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const blanks = Array.from(
        { length: firstDow },
        () => `<span class="trends-cell is-blank"></span>`,
    ).join("");
    // Month labels: one span per month, sized by the weeks it spans.
    const columns = [];
    const totalCells = firstDow + chart.cells.length;
    for (let col = 0; col * 7 < totalCells; col += 1) {
        const firstReal = chart.cells[Math.max(0, col * 7 - firstDow)];
        columns.push(firstReal ? firstReal.date.slice(0, 7) : "");
    }
    const monthSpans = [];
    columns.forEach((month) => {
        const last = monthSpans[monthSpans.length - 1];
        if (last && last.month === month) last.weeks += 1;
        else monthSpans.push({ month, weeks: 1 });
    });
    const months = monthSpans
        .map(
            (span) =>
                `<span style="flex:${span.weeks}">${span.month ? escapeHtml(formatDate(`${span.month}-01`).split(" ")[0]) : ""}</span>`,
        )
        .join("");
    return `<div class="trends-heat-wrap"><div class="trends-months">${months}</div><div class="trends-heat">${blanks}${chart.cells.map(cell).join("")}</div></div>`;
}

function trendsWindowChart(card) {
    const chart = card.chart;
    const band = (first, last) =>
        `<span class="trends-window-track"><i style="left:${trendsRound2((first / 24) * 100)}%;width:${trendsRound2(Math.max(2.5, ((last - first) / 24) * 100))}%"></i></span>`;
    const avg = `<div class="trends-window-row is-avg"><span class="trends-window-date">Avg</span>${band(chart.avgFirst, chart.avgLast)}<small>${trendsHourLabel(chart.avgFirst)} – ${trendsHourLabel(chart.avgLast)}</small></div>`;
    const rows = chart.rows
        .slice(-14)
        .map(
            (row) =>
                `<button type="button" class="trends-window-row" data-action="trends-drill-day" data-date="${row.date}" data-metric="calories"><span class="trends-window-date">${escapeHtml(formatDate(row.date))}</span>${band(row.first, row.last)}<small>${trendsHourLabel(row.first)} – ${trendsHourLabel(row.last)}</small></button>`,
        )
        .join("");
    return `<div class="trends-window">${avg}${rows}</div>`;
}

function trendsRhythmChart(card) {
    const chart = card.chart;
    const totalDays = state.trendsData?.rangeDays || 0;
    return `<div class="trends-rhythm">${chart.rows
        .map(
            (row) =>
                `<div class="trends-rhythm-row"><span>${escapeHtml(row.label)}</span><span class="trends-rhythm-track"><i style="width:${row.rate}%"></i></span><small>${row.present} of ${totalDays} days</small></div>`,
        )
        .join("")}</div>`;
}

function trendsChartMarkup(card) {
    switch (card.chart?.kind) {
        case "bars":
            return trendsBarChart(card);
        case "line":
            return trendsLineChart(card);
        case "consistency":
            return trendsConsistencyChart(card);
        case "donut":
            return trendsDonutChart(card);
        case "stacked":
            return trendsStackedChart(card);
        case "weekday":
            return trendsWeekdayChart(card);
        case "window":
            return trendsWindowChart(card);
        case "rhythm":
            return trendsRhythmChart(card);
        default:
            return "";
    }
}

function trendsCardMarkup(card, index) {
    const editing = state.trendsEditing;
    const body = card.empty
        ? `<div class="trends-empty"><strong>${escapeHtml(card.empty.title)}</strong><p>${escapeHtml(card.empty.message)}</p></div>`
        : trendsChartMarkup(card);
    const editControls = editing
        ? `<div class="trends-editbar"><button type="button" class="trends-move" data-action="trends-move" data-index="${index}" data-dir="-1" aria-label="Move ${escapeHtml(card.title)} earlier">↑</button><button type="button" class="trends-move" data-action="trends-move" data-index="${index}" data-dir="1" aria-label="Move ${escapeHtml(card.title)} later">↓</button><button type="button" class="trends-sizechip" data-action="trends-size" data-index="${index}">${card.size === "full" ? "Full width" : "Half width"}</button></div>`
        : "";
    return `<section class="panel trends-card${card.size === "compact" ? " is-compact" : ""}" data-card-key="${escapeHtml(trendsCardKey(card))}"><div class="trends-card-head"><div><h3>${escapeHtml(card.title)}</h3><p class="trends-sub">${escapeHtml(card.subtitle)}</p></div>${card.headline ? `<div class="trends-headline"><b>${escapeHtml(card.headline.value)}</b><span>${escapeHtml(card.headline.unit)}</span><small>${escapeHtml(card.headline.note)}</small></div>` : ""}${editing ? `<button type="button" class="trends-x" data-action="trends-remove" data-index="${index}" aria-label="Remove ${escapeHtml(card.title)}">×</button>` : ""}</div>${body}${card.coverage ? `<p class="trends-coverage">From ${card.coverage.carriedDays} of ${card.coverage.totalDays} days — the rest don't record it.</p>` : ""}${card.verdict ? `<p class="trends-verdict">${escapeHtml(card.verdict.lead)}<strong>${escapeHtml(card.verdict.strong)}</strong></p>` : ""}${editControls}</section>`;
}

function trendsDigestMarkup(data) {
    const digest = data.digest;
    const checkin = state.trendsCheckin;
    return `<section class="panel trends-card trends-digest" data-card-key="digest"><div class="trends-card-head"><div><h3>The week in words</h3><p class="trends-sub">Digest</p></div>${brainChatLink("insights", "Ask the assistant about your trends — starts with this week's check-in")}</div><p class="trends-digest-lede">${escapeHtml(digest.weekly)}</p><details class="trends-more"><summary>Trend analysis</summary><p>${escapeHtml(digest.trends || "No data in range.")}</p></details><details class="trends-more"><summary>Meal patterns</summary><p>${escapeHtml(digest.patterns || "No data in range.")}</p></details>${checkin ? `<div class="trends-checkin"><h4>Weekly check-in</h4><p>${number(checkin.coverage_percent)}% coverage · ${number(checkin.nutrition_target_coverage_days)} of ${number(checkin.calendar_days)} days with recorded nutrition.</p>${checkin.observations?.length ? `<ul>${checkin.observations.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}</div>` : ""}</section>`;
}

function paintTrends() {
    const data = state.trendsData;
    if (!data) return;
    const rangeKey = trendsRangeKey();
    const editing = state.trendsEditing;
    const rangeLabel = TRENDS_RANGE_TITLES[rangeKey];
    let cardsHtml = "";
    if (!data.cards.length) {
        cardsHtml = `<section class="panel trends-card"><div class="trends-empty"><strong>Your dashboard is empty</strong><p>Add a chart and it will live here — your pick of shapes and data, in your order.</p></div></section>`;
    } else {
        const parts = [];
        let pair = [];
        const flushPair = () => {
            if (pair.length) {
                parts.push(`<div class="trends-pair">${pair.join("")}</div>`);
                pair = [];
            }
        };
        data.cards.forEach((card, index) => {
            const html = trendsCardMarkup(card, index);
            if (card.size === "compact") pair.push(html);
            else {
                flushPair();
                parts.push(html);
            }
        });
        flushPair();
        cardsHtml = parts.join("");
    }
    const hubTabs =
        typeof progressHubTabsMarkup === "function"
            ? progressHubTabsMarkup("trends")
            : "";
    content.innerHTML = `<div class="operate-view trends-view">${hubTabs}<div class="page-heading"><div><h2>Trends</h2><p>${rangeLabel} · ${escapeHtml(formatDate(data.startDate))} – ${escapeHtml(formatDate(data.endDate))}</p></div><div class="trends-controls"><div class="trends-pills" role="group" aria-label="Trends range">${TRENDS_RANGES.map((range) => `<button type="button" class="trends-pill${range.key === rangeKey ? " is-on" : ""}" data-action="trends-range" data-range="${range.key}"${range.days ? ` data-days="${range.days}"` : ""} aria-pressed="${range.key === rangeKey}">${range.label}</button>`).join("")}</div><div class="trends-actions"><button class="button ${editing ? "button-primary" : "button-secondary"} button-small" type="button" data-action="trends-edit-toggle">${editing ? "Done" : "Edit"}</button><button class="button button-secondary button-small" type="button" data-action="trends-add">+ Chart</button></div></div></div>${cardsHtml}${trendsDigestMarkup(data)}</div>`;
}

async function renderTrends() {
    setLoading("Loading your trends…");
    const end = state.date;
    const data = await api(trendsRequestPath(end));
    // The weekly check-in inside the Digest is a seven-day panel, so
    // window its request to the most recent seven days — the check-in
    // endpoint only accepts one to seven days (the PR #184 bug class).
    const checkin = await api(
        `/api/app/insights/checkin?start=${shiftDate(end, -6)}&end=${end}`,
        { keepPrevious: true },
    ).catch(() => null);
    state.trendsData = data;
    state.trendsCheckin = checkin;
    paintTrends();
}

async function refreshTrendsWorkspace() {
    const end = state.date;
    state.trendsData = await api(trendsRequestPath(end));
    paintTrends();
}

async function saveTrendsLayout(cards) {
    try {
        await api("/api/app/trends/layout", {
            method: "PUT",
            body: JSON.stringify({ layout: { version: 1, cards } }),
        });
    } catch {
        toast("Couldn't save your dashboard — showing the saved version.");
    }
    await refreshTrendsWorkspace();
}

function trendsLayoutCards() {
    return (state.trendsData?.layout?.cards || []).map((card) => ({
        shape: card.shape,
        data: card.data,
        size: card.size,
    }));
}

const TRENDS_SHAPE_GLYPHS = {
    bar: `<svg viewBox="0 0 30 22" aria-hidden="true"><rect x="2" y="10" width="5" height="9"/><rect x="9" y="5" width="5" height="14"/><rect x="16" y="13" width="5" height="6"/><rect x="23" y="8" width="5" height="11"/></svg>`,
    line: `<svg viewBox="0 0 30 22" aria-hidden="true"><polyline points="2,16 10,9 17,12 27,4"/></svg>`,
    consistency: `<svg viewBox="0 0 30 22" aria-hidden="true"><circle cx="5" cy="6" r="2.6"/><circle cx="12" cy="6" r="2.6"/><circle cx="19" cy="6" r="2.6"/><circle cx="26" cy="6" r="2.6"/><circle cx="5" cy="15" r="2.6"/><circle cx="12" cy="15" r="2.6"/><circle cx="19" cy="15" r="2.6"/><circle cx="26" cy="15" r="2.6"/></svg>`,
    breakdown: `<svg viewBox="0 0 30 22" aria-hidden="true"><circle cx="11" cy="11" r="7.5" class="donut-base"/><path d="M11 3.5 A7.5 7.5 0 0 1 18.5 11 L11 11 Z" class="donut-slice"/></svg>`,
    patterns: `<svg viewBox="0 0 30 22" aria-hidden="true"><rect x="2" y="12" width="4" height="7"/><rect x="8" y="9" width="4" height="10"/><rect x="14" y="13" width="4" height="6"/><rect x="20" y="7" width="4" height="12"/><rect x="26" y="10" width="3" height="9"/></svg>`,
};

function openTrendsCatalog() {
    const catalog = state.trendsData?.catalog || [];
    openDialog(
        "Add a chart",
        `<p class="tiny">First — what kind of chart?</p><div class="trends-catalog">${catalog
            .map(
                (entry) =>
                    `<button type="button" class="trends-catalog-row" data-action="trends-catalog-shape" data-shape="${escapeHtml(entry.shape)}"><span class="trends-glyph">${TRENDS_SHAPE_GLYPHS[entry.shape] || ""}</span><span class="trends-catalog-text"><strong>${escapeHtml(entry.label)}</strong><small>${escapeHtml(entry.blurb)}</small></span><span class="trends-chev">›</span></button>`,
            )
            .join("")}</div>`,
    );
}

function openTrendsCatalogData(shape) {
    const entry = (state.trendsData?.catalog || []).find(
        (item) => item.shape === shape,
    );
    if (!entry) return;
    const existing = new Set(
        (state.trendsData?.layout?.cards || []).map((card) =>
            trendsCardKey(card),
        ),
    );
    openDialog(
        "Add a chart",
        `<p class="tiny">${escapeHtml(entry.label)} — showing what?</p><div class="trends-catalog">${entry.data
            .map((point) => {
                const onDashboard = existing.has(`${shape}:${point.key}`);
                return `<button type="button" class="trends-catalog-row" data-action="trends-catalog-add" data-shape="${escapeHtml(shape)}" data-data="${escapeHtml(point.key)}" ${onDashboard ? "disabled" : ""}><span class="trends-catalog-text"><strong>${escapeHtml(point.label)}</strong>${point.note ? `<small>${escapeHtml(point.note)}</small>` : ""}</span>${onDashboard ? `<span class="trends-have">On dashboard</span>` : `<span class="trends-chev">+</span>`}</button>`;
            })
            .join(
                "",
            )}</div><div class="auth-actions"><button class="button button-quiet" type="button" data-action="trends-catalog">Back</button></div>`,
    );
}

async function openTrendsDaySheet(date, metric) {
    const detail = await api(
        `/api/app/trends/day?date=${encodeURIComponent(date)}&metric=${encodeURIComponent(metric)}`,
    );
    let body = "";
    if (detail.kind === "weight") {
        body = detail.weight
            ? `<p class="trends-sheet-total">${detail.weight.entries.map((entry) => `${number(entry.value, 1)} ${escapeHtml(detail.weight.unit)} · ${escapeHtml(formatTime(entry.loggedAt))}`).join("<br />")}</p>`
            : `<p>No weigh-in recorded this day.</p>`;
    } else {
        const meals = (detail.meals || [])
            .map(
                (meal) =>
                    `<div class="trends-sheet-meal"><div class="trends-sheet-row"><strong>${escapeHtml(meal.description)}</strong><b>${number(meal.total)} ${escapeHtml(detail.unit)}</b></div><small>${escapeHtml(meal.mealType)} · ${escapeHtml(formatTime(meal.loggedAt))}</small>${(meal.items || []).map((item) => `<div class="trends-sheet-row trends-sheet-item"><span>${escapeHtml(item.name)}</span><span>${number(item.value)} ${escapeHtml(detail.unit)}</span></div>`).join("")}</div>`,
            )
            .join("");
        body = `<p class="trends-sheet-total">${escapeHtml(detail.label)}: <strong>${number(detail.total)} ${escapeHtml(detail.unit)}</strong>${detail.reference ? ` · ${escapeHtml(detail.reference.label)} ${number(detail.reference.value)} ${escapeHtml(detail.unit)} (${escapeHtml(detail.reference.source)})` : ""}</p>${meals || `<p class="tiny">Nothing itemized for this measure on this day.</p>`}<p class="trends-sheet-total">That day: ${number(detail.summary.calories)} kcal · ${number(detail.summary.proteinG)} g protein · ${number(detail.summary.mealCount)} meals · ${number(detail.summary.waterMl)} ml water</p>`;
    }
    openDialog(
        `${formatDate(date, { year: true })} — ${detail.kind === "weight" ? "Weight" : escapeHtml(detail.label)}`,
        `<div class="trends-sheet">${body}</div>`,
        `<div class="auth-actions trends-sheet-actions"><button class="button button-primary" type="button" data-action="trends-open-day" data-date="${escapeHtml(date)}">Open that day's log</button></div>`,
    );
}

/** A tapped summary bar (week or month) opens its days; each day row
 * then drills into the day sheet above. */
function openTrendsBucketSheet(cardKey, start) {
    const card = (state.trendsData?.cards || []).find(
        (item) => trendsCardKey(item) === cardKey,
    );
    const bucket = card?.chart?.days?.find(
        (day) => day.date === start && day.bucket,
    );
    if (!bucket) return;
    const unit = card.chart.unit;
    const rows = (bucket.days || [])
        .map(
            (day) =>
                `<button type="button" class="trends-sheet-row trends-food-row" data-action="trends-drill-day" data-date="${escapeHtml(day.date)}" data-metric="${escapeHtml(card.chart.metric)}"><span><strong>${escapeHtml(formatDate(day.date, { year: true }))}</strong></span><b>${day.value == null ? "—" : `${number(day.value)} ${escapeHtml(unit)}`}</b></button>`,
        )
        .join("");
    openDialog(
        `${formatDate(bucket.date, { year: true })} – ${formatDate(bucket.endDate || bucket.date, { year: true })}`,
        `<div class="trends-sheet"><p class="trends-sheet-total">${escapeHtml(card.title)}: <strong>${bucket.value == null ? "—" : `${number(bucket.value)} ${escapeHtml(unit)}`}</strong> a day across the days logged in this ${bucket.bucket}</p>${rows}</div>`,
    );
}

async function openTrendsContributors(metric) {
    const data = state.trendsData;
    if (!data) return;
    const result = await api(
        `/api/app/trends/contributors?metric=${encodeURIComponent(metric)}&start=${data.startDate}&end=${data.endDate}`,
    );
    const rows = (result.foods || [])
        .map(
            (food) =>
                `<button type="button" class="trends-sheet-row trends-food-row" data-action="trends-open-day" data-date="${escapeHtml(food.lastDate)}"><span><strong>${escapeHtml(food.name)}</strong><small>Most recently ${escapeHtml(formatDate(food.lastDate))}</small></span><b>${number(food.value)} ${escapeHtml(result.unit)}</b></button>`,
        )
        .join("");
    openDialog(
        `Where your ${result.label.toLowerCase()} came from`,
        `<div class="trends-sheet">${rows || `<p class="tiny">No itemized foods carry this measure in the period.</p>`}</div>`,
    );
}

function openTrendsWeekdaySheet(cardKey, dow) {
    const card = (state.trendsData?.cards || []).find(
        (item) => trendsCardKey(item) === cardKey,
    );
    const day = card?.chart?.days?.find((item) => item.dow === Number(dow));
    if (!day) return;
    const rows = (day.dates || [])
        .map(
            (entry) =>
                `<button type="button" class="trends-sheet-row trends-food-row" data-action="trends-open-day" data-date="${escapeHtml(entry.date)}"><span><strong>${escapeHtml(formatDate(entry.date, { year: true }))}</strong></span><b>${number(entry.value)} kcal</b></button>`,
        )
        .join("");
    openDialog(
        `Recent ${day.label}s`,
        `<div class="trends-sheet">${rows || `<p class="tiny">No logged ${day.label}s in this period yet.</p>`}</div>`,
    );
}
// TRENDS-END

async function renderFoods() {
    setLoading("Loading saved foods…");
    const data = await api("/api/app/foods");
    const rows = (data.foods || [])
        .map((food) => {
            const snapshot = food.food || {};
            const portion = foodPortion(snapshot, food.defaultPortionId);
            const meta = [
                food.food?.brand || food.food?.name || "",
                portion?.label || "Choose portion when logging",
                `Used ${number(food.useCount)}×`,
            ]
                .filter(Boolean)
                .join(" · ");
            return `<div class="food-row" data-food-label="${escapeHtml(food.label.toLowerCase())}"><div><strong>${escapeHtml(food.label)}</strong><small>${sourceBadge(food.provider || snapshot.provider)} ${escapeHtml(meta)}</small></div><button class="button button-quiet button-small" type="button" data-action="delete-saved-food" data-id="${escapeHtml(food.id)}">Remove</button></div>`;
        })
        .join("");
    content.innerHTML = `<div class="operate-view foods-view">${progressHubTabsMarkup("foods")}<div class="page-heading"><div><h2>Saved foods</h2><p>${data.total} saved${data.limit ? ` of ${data.limit}` : ""}</p></div><div class="auth-actions"><button class="button button-primary button-small" type="button" data-action="manage-saved-foods">+ Save food</button></div></div><section class="panel"><input class="input" id="food-filter" type="search" placeholder="Filter saved foods" aria-label="Filter saved foods" /><div id="food-list" class="spacer-top">${rows ? `<div class="food-items">${rows}</div>` : `<div class="empty-state"><div><h3>No saved foods yet</h3><p>Save a verified food for one-tap reuse when logging.</p></div></div>`}</div></section></div>`;
}

async function planningData() {
    const start = shiftDate(
        state.date,
        -((new Date(`${state.date}T12:00:00Z`).getUTCDay() + 6) % 7),
    );
    return api(`/api/app/planning?start=${start}&end=${shiftDate(start, 6)}`);
}

// Recipes library sorting (cross-work slice 2, Michael's approved
// flow): the filter row's Sort select drives a REAL reorder of the
// library data the client already receives — Most cooked reads
// times_logged, Recently made reads last_logged_at, Newest reads
// created_at (added to the recipe list payload for this slice), and
// A–Z reads the title. Ties fall through to the next signal, then to
// the title, so every order is deterministic. The selection is
// session view state, persisted like shopping mode.
const RECIPE_SORT_STORAGE_KEY = "munch-recipe-sort";
const RECIPE_SORTS = [
    { value: "most-cooked", label: "Most cooked" },
    { value: "recently-made", label: "Recently made" },
    { value: "newest", label: "Newest" },
    { value: "a-z", label: "A–Z" },
];

function readRecipeSortPreference() {
    try {
        const value = sessionStorage.getItem(RECIPE_SORT_STORAGE_KEY);
        return RECIPE_SORTS.some((sort) => sort.value === value)
            ? value
            : "most-cooked";
    } catch {
        return "most-cooked";
    }
}

function writeRecipeSortPreference(value) {
    try {
        sessionStorage.setItem(RECIPE_SORT_STORAGE_KEY, value);
    } catch {
        // Storage unavailable (private WebView): state.recipeSort
        // still holds the choice for this page session.
    }
}

function recipeSortTimestamp(value) {
    const time = value ? Date.parse(value) : NaN;
    return Number.isNaN(time) ? 0 : time;
}

function sortRecipes(recipes, sort) {
    const byTitle = (a, b) => a.name.localeCompare(b.name);
    const byTimesLogged = (a, b) =>
        (Number(b.times_logged) || 0) - (Number(a.times_logged) || 0);
    const byLastLogged = (a, b) =>
        recipeSortTimestamp(b.last_logged_at) -
        recipeSortTimestamp(a.last_logged_at);
    const sorted = [...recipes];
    if (sort === "recently-made") {
        sorted.sort(
            (a, b) =>
                byLastLogged(a, b) || byTimesLogged(a, b) || byTitle(a, b),
        );
    } else if (sort === "newest") {
        sorted.sort(
            (a, b) =>
                recipeSortTimestamp(b.created_at) -
                    recipeSortTimestamp(a.created_at) || byTitle(a, b),
        );
    } else if (sort === "a-z") {
        sorted.sort(byTitle);
    } else {
        sorted.sort(
            (a, b) =>
                byTimesLogged(a, b) || byLastLogged(a, b) || byTitle(a, b),
        );
    }
    return sorted;
}

function visibleRecipes(recipes, query, sort) {
    const needle = (query || "").trim().toLowerCase();
    const filtered = needle
        ? recipes.filter((recipe) => recipe.name.toLowerCase().includes(needle))
        : [...recipes];
    return sortRecipes(filtered, sort);
}

// One library card (cross-work slice 2): the actions are the divided
// View · Log · Plan strip from the approved v6 board — three equal
// segments in one bordered bar, each a real button on the existing
// handlers. "Add to grocery list" leaves the card here (groceries
// become flow-driven by a later slice); the recipe DETAIL view keeps
// its own add-to-grocery action untouched. Feature toggles (T7): the
// Plan segment hides with Meal Plan off, exactly as the old
// Add-to-plan button did.
function recipeCardHtml(recipe) {
    const planSegment = featureFlags().plan
        ? `<button class="button button-secondary button-small" type="button" data-action="plan-recipe" data-id="${escapeHtml(recipe.recipe_id)}">Plan</button>`
        : "";
    const lastCooked = recipe.last_logged_at
        ? ` · last cooked ${escapeHtml(formatDate(String(recipe.last_logged_at).slice(0, 10)))}`
        : "";
    return `<section class="panel recipe-panel" data-recipe-name="${escapeHtml(recipe.name.toLowerCase())}"><span class="source-chip ${recipe.ownership === "household" ? "source-saved" : "source-usda"}">${escapeHtml(recipe.ownership)}</span><h3 class="recipe-title">${escapeHtml(recipe.name)}</h3><p class="recipe-meta">${number(recipe.servings, 1)} servings · ${escapeHtml(recipe.nutrition_status)} nutrition · per serving: <strong>${number(recipe.nutrition_per_serving?.calories)} kcal · P ${number(recipe.nutrition_per_serving?.protein_g, 1)}g · C ${number(recipe.nutrition_per_serving?.carbs_g, 1)}g · F ${number(recipe.nutrition_per_serving?.fat_g, 1)}g</strong> · Scheduled ${number(recipe.times_scheduled)} times · logged ${number(recipe.times_logged)} times${lastCooked}</p><div class="auth-actions recipe-panel-actions"><button class="button button-secondary button-small" type="button" data-action="view-recipe" data-id="${escapeHtml(recipe.recipe_id)}">View</button><button class="button button-secondary button-small" type="button" data-action="log-recipe" data-id="${escapeHtml(recipe.recipe_id)}" data-revision="${escapeHtml(recipe.revision_id || "")}">Log</button>${planSegment}</div></section>`;
}

function recipeCardsHtml() {
    return visibleRecipes(
        state.recipeLibrary,
        state.recipeQuery,
        state.recipeSort,
    )
        .map((recipe) => recipeCardHtml(recipe))
        .join("");
}

// Search and sort re-render ONLY the card list: the filter inputs
// live outside #recipe-grid, so typing never loses focus and the
// pair always compose (the query filters the sorted list).
function refreshRecipeGrid() {
    const grid = document.getElementById("recipe-grid");
    if (grid) grid.innerHTML = recipeCardsHtml();
}

async function renderRecipes() {
    setLoading("Loading recipes…");
    const data = await planningData();
    state.recipeLibrary = data.recipes;
    state.recipeSort = readRecipeSortPreference();
    const canCreate = Boolean(
        state.bootstrap?.capabilities?.recipeWrite ||
        state.bootstrap?.capabilities?.householdRecipeWrite,
    );
    const importButton = canCreate
        ? '<button class="button button-primary button-small" data-action="import-recipe-url">Import recipe from website</button>'
        : "";
    // Cross-work slice 3: the Photo door sits beside Import — a
    // photo/screenshot of a recipe is read into the same
    // import-review dialog. Direction-C secondary at the 31px anchor
    // (design authority §4; .recipe-photo-door in app-overrides.css).
    const photoButton = canCreate
        ? '<button class="button button-secondary button-small recipe-photo-door" data-action="import-recipe-photo">Photo</button>'
        : "";
    const createButton = canCreate
        ? '<button class="button button-secondary button-small" data-action="create-recipe">Create recipe</button>'
        : "";
    // Consolidated create (Michael, Nov 11): ONE create entry —
    // planning is an opt-in inside the create form ("Also add to
    // plan"), not a second header button.
    const sortOptions = RECIPE_SORTS.map(
        (sort) =>
            `<option value="${sort.value}"${state.recipeSort === sort.value ? " selected" : ""}>${sort.label}</option>`,
    ).join("");
    // S6 slice 4 (Recipes fusion): the library renders in the tightened
    // mock's grammar — one hairline panel per recipe, the servings /
    // nutrition / usage facts merged into a single meta line (slice 2
    // adds the last-cooked date the payload already carried), and the
    // divided View · Log · Plan strip riding each card. No ad slot
    // exists on this surface: the app's only slot is on Today (final
    // ad law).
    content.innerHTML = `<div class="operate-view recipes-view">${kitchenHubTabsMarkup("recipes")}<div class="page-heading"><div><h2>Recipes</h2><p>${data.recipes.length} recipe${data.recipes.length === 1 ? "" : "s"}</p></div></div><div class="auth-actions recipe-actions">${importButton}${photoButton}${createButton}</div><div class="recipe-filter-row"><label class="field" for="recipe-filter"><span>Filter recipes</span><input class="input" id="recipe-filter" type="search" placeholder="Search by name" aria-label="Filter recipes" value="${escapeHtml(state.recipeQuery)}" /></label><label class="field" for="recipe-sort"><span>Sort</span><select class="select" id="recipe-sort" aria-label="Sort recipes">${sortOptions}</select></label></div><div class="recipe-list" id="recipe-grid">${data.recipes.length ? recipeCardsHtml() : `<div class="empty-state"><div><h3>No recipes yet</h3><p>Import a recipe from a website or photo, or create one manually.</p>${canCreate ? `<div class="auth-actions spacer-top">${importButton}${photoButton}${createButton}</div>` : ""}</div></div>`}</div></div>`;
}

function recipeIngredientFromFood(food, portionId) {
    const portion = foodPortion(food, portionId);
    if (!portion) throw new Error("Food has no usable portion");
    const candidateId = food.candidate_id;
    return {
        name: foodTitle(food),
        quantity: 1,
        unit: portion.label,
        preparation: "",
        optional: false,
        gramWeight: portion.gram_weight ?? undefined,
        nutrients: portion.nutrients || {},
        provider: food.provider,
        providerFoodId: food.provider_food_id,
        sourceType: food.provider,
        sourceUrl: food.source_url || undefined,
        confidence: food.confidence,
        sourceSnapshot: {
            resolution_layer: "food_search",
            candidate_id: candidateId,
            provider: food.provider,
            provider_food_id: food.provider_food_id,
            selected_portion_id: portion.id,
            selected_portion_label: portion.label,
            selected_quantity: 1,
            nutrition_snapshot: portion.nutrients,
        },
    };
}

function recipeIngredientFromRecord(ingredient) {
    return {
        name: ingredient.name,
        quantity: ingredient.quantity ?? undefined,
        unit: ingredient.unit || "",
        preparation: ingredient.preparation || "",
        optional: Boolean(ingredient.optional),
        gramWeight: ingredient.gram_weight ?? undefined,
        nutrients: ingredient.nutrients || {},
        provider: ingredient.provider || undefined,
        providerFoodId: ingredient.provider_food_id || undefined,
        sourceType: ingredient.source_type || "user_supplied",
        sourceUrl: ingredient.source_url || undefined,
        confidence: ingredient.confidence ?? undefined,
        sourceSnapshot: ingredient.source_snapshot || {},
    };
}

function recipeIngredientFromRecent(recent) {
    const quantity = recentQuantity(recent);
    const nutrients = scaleRecentNutrients(recent.nutrients, quantity);
    return {
        name: recent.name,
        quantity,
        unit: recent.portionLabel || "serving",
        preparation: "",
        optional: false,
        gramWeight: undefined,
        nutrients,
        provider: recent.provider || undefined,
        providerFoodId: recent.providerFoodId || undefined,
        sourceType: "past_meal",
        sourceUrl: undefined,
        confidence: recent.confidence ?? undefined,
        sourceSnapshot: {
            resolution_layer: "personal_history",
            meal_id: recent.mealId,
            item_id: recent.itemId,
            selected_quantity: quantity,
            nutrition_snapshot: { ...nutrients },
        },
    };
}

function recipePlanSectionMarkup(planEnabled) {
    // Consolidated create (Michael, Nov 11): planning rides the one
    // create form behind an "Also add to plan" opt-in instead of a
    // separate compose form. Until the box is checked the fields
    // render hidden and disabled, so a plain create never trips
    // their required validation and never sends plan data.
    // Feature toggles (T7): the grocery step hides when Groceries
    // is off — the plan fields stay, and the submit sends an empty
    // grocery list.
    const groceriesOn = featureFlags().groceries;
    const groceryBlock = groceriesOn
        ? `<div class="panel-title spacer-top"><div><h3>Explicit grocery items</h3><span>Munch does not infer pantry inventory.</span></div><button class="button button-secondary button-small" type="button" data-action="add-recipe-grocery">Add grocery item</button></div><div id="recipe-compose-groceries"></div>`
        : "";
    const summary = groceriesOn
        ? "Save the recipe, schedule it, and add only the groceries you explicitly still need."
        : "Save the recipe and schedule it.";
    const disabled = planEnabled ? "" : " disabled";
    return `<section class="recipe-editor-section"><label class="checkbox-row"><input type="checkbox" name="add_to_plan" data-recipe-plan-toggle${planEnabled ? " checked" : ""} /><span>Also add to plan</span></label><div data-recipe-plan-fields${planEnabled ? "" : " hidden"}><div class="panel-title"><div><h3>Plan this recipe</h3><span>${summary}</span></div></div><div class="meal-composer-grid"><label class="field"><span>Planned date</span><input name="planned_date" type="date" value="${escapeHtml(state.date)}" required${disabled} /></label><label class="field"><span>Meal slot</span><select name="meal_slot"${disabled}><option value="breakfast">Breakfast</option><option value="lunch">Lunch</option><option value="dinner" selected>Dinner</option><option value="snack">Snack</option></select></label><label class="field"><span>Servings planned</span><input name="planned_servings" type="number" min="0.01" step="0.01" value="1" required${disabled} /></label></div><label class="field"><span>Planning note</span><input name="note" maxlength="500" placeholder="Optional note for this planned meal"${disabled} /></label>${groceryBlock}</div></section>`;
}

function recipePlanSubmitLabel(form, planOn) {
    if (planOn)
        return featureFlags().groceries
            ? "Save, plan, and add groceries"
            : "Save and plan";
    return form.querySelector('input[name="source_type"]')?.value === "imported"
        ? "Save imported recipe"
        : "Create recipe";
}

function syncRecipePlanSection(form) {
    const toggle = form?.querySelector("[data-recipe-plan-toggle]");
    const fields = form?.querySelector("[data-recipe-plan-fields]");
    if (!toggle || !fields) return;
    const planOn = toggle.checked;
    fields.hidden = !planOn;
    fields
        .querySelectorAll("input, select, textarea, button")
        .forEach((control) => {
            control.disabled = !planOn;
        });
    const submit = form.querySelector("button[type='submit']");
    if (submit) submit.textContent = recipePlanSubmitLabel(form, planOn);
}

function recipeFormMarkup(mode, recipe = null, options = {}) {
    const editing = mode === "edit";
    const formId = editing ? "recipe-edit-form" : "recipe-create-form";
    // Consolidated create (Michael, Nov 11): there is no compose
    // mode anymore. The create form carries the plan section as an
    // opt-in, shown only while the Meal Plan module is on; the
    // compose entry point pre-checks the box via options.planEnabled.
    const planSectionOn = !editing && featureFlags().plan;
    const planEnabled = planSectionOn && Boolean(options.planEnabled);
    const scopeOptions = editing
        ? '<input type="hidden" name="scope" value="personal" />'
        : `<label class="field"><span>Save to</span><select name="scope">${state.bootstrap?.capabilities?.recipeWrite !== false ? '<option value="personal">Personal recipes</option>' : ""}${state.bootstrap?.capabilities?.householdRecipeWrite ? '<option value="household">Household recipes</option>' : ""}</select></label>`;
    const sourceType =
        recipe?.source?.type || recipe?.source_type || "user_entered";
    const sourceTitle = recipe?.source?.title || recipe?.source_title || "";
    const sourceUrl = recipe?.source?.url || recipe?.source_url || "";
    const imported = sourceType === "imported";
    const sourceTypeField = imported
        ? `<input type="hidden" name="source_type" value="imported" />`
        : `<label class="field"><span>Source type</span><select name="source_type"><option value="user_entered" ${sourceType === "user_entered" ? "selected" : ""}>User entered</option><option value="chatgpt_generated" ${sourceType === "chatgpt_generated" ? "selected" : ""}>ChatGPT generated</option><option value="imported" ${sourceType === "imported" ? "selected" : ""}>Imported</option></select></label>`;
    const sourceUrlField = imported
        ? `<input type="hidden" name="source_url" value="${escapeHtml(sourceUrl)}" />`
        : editing && sourceUrl
          ? `<label class="field"><span>Source URL</span><input name="source_url" type="url" maxlength="2000" value="${escapeHtml(sourceUrl)}" placeholder="https://…" /></label>`
          : "";
    const submitLabel = editing
        ? "Save new revision"
        : planEnabled
          ? featureFlags().groceries
              ? "Save, plan, and add groceries"
              : "Save and plan"
          : imported
            ? "Save imported recipe"
            : "Create recipe";
    // Unit logging (2026-11-13): optional set yields, one slot per
    // measure family. Empty amount = no set yield (Amount logging
    // then runs on the labeled ingredient estimate).
    const yieldUnitOptions = (units, selected) =>
        units
            .map(
                (unit) =>
                    `<option value="${unit}"${unit === selected ? " selected" : ""}>${unit}</option>`,
            )
            .join("");
    const yieldFields = `<div class="meal-composer-grid"><div class="field"><span>Total yield — volume (optional)</span><div class="yield-edit-row"><input name="yield_volume_quantity" type="number" min="0" step="any" value="${escapeHtml(recipe?.yields?.volume?.quantity ?? "")}" /><select name="yield_volume_unit">${yieldUnitOptions(YIELD_VOLUME_UNITS, recipe?.yields?.volume?.unit || "cup")}</select></div></div><div class="field"><span>Total yield — weight (optional)</span><div class="yield-edit-row"><input name="yield_weight_quantity" type="number" min="0" step="any" value="${escapeHtml(recipe?.yields?.weight?.quantity ?? "")}" /><select name="yield_weight_unit">${yieldUnitOptions(YIELD_WEIGHT_UNITS, recipe?.yields?.weight?.unit || "g")}</select></div></div></div>`;
    return `<form id="${formId}" class="auth-form"${editing ? ` data-id="${escapeHtml(recipe.id)}" data-version="${escapeHtml(recipe.version)}"` : ""}><div class="meal-composer-grid"><label class="field"><span>Recipe name</span><input name="name" value="${escapeHtml(recipe?.name || "")}" maxlength="200" required /></label><label class="field"><span>Servings</span><input name="servings" type="number" min="0.01" step="0.01" value="${escapeHtml(recipe?.servings ?? 2)}" required /></label></div>${yieldFields}${scopeOptions}<label class="field"><span>Description</span><textarea name="description" rows="2" maxlength="2000" placeholder="What is this recipe for?">${escapeHtml(recipe?.description || "")}</textarea></label><div class="meal-composer-grid"><label class="field"><span>Prep time (minutes)</span><input name="preparation_minutes" type="number" min="0" step="1" value="${escapeHtml(recipe?.preparation_minutes ?? "")}" /></label><label class="field"><span>Cook time (minutes)</span><input name="cooking_minutes" type="number" min="0" step="1" value="${escapeHtml(recipe?.cooking_minutes ?? "")}" /></label></div><section class="recipe-editor-section"><div class="panel-title"><div><h3>Ingredients</h3><span>Search verified foods or add your own.</span></div><button class="button button-secondary button-small" type="button" data-action="add-recipe-ingredient">Add ingredient</button></div><div class="meal-composer-search"><div class="meal-composer-search-row"><input class="input" id="recipe-food-search" type="search" placeholder="Search oats, yogurt, chicken…" autocomplete="off" /><span class="tiny">Food search facts are stored with this revision.</span></div><div id="recipe-food-results" class="meal-food-results"></div></div><div id="recipe-ingredients" class="meal-selected-items"></div></section><label class="field"><span>Instructions</span><textarea name="instructions" rows="6" maxlength="20000" placeholder="One step per line" required>${escapeHtml(recipe?.instructions?.join("\n") || "")}</textarea><small class="tiny">Put each instruction on its own line.</small></label><div class="meal-composer-grid"><label class="field"><span>Source title</span><input name="source_title" maxlength="500" value="${escapeHtml(sourceTitle)}" placeholder="Optional cookbook, site, or note" /></label>${sourceTypeField}</div>${sourceUrlField}${planSectionOn ? recipePlanSectionMarkup(planEnabled) : ""}<button class="button button-primary" type="submit">${submitLabel}</button></form>`;
}

function renderRecipeIngredients() {
    const root = document.getElementById("recipe-ingredients");
    if (!root) return;
    if (recipeComposer.ingredients.length === 0) {
        root.innerHTML = `<div class="empty-state"><div><strong>No ingredients yet.</strong><p>Search for a food or add a manual ingredient.</p></div></div>`;
        return;
    }
    root.innerHTML = recipeComposer.ingredients
        .map((ingredient, index) => {
            const nutrients = ingredient.nutrients || {};
            return `<article class="meal-composer-item recipe-ingredient-editor" data-recipe-ingredient-index="${index}"><div class="meal-composer-item-head"><div><strong>${escapeHtml(ingredient.name || "New ingredient")}</strong><small>${sourceBadge(ingredient.sourceType || "user_supplied")} ${ingredient.provider ? escapeHtml(ingredient.provider) : "Nutrition can be entered below"}</small></div><button class="button button-quiet button-small" type="button" data-action="remove-recipe-ingredient" data-index="${index}">Remove</button></div><div class="meal-composer-grid"><label class="field"><span>Name</span><input data-recipe-field="name" value="${escapeHtml(ingredient.name || "")}" maxlength="300" required /></label><label class="field"><span>Quantity</span><input data-recipe-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(ingredient.quantity ?? "")}" /></label><label class="field"><span>Unit</span><input data-recipe-field="unit" maxlength="80" value="${escapeHtml(ingredient.unit || "")}" placeholder="cup, gram, serving…" /></label><label class="field"><span>Preparation</span><input data-recipe-field="preparation" maxlength="200" value="${escapeHtml(ingredient.preparation || "")}" placeholder="chopped, warmed…" /></label></div><label class="checkbox-row"><input data-recipe-field="optional" type="checkbox" ${ingredient.optional ? "checked" : ""} /> Optional ingredient</label><div class="meal-composer-nutrients">${recipeNutrientFields.map((key) => `<label class="field"><span>${escapeHtml(key.replace("_g", " (g)").replace("sodium_mg", "sodium (mg)"))}</span><input data-recipe-field="${key}" type="number" min="0" step="0.1" value="${escapeHtml(nutrients[key] ?? "")}" /></label>`).join("")}</div></article>`;
        })
        .join("");
}

function renderRecipeComposeGroceries() {
    const root = document.getElementById("recipe-compose-groceries");
    if (!root) return;
    if (recipeCompose.groceryItems.length === 0) {
        root.innerHTML = `<div class="empty-state"><div><strong>No grocery items added.</strong><p>Add only ingredients you explicitly still need.</p></div></div>`;
        return;
    }
    root.innerHTML = recipeCompose.groceryItems
        .map(
            (item, index) =>
                `<article class="meal-composer-item" data-recipe-grocery-index="${index}"><div class="meal-composer-item-head"><div><strong>${escapeHtml(item.name || "New grocery item")}</strong><small>Added only to the selected planning scope</small></div><button class="button button-quiet button-small" type="button" data-action="remove-recipe-grocery" data-index="${index}">Remove</button></div><div class="meal-composer-grid"><label class="field"><span>Name</span><input data-recipe-grocery-field="name" value="${escapeHtml(item.name || "")}" maxlength="300" required /></label><label class="field"><span>Quantity</span><input data-recipe-grocery-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity ?? "")}" /></label><label class="field"><span>Unit</span><input data-recipe-grocery-field="unit" maxlength="80" value="${escapeHtml(item.unit || "")}" placeholder="bunch, can, oz…" /></label><label class="field"><span>Note</span><input data-recipe-grocery-field="note" maxlength="500" value="${escapeHtml(item.note || "")}" placeholder="Optional" /></label></div></article>`,
        )
        .join("");
}

function syncRecipeComposeGroceriesFromDom() {
    const root = document.getElementById("recipe-compose-groceries");
    if (!root) return;
    root.querySelectorAll("[data-recipe-grocery-index]").forEach((row) => {
        const index = Number(row.dataset.recipeGroceryIndex);
        const item = recipeCompose.groceryItems[index];
        if (!item) return;
        const field = (name) =>
            row.querySelector(`[data-recipe-grocery-field="${name}"]`);
        const quantityValue = field("quantity")?.value;
        const quantity =
            quantityValue === "" || quantityValue == null
                ? undefined
                : Number(quantityValue);
        item.name = field("name")?.value || "";
        item.quantity = Number.isFinite(quantity) ? quantity : undefined;
        item.unit = field("unit")?.value || "";
        item.note = field("note")?.value || "";
    });
}

function recipeGroceryItemsPayload() {
    syncRecipeComposeGroceriesFromDom();
    return recipeCompose.groceryItems
        .filter((item) => item.name.trim())
        .map((item) => ({
            name: item.name,
            quantity: item.quantity,
            unit: item.unit || undefined,
            note: item.note || undefined,
        }));
}

function renderRecipeSearchResults(data) {
    const root = document.getElementById("recipe-food-results");
    if (!root) return;
    recipeComposer.options.clear();
    const sections = [];
    if (data.candidates?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Verified foods</h4>${data.candidates
                .map((candidate, index) => {
                    const key = `candidate:${index}`;
                    recipeComposer.options.set(key, {
                        kind: "candidate",
                        candidateId: candidate.candidate_id,
                    });
                    return `<button class="meal-search-result" type="button" data-action="select-recipe-food-option" data-key="${key}"><span><strong>${escapeHtml([candidate.brand, candidate.name].filter(Boolean).join(" — ") || candidate.name)}</strong><small>${sourceBadge(candidate.provider)} ${escapeHtml(candidate.default_portion?.label || "Details available after selection")}</small></span><span>${candidate.default_portion?.calories == null ? "" : `${number(candidate.default_portion.calories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.savedFoods?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Saved foods</h4>${data.savedFoods
                .map((saved, index) => {
                    const key = `saved:${index}`;
                    recipeComposer.options.set(key, {
                        kind: "food",
                        food: saved.food,
                        portionId: saved.defaultPortionId,
                    });
                    return `<button class="meal-search-result" type="button" data-action="select-recipe-food-option" data-key="${key}"><span><strong>${escapeHtml(saved.label)}</strong><small>${sourceBadge(saved.food.provider)} ${escapeHtml(saved.food.name || "Saved food")}</small></span><span>${number(foodPortion(saved.food, saved.defaultPortionId)?.nutrients?.calories)} kcal</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.recentMealItems?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Recent foods</h4>${data.recentMealItems
                .map((recent, index) => {
                    const key = `recent:${index}`;
                    recipeComposer.options.set(key, { kind: "recent", recent });
                    return `<button class="meal-search-result" type="button" data-action="select-recipe-food-option" data-key="${key}"><span><strong>${escapeHtml(recent.name)}</strong><small>${sourceBadge("past_meal")} ${escapeHtml(recentPortionSummary(recent))}</small></span><span>${recent.nutrients?.calories == null ? "" : `${number(recent.nutrients.calories * recentQuantity(recent))} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    root.innerHTML =
        sections.join("") ||
        `<p class="tiny">No matches yet. Try a food name or add a manual ingredient.</p>`;
}

async function searchRecipeFoods(query) {
    const root = document.getElementById("recipe-food-results");
    if (!root) return;
    const { seq, controller } = beginSurfaceSearch(recipeComposer);
    root.innerHTML = `<p class="tiny">Searching verified foods and personal history…</p>`;
    try {
        const data = await api(
            `/api/app/food-search?query=${encodeURIComponent(query)}&limit=8`,
            { keepPrevious: true, signal: controller.signal },
        );
        if (
            !isCurrentSurfaceSearch(
                recipeComposer,
                seq,
                "recipe-food-search",
                query,
            )
        ) {
            return;
        }
        renderRecipeSearchResults(data);
    } catch (error) {
        if (error?.name === "AbortError" || seq !== recipeComposer.searchSeq)
            return;
        root.innerHTML = `<p class="tiny">${escapeHtml(error.message || "Food search failed")}</p>`;
    }
}

async function selectRecipeFoodOption(key) {
    syncRecipeComposerFromDom();
    const option = recipeComposer.options.get(key);
    if (!option) return;
    if (option.kind === "candidate") {
        const data = await api(
            `/api/app/food-details?candidate_id=${encodeURIComponent(option.candidateId)}`,
            { keepPrevious: true },
        );
        if (!data.food) throw new Error("Food details are no longer available");
        recipeComposer.ingredients.push(
            recipeIngredientFromFood(data.food, data.food.portions?.[0]?.id),
        );
    } else if (option.kind === "food") {
        recipeComposer.ingredients.push(
            recipeIngredientFromFood(option.food, option.portionId),
        );
    } else {
        recipeComposer.ingredients.push(
            recipeIngredientFromRecent(option.recent),
        );
    }
    renderRecipeIngredients();
}

/**
 * Food-picked recipe ingredients carry a portion snapshot: the
 * nutrients the ingredient's values were last scaled for
 * (`nutrition_snapshot`) and the quantity they correspond to
 * (`selected_quantity`; 1 at pick time). When the quantity changes,
 * the nutrients must follow the snapshot — snapshot × (new quantity /
 * selected_quantity) — or the recipe silently counts the old quantity
 * (a picked food bumped from 1 to 12 slices counted one slice).
 * Manual ingredients have no portion snapshot: their typed nutrients
 * are the line total and never rescale. The snapshot pair is updated
 * to the new quantity so the next change rescales from the right
 * base, and the scaled values are written back into the row's inputs
 * so what the user sees is what saves. Returns true when the
 * ingredient's nutrients were rescaled from the snapshot.
 */
function rescaleRecipeIngredientFromSnapshot(ingredient, quantity, field) {
    const snapshot = ingredient.sourceSnapshot;
    const base = snapshot?.nutrition_snapshot;
    if (!base || typeof base !== "object") return false;
    const baseQuantity = Number(snapshot.selected_quantity);
    if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) return false;
    if (
        typeof quantity !== "number" ||
        !Number.isFinite(quantity) ||
        quantity <= 0
    )
        return false;
    if (quantity === baseQuantity) return false;
    const factor = quantity / baseQuantity;
    const nutrients = {};
    for (const key of recipeNutrientFields) {
        const value = base[key];
        if (typeof value === "number" && Number.isFinite(value)) {
            nutrients[key] = Math.round(value * factor * 10) / 10;
        }
    }
    if (Object.keys(nutrients).length === 0) return false;
    ingredient.nutrients = nutrients;
    snapshot.nutrition_snapshot = { ...nutrients };
    snapshot.selected_quantity = quantity;
    if (field) {
        for (const key of recipeNutrientFields) {
            const input = field(key);
            if (input) input.value = nutrients[key] ?? "";
        }
    }
    return true;
}

function syncRecipeComposerFromDom() {
    const root = document.getElementById("recipe-ingredients");
    if (!root) return;
    root.querySelectorAll("[data-recipe-ingredient-index]").forEach((row) => {
        const index = Number(row.dataset.recipeIngredientIndex);
        const ingredient = recipeComposer.ingredients[index];
        if (!ingredient) return;
        const field = (name) =>
            row.querySelector(`[data-recipe-field="${name}"]`);
        const numeric = (name) => {
            const value = field(name)?.value;
            if (value === "" || value == null) return undefined;
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : undefined;
        };
        ingredient.name = field("name")?.value || "";
        ingredient.quantity = numeric("quantity");
        ingredient.unit = field("unit")?.value || "";
        ingredient.preparation = field("preparation")?.value || "";
        ingredient.optional = Boolean(field("optional")?.checked);
        ingredient.gramWeight = numeric("gram_weight");
        // A quantity change on a food-picked ingredient rescales its
        // nutrients from the portion snapshot; anything else (manual
        // ingredients, unchanged quantity) keeps the typed values.
        if (
            !rescaleRecipeIngredientFromSnapshot(
                ingredient,
                ingredient.quantity,
                field,
            )
        ) {
            ingredient.nutrients = Object.fromEntries(
                recipeNutrientFields
                    .map((key) => [key, numeric(key)])
                    .filter(([, value]) => value !== undefined),
            );
        }
    });
}

function recipeYieldFromValues(values, prefix) {
    const quantity = values[`${prefix}_quantity`];
    if (quantity === "" || quantity == null) return undefined;
    const parsed = Number(quantity);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    return { quantity: parsed, unit: values[`${prefix}_unit`] || undefined };
}

function recipePayloadFromForm(values) {
    syncRecipeComposerFromDom();
    const instructions = String(values.instructions || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return {
        name: values.name,
        servings: Number(values.servings),
        yield_volume: recipeYieldFromValues(values, "yield_volume"),
        yield_weight: recipeYieldFromValues(values, "yield_weight"),
        description: values.description || undefined,
        instructions,
        preparation_minutes:
            values.preparation_minutes === ""
                ? undefined
                : Number(values.preparation_minutes),
        cooking_minutes:
            values.cooking_minutes === ""
                ? undefined
                : Number(values.cooking_minutes),
        source_type: values.source_type,
        source_title: values.source_title || undefined,
        source_url: values.source_url || undefined,
        ingredients: recipeComposer.ingredients.map((ingredient) => ({
            name: ingredient.name,
            quantity: ingredient.quantity,
            unit: ingredient.unit || undefined,
            preparation: ingredient.preparation || undefined,
            optional: ingredient.optional || undefined,
            gram_weight: ingredient.gramWeight,
            nutrients: ingredient.nutrients,
            provider: ingredient.provider,
            provider_food_id: ingredient.providerFoodId,
            source_type: ingredient.sourceType || "user_supplied",
            source_url: ingredient.sourceUrl,
            confidence: ingredient.confidence,
            source_snapshot: ingredient.sourceSnapshot,
        })),
    };
}

function stopRecipeImportProgress() {
    if (recipeImport.progressTimer) {
        window.clearTimeout(recipeImport.progressTimer);
        recipeImport.progressTimer = null;
    }
    if (recipeImport.controller) {
        recipeImport.controller.abort();
        recipeImport.controller = null;
    }
}

function updateRecipeImportProgress(index) {
    const root = document.getElementById("recipe-import-progress");
    if (!root) return;
    const stepIndex = Math.max(
        0,
        Math.min(index, recipeImportSteps.length - 1),
    );
    const step = recipeImportSteps[stepIndex];
    root.hidden = false;
    root.dataset.state = "loading";
    root.setAttribute("aria-busy", "true");
    root.querySelector("[data-import-progress-title]").textContent =
        `${step.label}…`;
    root.querySelector("[data-import-progress-detail]").textContent =
        step.detail;
    root.querySelectorAll("[data-import-step]").forEach((element) => {
        const elementIndex = Number(element.dataset.importStep);
        const state =
            elementIndex < stepIndex
                ? "complete"
                : elementIndex === stepIndex
                  ? "active"
                  : "pending";
        element.dataset.state = state;
        const marker = element.querySelector("[data-import-step-marker]");
        if (marker)
            marker.textContent =
                state === "complete" ? "✓" : `${elementIndex + 1}`;
    });
}

function startRecipeImportProgress() {
    stopRecipeImportProgress();
    updateRecipeImportProgress(0);
    const delays = [700, 1100, 1800, 1800];
    const advance = (index) => {
        if (index >= recipeImportSteps.length - 1) return;
        recipeImport.progressTimer = window.setTimeout(() => {
            updateRecipeImportProgress(index + 1);
            advance(index + 1);
        }, delays[index] || 1800);
    };
    advance(0);
}

function setRecipeImportProgressError(message) {
    stopRecipeImportProgress();
    const root = document.getElementById("recipe-import-progress");
    if (!root) return;
    root.hidden = false;
    root.dataset.state = "error";
    root.setAttribute("aria-busy", "false");
    root.querySelector("[data-import-progress-title]").textContent =
        "We could not import that page";
    root.querySelector("[data-import-progress-detail]").textContent =
        message || "Try another public recipe URL.";
    root.querySelectorAll("[data-import-step]").forEach((element) => {
        if (element.dataset.state === "active") element.dataset.state = "error";
    });
}

function recipeImportProgressMarkup() {
    return `<section id="recipe-import-progress" class="recipe-import-progress" hidden role="status" aria-live="polite" aria-busy="true"><div class="recipe-import-progress-heading"><span class="recipe-import-spinner" aria-hidden="true"></span><div><strong data-import-progress-title>Ready to check the page</strong><p data-import-progress-detail>Nothing is saved until you review and submit the recipe.</p></div></div><ol class="recipe-import-steps" aria-label="Recipe import progress">${recipeImportSteps.map((step, index) => `<li data-import-step="${index}" data-state="pending"><span data-import-step-marker aria-hidden="true">${index + 1}</span><span>${escapeHtml(step.label)}</span></li>`).join("")}</ol></section>`;
}

function recipeImportReviewMarkup(draft) {
    const review = draft.ingredient_review || [];
    const unresolved = review.filter(
        (item) =>
            item.resolution === "ambiguous" || item.resolution === "unresolved",
    );
    const resolved = review.filter(
        (item) =>
            item.resolution === "matched" || item.resolution === "assumed",
    );
    const warningMarkup = (draft.warnings || []).length
        ? `<div class="panel spacer-top"><strong>Review warnings</strong><ul class="food-items spacer-top">${draft.warnings.map((item) => `<li><span>${escapeHtml(item.message)}</span></li>`).join("")}</ul></div>`
        : "";
    const assumptionMarkup = (draft.assumptions || []).length
        ? `<div class="panel spacer-top"><strong>Assumptions applied automatically</strong><p class="tiny spacer-top">You can edit these below, but no ingredient-by-ingredient confirmation is required.</p><ul class="food-items spacer-top">${draft.assumptions.map((item) => `<li><span><strong>${escapeHtml(item.message)}</strong><small>${escapeHtml(item.raw_text)}</small></span></li>`).join("")}</ul></div>`
        : "";
    const unresolvedMarkup = unresolved.length
        ? `<div class="panel spacer-top"><strong>${unresolved.length} ingredient${unresolved.length === 1 ? "" : "s"} need${unresolved.length === 1 ? "s" : ""} review</strong><ul class="food-items spacer-top">${unresolved.map((item) => `<li><span><strong>${escapeHtml(item.raw_text)}</strong><small>${escapeHtml(item.resolution)} match · use the food search or edit the fields below</small></span></li>`).join("")}</ul></div>`
        : "";
    const nutrition = draft.nutrition?.per_serving || {};
    // Photo imports carry no source URL (the photo is transient and
    // never hosted): the source line names the photo instead of
    // linking to an address that does not exist.
    const sourceLine = draft.source.final_url
        ? `<a href="${escapeHtml(draft.source.final_url)}" target="_blank" rel="noreferrer">${escapeHtml(draft.source.final_url)}</a> · ${escapeHtml(draft.parser.strategy)} · ${resolved.length}/${review.length} ingredients resolved`
        : `Recipe photo · ${escapeHtml(draft.parser.strategy)} · ${resolved.length}/${review.length} ingredients resolved`;
    return `<div class="recipe-detail"><p>Preview only — nothing has been saved. Munch resolved what it could, applied reasonable assumptions, and left only materially uncertain ingredients for review.</p><p class="tiny">${sourceLine}</p><div class="meal-macros spacer-top"><span class="macro-chip">${number(nutrition.calories)} kcal/serving</span><span class="macro-chip">P ${number(nutrition.protein_g, 1)}g</span><span class="macro-chip">C ${number(nutrition.carbs_g, 1)}g</span><span class="macro-chip">F ${number(nutrition.fat_g, 1)}g</span></div>${warningMarkup}${assumptionMarkup}${unresolvedMarkup}</div>`;
}

function recipeFormRecordFromImport(draft) {
    return {
        name: draft.recipe.name,
        servings: draft.recipe.servings,
        description: draft.recipe.description,
        instructions: draft.recipe.instructions,
        preparation_minutes: draft.recipe.preparation_minutes,
        cooking_minutes: draft.recipe.cooking_minutes,
        source_type: draft.recipe.source_type,
        source_title: draft.recipe.source_title,
        source_url: draft.recipe.source_url,
    };
}

function recipeComposerIngredientFromImport(ingredient) {
    return {
        name: ingredient.name,
        quantity: ingredient.quantity,
        unit: ingredient.unit || "",
        preparation: ingredient.preparation || "",
        optional: Boolean(ingredient.optional),
        gramWeight: ingredient.gram_weight,
        nutrients: ingredient.nutrients || {},
        provider: ingredient.provider,
        providerFoodId: ingredient.provider_food_id,
        sourceType: ingredient.source_type || "user_supplied",
        sourceUrl: ingredient.source_url,
        confidence: ingredient.confidence,
        sourceSnapshot: ingredient.source_snapshot || {},
    };
}

function openRecipeImportReview(draft) {
    stopRecipeImportProgress();
    recipeImport.draft = draft;
    recipeComposer.ingredients = draft.recipe.ingredients.map(
        recipeComposerIngredientFromImport,
    );
    recipeComposer.options.clear();
    recipeCompose.groceryItems = [];
    openDialog(
        "Review imported recipe",
        `${recipeImportReviewMarkup(draft)}${recipeFormMarkup("create", recipeFormRecordFromImport(draft))}`,
    );
    renderRecipeIngredients();
    renderRecipeComposeGroceries();
    syncRecipePlanSection(document.getElementById("recipe-create-form"));
    window.clearTimeout(recipeComposer.searchTimer);
    searchRecipeFoods("");
}

function openRecipeImport() {
    stopRecipeImportProgress();
    recipeImport.draft = null;
    openDialog(
        "Import recipe from a website",
        `<form id="recipe-import-url-form" class="auth-form"><p>Paste a public HTTPS recipe page. Munch will check the page, parse the recipe, interpret the ingredient language, match nutrition sources, and show you an editable review before anything is saved.</p><p class="tiny">This is separate from <strong>Create recipe</strong>; you do not need to open the recipe editor first.</p><label class="field"><span>Recipe URL</span><input name="url" type="url" inputmode="url" maxlength="2000" placeholder="https://example.com/recipe" required /></label>${recipeImportProgressMarkup()}<button class="button button-primary" type="submit">Check recipe page</button></form>`,
    );
}

// Cross-work slice 3: photo recipe import. The dialog reuses the
// shared capture control (photo-capture.js — camera-first, library
// secondary, client downscale) exactly like the meal-photo dialog;
// the server read lands in the SAME import-review dialog as the URL
// importer (openRecipeImportReview), same fields, same save path.
function openRecipePhotoImport() {
    stopRecipeImportProgress();
    recipeImport.draft = null;
    openDialog(
        "Import recipe from a photo",
        `<div class="recipe-photo-capture">
            <p>Photograph a cookbook page, recipe card, or screenshot. Munch reads the recipe into an editable review before anything is saved, and the photo itself is processed transiently — it is never kept.</p>
            <div class="field">${photoCaptureMarkup({ inputId: "recipe-photo-file", label: "Recipe photo" })}</div>
            <p class="tiny recipe-photo-status" id="recipe-photo-status" role="alert"></p>
            <div class="auth-actions">
                <button class="button button-primary" type="button" data-action="submit-recipe-photo" id="recipe-photo-submit">Read recipe photo</button>
                <button class="button button-secondary" type="button" data-action="import-recipe-url">Import from a website instead</button>
            </div>
        </div>`,
    );
}

async function submitRecipePhoto() {
    const status = document.getElementById("recipe-photo-status");
    const submit = document.getElementById("recipe-photo-submit");
    const input = document.getElementById("recipe-photo-file");
    const file = input?.files?.[0];
    const say = (message) => {
        if (status) status.textContent = message;
    };
    if (!file) return say("Take or choose a recipe photo first.");
    say("Preparing photo…");
    const prepared = await downscaleImageFile(file);
    if (prepared.size > 8 * 1024 * 1024) {
        return say("That photo is over the 8 MB limit — choose a smaller one.");
    }
    const form = new FormData();
    form.append("file", prepared);
    if (submit) submit.disabled = true;
    say("Sending photo…");
    const stageTimers = [
        setTimeout(() => say("Reading the recipe…"), 2500),
        setTimeout(() => say("Matching ingredients…"), 6500),
        setTimeout(
            () =>
                say(
                    "Still working — this photo is taking a little longer than usual.",
                ),
            12000,
        ),
    ];
    try {
        const data = await api("/api/app/recipes/import-photo-preview", {
            method: "POST",
            body: form,
            keepPrevious: true,
        });
        openRecipeImportReview(data.draft);
    } catch (error) {
        if (submit) submit.disabled = false;
        say(
            error.message ||
                "Recipe import could not read that photo. Nothing was saved.",
        );
    } finally {
        for (const timer of stageTimers) clearTimeout(timer);
    }
}

function openRecipeCreate(planEnabled = false) {
    recipeComposer.ingredients = [];
    recipeComposer.options.clear();
    recipeCompose.groceryItems = [];
    openDialog(
        "Create recipe",
        recipeFormMarkup("create", null, { planEnabled }),
    );
    renderRecipeIngredients();
    renderRecipeComposeGroceries();
    syncRecipePlanSection(document.getElementById("recipe-create-form"));
    window.clearTimeout(recipeComposer.searchTimer);
    searchRecipeFoods("");
}

function openRecipeCompose() {
    // Compatibility entry (data-action="compose-recipe"): the
    // consolidated create form with the plan opt-in pre-enabled.
    // There is no separate compose form or mode anymore.
    openRecipeCreate(true);
}

// Recipe experience R1: an ingredient counts as resolved only when
// its pinned snapshot carries the full core panel — the same test the
// server resolver applies. Anything else renders as "Not resolved",
// never as a silent zero.
function recipeIngredientResolved(ingredient) {
    const nutrients = ingredient.nutrients || {};
    return ["calories", "protein_g", "carbs_g", "fat_g"].every(
        (key) => nutrients[key] != null,
    );
}

function recipeUnresolvedIngredients(recipe) {
    return (recipe.ingredients || []).filter(
        (ingredient) => !recipeIngredientResolved(ingredient),
    );
}

// The detail action row (Option D2, owner-approved 2026-11-13):
// the actions live at the TOP of the detail sheet, directly under
// the meta line (audit item N4). Shared by renderRecipeDetail and
// the archive dismiss path (which restores exactly what was
// rendered).
let recipeDetailActionsHtml = "";

// The recipe the open detail sheet is showing, so the header
// utilities (Edit / Archive) and the in-place editor can act on the
// loaded record without a second fetch.
let recipeDetailRecipe = null;

// Edit-mode working copy of the instruction steps, kept outside the
// composer (whose steps ride a single textarea) so step rows can be
// added and removed one at a time.
let recipeDetailSteps = [];

function recipeDetailActionsMarkup(recipe) {
    const flags = featureFlags();
    const unresolved = recipeUnresolvedIngredients(recipe);
    // Calculate nutrition is the row's primary exactly when the
    // recipe's nutrition is unavailable or incomplete — and it
    // appears only then (D2). Otherwise Start cook is the primary
    // (brief R2), born flag-aware (toggles #241 rider): Cooks off,
    // no button.
    const calculate =
        unresolved.length > 0
            ? `<button class="button button-primary" type="button" data-action="calculate-recipe-nutrition" data-id="${escapeHtml(recipe.id)}">Calculate nutrition</button>`
            : "";
    const startCook = flags.cooks
        ? `<button class="button ${unresolved.length > 0 ? "button-secondary" : "button-primary"}" type="button" data-action="start-recipe-cook" data-id="${escapeHtml(recipe.id)}">Start cook</button>`
        : "";
    return `${calculate}${startCook}<button class="button button-secondary" type="button" data-action="log-recipe" data-id="${escapeHtml(recipe.id)}" data-revision="${escapeHtml(recipe.revision_id)}">Log recipe</button>${flags.plan ? `<button class="button button-secondary" type="button" data-action="plan-recipe" data-id="${escapeHtml(recipe.id)}" data-revision="${escapeHtml(recipe.revision_id)}">+ Plan</button>` : ""}`;
}

// D2: Edit and Archive ride in the sheet header as utilities beside
// Close, in one shared style (.header-util — the same drawn box and
// ≥44px overlay hit area as the header's Close).
function recipeDetailHeaderActionsMarkup(recipe) {
    return `<button class="header-util" type="button" data-action="edit-recipe-detail">Edit</button><button class="header-util" type="button" data-action="archive-recipe" data-id="${escapeHtml(recipe.id)}" data-version="${escapeHtml(recipe.version)}" data-revision="${escapeHtml(recipe.revision_id)}">Archive</button>`;
}

function recipeIngredientRowMarkup(ingredient) {
    const resolved = recipeIngredientResolved(ingredient);
    return `<li class="recipe-ingredient-row"><span class="recipe-ingredient-main"><strong>${escapeHtml(ingredient.name)}</strong>${ingredient.quantity == null ? "" : ` — ${formatRecipeQuantity(ingredient.quantity, ingredient.unit) ?? number(ingredient.quantity, 3)} ${escapeHtml(ingredient.unit || "")}`} ${sourceBadge(ingredient.source_type)}${pantryFlagMarkup(ingredient.pantry_flag)}</span>${resolved ? `<strong class="recipe-ingredient-kcal">${number(ingredient.nutrients?.calories)} kcal</strong>` : `<span class="recipe-unresolved">Not resolved</span>`}</li>`;
}

// Per-serving nutrition as a label (approved detail rendering):
// Today's macro-tile grammar — four static tiles and the
// Micronutrients tap-to-expand — with recipe values (recipes track
// only fiber, sugar and sodium past the macros; never the em dash
// Today shows for untracked values). In edit mode the tiles stay as
// the reference the edit recalculates on save.
function recipeNutritionPanelMarkup(recipe, editing = false) {
    if (recipe.nutrition_status === "unavailable") {
        return `<p class="nutrition-label">Nutrition · per serving</p><div class="nutrition-empty"><p class="recipe-note">No per-serving nutrition yet — this recipe's ingredients were saved without nutrition sources. Calculate nutrition to fill it in from each ingredient's verified source.</p></div>`;
    }
    const perServing = recipe.nutrition_per_serving || {};
    const target = editing ? "recalculates on save" : "per serving";
    const tiles = `<div class="macro-grid"><div class="macro-tile"><span class="macro-tile-label">Calories</span><span class="macro-tile-value">${number(perServing.calories)}<small> kcal</small></span><span class="macro-tile-target">${target}</span></div><div class="macro-tile"><span class="macro-tile-label">Protein</span><span class="macro-tile-value">${number(perServing.protein_g, 1)}<small> g</small></span><span class="macro-tile-target">${target}</span></div><div class="macro-tile"><span class="macro-tile-label">Carbohydrates</span><span class="macro-tile-value">${number(perServing.carbs_g, 1)}<small> g</small></span><span class="macro-tile-target">${target}</span></div><div class="macro-tile"><span class="macro-tile-label">Fat</span><span class="macro-tile-value">${number(perServing.fat_g, 1)}<small> g</small></span><span class="macro-tile-target">${target}</span></div></div>`;
    if (editing)
        return `<p class="nutrition-label">Nutrition · per serving</p>${tiles}`;
    const unresolved = recipeUnresolvedIngredients(recipe);
    const note = unresolved.length
        ? `Calculated from ${recipe.ingredients.length - unresolved.length} of ${recipe.ingredients.length} ingredients. The ${unresolved.length === 1 ? "ingredient" : "ingredients"} marked Not resolved ${unresolved.length === 1 ? "counts" : "count"} as nothing until matched.`
        : "Per-serving nutrition is calculated from the ingredient source snapshots pinned to this revision.";
    return `<p class="nutrition-label">Nutrition · per serving</p>${tiles}<button type="button" class="macro-expand" data-action="toggle-recipe-micros" aria-expanded="false"><span>Micronutrients</span><span class="macro-expand-chev" aria-hidden="true">▾</span></button><div class="macro-micros" hidden><div class="macro-micros-cols"><div><div class="macro-micro-col"><div class="macro-micro-row"><span>Fiber</span><span>${number(perServing.fiber_g, 1)} g</span></div><div class="macro-micro-row"><span>Sugar</span><span>${number(perServing.sugar_g, 1)} g</span></div></div></div><div><div class="macro-micro-col"><div class="macro-micro-row"><span>Sodium</span><span>${number(perServing.sodium_mg)} mg</span></div></div></div></div></div><p class="recipe-note">${note}</p>`;
}

// D2: the grocery action leaves the action row and rides at the
// Ingredients section header, right-aligned — the add decision sits
// with the list it adds from. Same action, same pantry-aware add.
function recipeGroceriesButtonMarkup(recipe) {
    if (!featureFlags().groceries) return "";
    return `<button class="button button-secondary" type="button" data-action="recipe-groceries" data-id="${escapeHtml(recipe.id)}" data-name="${escapeHtml(recipe.name)}" data-servings="${escapeHtml(recipe.servings)}">+ Grocery list</button>`;
}

function recipeDetailBodyMarkup(recipe) {
    const ingredients = recipe.ingredients
        .map(recipeIngredientRowMarkup)
        .join("");
    const instructions =
        recipe.instructions
            .map(
                (instruction, index) =>
                    `<li><span class="recipe-step-number">${index + 1}.</span> ${escapeHtml(instruction)}</li>`,
            )
            .join("") || "<li>No instructions recorded.</li>";
    // Unit logging: the effective yield rides the meta line, the
    // estimate always labeled — never presented as measured.
    const detailYield = [
        recipe.effective_yields?.volume,
        recipe.effective_yields?.weight,
    ]
        .filter(Boolean)
        .map((entry) =>
            entry.source === "estimated"
                ? `yield ~${yieldAmountText(entry.quantity, entry.unit)} (estimated)`
                : `yield ${yieldAmountText(entry.quantity, entry.unit)}`,
        )
        .join(" · ");
    return `<div class="recipe-detail"><p class="recipe-meta">${number(recipe.servings, 3)} servings${detailYield ? ` · ${escapeHtml(detailYield)}` : ""} · revision ${number(recipe.revision_number)} · ${escapeHtml(recipe.nutrition_status)} nutrition</p><div class="auth-actions recipe-detail-actions">${recipeDetailActionsHtml}</div>${recipeNutritionPanelMarkup(recipe)}<div class="recipe-section-head"><h3>Ingredients</h3>${recipeGroceriesButtonMarkup(recipe)}</div><ul class="food-items recipe-ingredients">${ingredients}</ul><h3 class="spacer-top">Instructions</h3><ol class="recipe-instructions">${instructions}</ol><p class="tiny spacer-top">Every ingredient includes the source snapshot used to calculate this revision. Editing creates a new revision; historical logs stay pinned.</p></div>`;
}

function renderRecipeDetail(recipe, editing = false) {
    recipeDetailRecipe = recipe;
    if (editing) {
        openDialog(recipe.name, recipeDetailEditBodyMarkup(recipe));
    } else {
        recipeDetailActionsHtml = recipeDetailActionsMarkup(recipe);
        openDialog(
            recipe.name,
            recipeDetailBodyMarkup(recipe),
            "",
            recipeDetailHeaderActionsMarkup(recipe),
        );
    }
    // Scoped class for the D2 header treatment (title flexes, the
    // Close box matches the Edit / Archive utilities exactly).
    dialog.querySelector(".auth-card")?.classList.add("recipe-detail-card");
}

// The calculate response carries the recipe exactly as the server
// just persisted it (the new current revision) — the single source
// of truth the detail view re-renders from. The library list renders
// from state.recipeLibrary, which only renderRecipes() repopulates,
// and neither calculate caller re-renders the route (the form-submit
// tail does, this action doesn't). Without this sync the card behind
// the detail dialog keeps the pre-heal entry — "unavailable
// nutrition", zeroed per-serving values, and the OLD revision id on
// its Log button — until a full route re-render. Patch the entry in
// place from that same response and repaint only the grid; fields
// the detail payload doesn't carry (usage counts, ownership,
// created_at) are preserved untouched.
function syncRecipeLibraryEntry(freshRecipe) {
    if (!freshRecipe?.id) return;
    const entry = state.recipeLibrary.find(
        (recipe) => recipe.recipe_id === freshRecipe.id,
    );
    if (!entry) return;
    entry.revision_id = freshRecipe.revision_id;
    entry.nutrition_status = freshRecipe.nutrition_status;
    entry.nutrition_per_serving = freshRecipe.nutrition_per_serving;
    entry.version = freshRecipe.version;
    entry.servings = freshRecipe.servings;
    entry.name = freshRecipe.name;
    entry.updated_at = freshRecipe.updated_at;
    refreshRecipeGrid();
}

async function calculateRecipeNutrition(id) {
    const data = await api(
        `/api/app/recipes/${encodeURIComponent(id)}/calculate-nutrition`,
        {
            method: "POST",
            body: JSON.stringify({}),
            keepPrevious: true,
        },
    );
    syncRecipeLibraryEntry(data.recipe);
    return data.result;
}

function recipeHealSummary(result) {
    if (!result.healed) return "Nutrition is already calculated.";
    if (result.unresolved_ingredients?.length) {
        return `Nutrition calculated — ${result.unresolved_ingredients.length} ingredient${result.unresolved_ingredients.length === 1 ? "" : "s"} still couldn't be matched to a verified source.`;
    }
    return "Nutrition calculated for every ingredient.";
}

// Brief R1: entering edit on an unresolved recipe performs the
// heal attempt once per revision, so the editor opens on calculated
// numbers instead of blanks. The attempt is keyed by revision — a
// healed recipe writes a new revision, and the key moves with it.
const recipeHealAttempts = new Set();

async function enterRecipeDetailEdit() {
    let recipe = recipeDetailRecipe;
    if (!recipe) return;
    if (recipeUnresolvedIngredients(recipe).length > 0) {
        const key = `${recipe.id}:${recipe.revision_id}`;
        if (!recipeHealAttempts.has(key)) {
            recipeHealAttempts.add(key);
            try {
                const result = await calculateRecipeNutrition(recipe.id);
                toast(recipeHealSummary(result));
                await openRecipe(recipe.id);
                recipe = recipeDetailRecipe;
            } catch (error) {
                toast(
                    error.message ||
                        "Nutrition couldn't be calculated automatically.",
                    "error",
                );
            }
        }
    }
    if (!recipe) return;
    recipeComposer.ingredients = recipe.ingredients.map(
        recipeIngredientFromRecord,
    );
    recipeComposer.options.clear();
    recipeDetailSteps = [...(recipe.instructions || [])];
    renderRecipeDetail(recipe, true);
}

// Edit in place (approved detail rendering): the SAME sheet's lists
// become editable in their rows — no second form, no food search.
// Save and Cancel ride at the top, where the read actions were.
function recipeDetailEditBodyMarkup(recipe) {
    return `<div class="recipe-detail"><form id="recipe-detail-edit-form" data-id="${escapeHtml(recipe.id)}" data-version="${escapeHtml(recipe.version)}"><p class="recipe-meta"><span class="editing-flag">Editing</span> · <input class="meta-input" name="servings" type="number" min="0.01" step="0.01" value="${escapeHtml(recipe.servings)}" required aria-label="Servings"> servings · saving creates revision ${number(recipe.revision_number + 1)}</p><div class="auth-actions recipe-detail-actions"><button class="button button-primary" type="submit">Save new revision</button><button class="button button-secondary" type="button" data-action="cancel-recipe-detail-edit">Cancel</button></div>${recipeNutritionPanelMarkup(recipe, true)}<h3>Ingredients</h3><div id="recipe-detail-ingredients">${recipeDetailIngredientEditRowsMarkup()}</div><div class="add-row"><button class="button button-secondary" type="button" data-action="add-recipe-detail-ingredient">Add ingredient</button></div><h3>Instructions</h3><div id="recipe-detail-steps">${recipeDetailStepEditRowsMarkup()}</div><div class="add-row"><button class="button button-secondary" type="button" data-action="add-recipe-detail-step">Add step</button></div><p class="tiny spacer-top">Editing creates a new revision; historical logs stay pinned to the revision they used.</p></form></div>`;
}

function recipeDetailIngredientEditRowsMarkup() {
    return recipeComposer.ingredients
        .map(
            (ingredient, index) =>
                `<div class="edit-row" data-recipe-detail-ingredient-index="${index}"><input class="f-name" data-detail-field="name" value="${escapeHtml(ingredient.name)}" maxlength="300" required aria-label="Ingredient name"><input class="f-qty" data-detail-field="quantity" type="number" min="0" step="any" value="${ingredient.quantity ?? ""}" aria-label="Quantity"><input class="f-unit" data-detail-field="unit" value="${escapeHtml(ingredient.unit || "")}" maxlength="80" aria-label="Unit"><button class="f-remove" type="button" data-action="remove-recipe-detail-ingredient" data-index="${index}">Remove</button></div>`,
        )
        .join("");
}

function recipeDetailStepEditRowsMarkup() {
    return recipeDetailSteps
        .map((step, index) => {
            const rows = Math.min(4, Math.max(1, Math.ceil(step.length / 38)));
            return `<div class="step-edit" data-recipe-detail-step-index="${index}"><span class="recipe-step-number">${index + 1}.</span><textarea data-detail-step rows="${rows}" aria-label="Step ${index + 1}">${escapeHtml(step)}</textarea><button class="f-remove" type="button" data-action="remove-recipe-detail-step" data-index="${index}">Remove</button></div>`;
        })
        .join("");
}

// The in-place editor syncs ONLY the fields its rows expose (name /
// quantity / unit, and the step texts): preparation, provider and
// the source snapshot ride untouched in the composer state seeded
// from the loaded record. The shared syncRecipeComposerFromDom must
// NOT run for this surface — it reads preparation / gram-weight /
// nutrient inputs this editor deliberately doesn't render, and
// would wipe them. One exception: a quantity change on a
// food-picked ingredient rescales its nutrients AND gram weight
// from the portion snapshot (the create composer's PR #325 rescale,
// applied here) — without it the new revision kept the old line's
// calories beside the new quantity, still labelled complete.
function syncRecipeDetailEditFromDom() {
    const ingredientsRoot = document.getElementById(
        "recipe-detail-ingredients",
    );
    if (ingredientsRoot) {
        ingredientsRoot
            .querySelectorAll("[data-recipe-detail-ingredient-index]")
            .forEach((row) => {
                const ingredient =
                    recipeComposer.ingredients[
                        Number(row.dataset.recipeDetailIngredientIndex)
                    ];
                if (!ingredient) return;
                const field = (name) =>
                    row.querySelector(`[data-detail-field="${name}"]`);
                ingredient.name = field("name")?.value || "";
                const quantity = field("quantity")?.value;
                ingredient.quantity =
                    quantity === "" || quantity == null
                        ? undefined
                        : Number(quantity);
                ingredient.unit = field("unit")?.value || "";
                // The rescale rewrites the snapshot's selected
                // quantity, so capture the base first; the gram
                // weight (not rescaled by the shared function, and
                // not rendered as a field on this surface) scales
                // by the same factor when the rescale fires.
                const baseQuantity = Number(
                    ingredient.sourceSnapshot?.selected_quantity,
                );
                if (
                    rescaleRecipeIngredientFromSnapshot(
                        ingredient,
                        ingredient.quantity,
                        undefined,
                    ) &&
                    Number.isFinite(baseQuantity) &&
                    baseQuantity > 0 &&
                    typeof ingredient.gramWeight === "number" &&
                    Number.isFinite(ingredient.gramWeight)
                ) {
                    ingredient.gramWeight =
                        Math.round(
                            ingredient.gramWeight *
                                (ingredient.quantity / baseQuantity) *
                                100,
                        ) / 100;
                }
            });
    }
    const stepsRoot = document.getElementById("recipe-detail-steps");
    if (stepsRoot) {
        recipeDetailSteps = [
            ...stepsRoot.querySelectorAll("[data-detail-step]"),
        ].map((area) => area.value);
    }
}

function renderRecipeDetailEditLists() {
    const ingredients = document.getElementById("recipe-detail-ingredients");
    if (ingredients)
        ingredients.innerHTML = recipeDetailIngredientEditRowsMarkup();
    const steps = document.getElementById("recipe-detail-steps");
    if (steps) steps.innerHTML = recipeDetailStepEditRowsMarkup();
}

// The save payload for the in-place editor: the record's own fields
// the editor doesn't expose (name, description, times, source) ride
// from the loaded recipe; only servings, the ingredient rows and
// the steps come from the edit itself.
function recipeDetailPayload(values) {
    syncRecipeDetailEditFromDom();
    const recipe = recipeDetailRecipe || {};
    const rawSource = recipe.source || {};
    return {
        name: recipe.name,
        servings: Number(values.servings),
        description: recipe.description || undefined,
        instructions: recipeDetailSteps
            .map((step) => step.trim())
            .filter(Boolean),
        preparation_minutes: recipe.preparation_minutes ?? undefined,
        cooking_minutes: recipe.cooking_minutes ?? undefined,
        source_type:
            rawSource.type ||
            recipe.source_type ||
            rawSource.source_type ||
            "user_entered",
        source_title:
            rawSource.title ||
            recipe.source_title ||
            rawSource.source_title ||
            undefined,
        source_url:
            rawSource.url ||
            recipe.source_url ||
            rawSource.source_url ||
            undefined,
        ingredients: recipeComposer.ingredients.map((ingredient) => ({
            name: ingredient.name,
            quantity: ingredient.quantity,
            unit: ingredient.unit || undefined,
            preparation: ingredient.preparation || undefined,
            optional: ingredient.optional || undefined,
            gram_weight: ingredient.gramWeight,
            nutrients: ingredient.nutrients,
            provider: ingredient.provider,
            provider_food_id: ingredient.providerFoodId,
            source_type: ingredient.sourceType || "user_supplied",
            source_url: ingredient.sourceUrl,
            confidence: ingredient.confidence,
            source_snapshot: ingredient.sourceSnapshot,
        })),
    };
}

async function openRecipe(id) {
    const data = await api(`/api/app/recipes/${encodeURIComponent(id)}`);
    renderRecipeDetail(data.recipe, false);
}

/* ---------- Recipe unit logging — the portion picker (2026-11-13) ----------
   One picker for every in-app recipe log surface (recipe detail
   Log, Log as planned, cook completion): Servings | Amount |
   Fraction, all resolved by the server's one share computation.
   Amount runs on the recipe's effective yield for the unit's
   family — the set yield when one exists, otherwise the
   ingredient estimate, always labeled "(estimated)" — and Adjust
   corrects it through POST /recipes/:id/yield, which edits the
   current revision in place (no new revision, history untouched).
   The last-used mode is remembered across opens. */
const RECIPE_LOG_MODE_KEY = "munch.recipe-log-mode";
const YIELD_VOLUME_UNITS = [
    "cup",
    "tbsp",
    "tsp",
    "fl oz",
    "ml",
    "l",
    "pint",
    "quart",
];
const YIELD_WEIGHT_UNITS = ["g", "kg", "oz", "lb"];
const YIELD_UNIT_TO_BASE = {
    cup: 236.5882365,
    tbsp: 236.5882365 / 16,
    tsp: 236.5882365 / 48,
    "fl oz": 236.5882365 / 8,
    ml: 1,
    l: 1000,
    pint: 236.5882365 * 2,
    quart: 236.5882365 * 4,
    g: 1,
    kg: 1000,
    oz: 28.349523125,
    lb: 453.59237,
};
const YIELD_UNIT_FAMILY = {
    cup: "volume",
    tbsp: "volume",
    tsp: "volume",
    "fl oz": "volume",
    ml: "volume",
    l: "volume",
    pint: "volume",
    quart: "volume",
    g: "weight",
    kg: "weight",
    oz: "weight",
    lb: "weight",
};
const recipePortionPickers = new WeakMap();

function rememberedRecipeLogMode() {
    try {
        const value = localStorage.getItem(RECIPE_LOG_MODE_KEY);
        return ["servings", "amount", "fraction"].includes(value)
            ? value
            : "servings";
    } catch {
        return "servings";
    }
}

function rememberRecipeLogMode(mode) {
    try {
        localStorage.setItem(RECIPE_LOG_MODE_KEY, mode);
    } catch {
        // Storage unavailable: the picker simply opens in Servings.
    }
}

function gcdInt(a, b) {
    return b ? gcdInt(b, a % b) : a;
}

/** The share as a plain fraction whenever one fits ("1/12"), else a percent. */
function shareLabelText(share) {
    if (!(share > 0)) return "0";
    if (Math.abs(share - 1) < 0.001) return "the whole recipe";
    let best = null;
    for (let d = 1; d <= 192; d += 1) {
        const n = Math.round(share * d);
        if (n <= 0) continue;
        const err = Math.abs(share - n / d);
        if (!best || err < best.err - 1e-12) best = { n, d, err };
    }
    if (best && best.err <= 1e-4) {
        const divisor = gcdInt(best.n, best.d);
        const rn = best.n / divisor;
        const rd = best.d / divisor;
        if (rd === 1) return String(rn);
        const whole = Math.floor(rn / rd);
        const rest = rn - whole * rd;
        if (whole > 0)
            return rest > 0 ? `${whole} ${rest}/${rd}` : String(whole);
        return `${rn}/${rd}`;
    }
    return `${Number((share * 100).toFixed(2))}%`;
}

/** Plain quantities in recipe-fraction style (the rendering's fmtQty). */
function plainFractionText(value) {
    if (!Number.isFinite(value) || value <= 0) return "0";
    let whole = Math.floor(value);
    const remainder = value - whole;
    let best = { num: 0, den: 1, err: remainder };
    for (const den of [2, 3, 4, 8, 16]) {
        const num = Math.round(remainder * den);
        const err = Math.abs(remainder - num / den);
        if (err < best.err - 1e-12) best = { num, den, err };
    }
    if (best.num === best.den) {
        whole += 1;
        best = { num: 0, den: 1, err: 0 };
    }
    if (best.num > 0) {
        const divisor = gcdInt(best.num, best.den);
        return `${whole > 0 ? `${whole} ` : ""}${best.num / divisor}/${best.den / divisor}`;
    }
    if (whole > 0) return String(whole);
    return String(Number(value.toFixed(4)));
}

function yieldUnitDisplay(unit, quantity) {
    if (quantity !== 1) {
        if (unit === "cup") return "cups";
        if (unit === "pint") return "pints";
        if (unit === "quart") return "quarts";
    }
    return unit;
}

function yieldAmountText(quantity, unit) {
    const text =
        formatRecipeQuantity(quantity, unit) ?? plainFractionText(quantity);
    return `${text} ${yieldUnitDisplay(unit, quantity)}`;
}

function portionPickerContext(recipe) {
    return {
        recipeId: recipe.id,
        revisionNumber: recipe.revision_number,
        servings: Number(recipe.servings) || 1,
        totals: recipe.nutrition_total || {},
        nutritionStatus: recipe.nutrition_status,
        yields: {
            volume: recipe.effective_yields?.volume || null,
            weight: recipe.effective_yields?.weight || null,
        },
    };
}

function recipePortionPickerMarkup(ctx, startMode) {
    const hasNutrition = ctx.totals?.calories != null;
    const modeButton = (mode, label) =>
        `<button class="mode-btn" type="button" role="tab" data-mode="${mode}" aria-selected="${mode === startMode ? "true" : "false"}">${label}</button>`;
    const panelAttrs = (mode) =>
        `data-panel="${mode}"${mode === startMode ? "" : " hidden"}`;
    const fractionChip = (num, den, label) =>
        `<button class="frac-chip" type="button" data-num="${num}" data-den="${den}" aria-pressed="${num === 1 && den === 4 ? "true" : "false"}">${label}</button>`;
    return `<div class="recipe-portion-picker">
        <div class="mode-switch" role="tablist" aria-label="How much did you eat?">${modeButton("servings", "Servings")}${modeButton("amount", "Amount")}${modeButton("fraction", "Fraction")}</div>
        <div class="mode-panel" ${panelAttrs("servings")}>
            <div class="field"><span class="field-label">Servings eaten</span>
                <div class="servings-row">
                    <span class="stepper-group">
                        <button class="stepper-btn" type="button" data-step="-0.5" aria-label="Fewer servings">&minus;</button>
                        <input class="picker-input stepper-input" name="servings_consumed" type="number" min="0.01" step="0.01" value="1" inputmode="decimal" aria-label="Servings eaten" required />
                        <button class="stepper-btn" type="button" data-step="0.5" aria-label="More servings">+</button>
                    </span>
                    <span class="equiv-inline" data-equiv="servings"></span>
                </div>
            </div>
        </div>
        <div class="mode-panel" ${panelAttrs("amount")}>
            <p class="yield-line"><span data-yield-text></span><button class="button button-quiet button-small" type="button" data-yield-adjust>Adjust</button></p>
            <div class="yield-adjust" data-yield-adjust-row hidden>
                <span class="field-label">Total yield</span>
                <div class="amount-row">
                    <input class="picker-input" data-yield-qty type="number" min="0" step="any" inputmode="decimal" aria-label="Total yield amount" />
                    <select class="picker-select" data-yield-unit aria-label="Total yield unit">${[...YIELD_VOLUME_UNITS, ...YIELD_WEIGHT_UNITS].map((unit) => `<option value="${escapeHtml(unit)}">${escapeHtml(unit)}</option>`).join("")}</select>
                    <button class="button button-primary button-small" type="button" data-yield-save>Save yield</button>
                </div>
            </div>
            <div class="field"><span class="field-label">How much did you eat?</span>
                <div class="amount-row">
                    <input class="picker-input" data-amount type="number" min="0" step="any" value="1" inputmode="decimal" aria-label="Amount eaten" />
                    <select class="picker-select" data-amount-unit aria-label="Unit"></select>
                    <span class="equiv-inline" data-equiv="amount"></span>
                </div>
            </div>
        </div>
        <div class="mode-panel" ${panelAttrs("fraction")}>
            <div class="field"><span class="field-label">What share of the whole recipe?</span></div>
            <div class="chip-row" role="group" aria-label="Fraction of the recipe">
                ${fractionChip(1, 4, "1/4")}${fractionChip(1, 3, "1/3")}${fractionChip(1, 2, "1/2")}${fractionChip(1, 1, "Whole recipe")}
                <span class="equiv-inline" data-equiv="fraction"></span>
            </div>
        </div>
        ${
            hasNutrition
                ? `<p class="portion-nutrition-label" data-tiles-label></p>
        <div class="portion-tiles">
            <div class="portion-tile"><span class="portion-tile-label">Calories</span><span class="portion-tile-value"><span data-tile="calories"></span><small> kcal</small></span><span class="portion-tile-sub" data-tile-sub></span></div>
            <div class="portion-tile"><span class="portion-tile-label">Protein</span><span class="portion-tile-value"><span data-tile="protein_g"></span><small> g</small></span><span class="portion-tile-sub">whole recipe ${number(ctx.totals.protein_g, 1)} g</span></div>
            <div class="portion-tile"><span class="portion-tile-label">Carbohydrates</span><span class="portion-tile-value"><span data-tile="carbs_g"></span><small> g</small></span><span class="portion-tile-sub">whole recipe ${number(ctx.totals.carbs_g, 1)} g</span></div>
            <div class="portion-tile"><span class="portion-tile-label">Fat</span><span class="portion-tile-value"><span data-tile="fat_g"></span><small> g</small></span><span class="portion-tile-sub">whole recipe ${number(ctx.totals.fat_g, 1)} g</span></div>
        </div>
        <button type="button" class="portion-micros-toggle" data-micros-toggle aria-expanded="false"><span>Micronutrients</span><span aria-hidden="true">▾</span></button>
        <div class="portion-micros" data-micros hidden>
            <div class="portion-micro-row"><span>Fiber</span><span data-tile="fiber_g"></span></div>
            <div class="portion-micro-row"><span>Sugar</span><span data-tile="sugar_g"></span></div>
            <div class="portion-micro-row"><span>Sodium</span><span data-tile="sodium_mg"></span></div>
        </div>
        <p class="portion-math" data-math></p>`
                : ""
        }
    </div>`;
}

function wireRecipePortionPicker(form, ctx, options = {}) {
    const root = form.querySelector(".recipe-portion-picker");
    if (!root) return;
    const initialFamily = ctx.yields.volume
        ? "volume"
        : ctx.yields.weight
          ? "weight"
          : "volume";
    const state = {
        mode: options.startMode || "servings",
        servings: options.initialServings ?? 1,
        amount: 1,
        unit: null,
        family: initialFamily,
        fraction: { value: 0.25, numerator: 1, denominator: 4 },
    };
    const servingsInput = root.querySelector('[name="servings_consumed"]');
    const amountInput = root.querySelector("[data-amount]");
    const unitSelect = root.querySelector("[data-amount-unit]");
    const yieldText = root.querySelector("[data-yield-text]");
    const adjustRow = root.querySelector("[data-yield-adjust-row]");
    const yieldQtyInput = root.querySelector("[data-yield-qty]");
    const yieldUnitSelect = root.querySelector("[data-yield-unit]");
    const submitButton = form.querySelector("[data-log-submit]");

    if (options.initialServings != null) {
        servingsInput.value = String(options.initialServings);
        state.servings = options.initialServings;
    }

    const activeYield = () => ctx.yields[state.family] || null;

    function rebuildUnitOptions() {
        const families = ["volume", "weight"].filter(
            (family) => ctx.yields[family],
        );
        const units = families.length
            ? families.flatMap((family) =>
                  family === "volume" ? YIELD_VOLUME_UNITS : YIELD_WEIGHT_UNITS,
              )
            : YIELD_VOLUME_UNITS;
        unitSelect.innerHTML = units
            .map(
                (unit) =>
                    `<option value="${escapeHtml(unit)}">${escapeHtml(unit)}</option>`,
            )
            .join("");
        if (!units.includes(state.unit)) {
            state.unit =
                units.find(
                    (unit) => YIELD_UNIT_FAMILY[unit] === state.family,
                ) ?? units[0];
        }
        unitSelect.value = state.unit;
        state.family = YIELD_UNIT_FAMILY[state.unit];
    }

    function currentShare() {
        if (state.mode === "servings") return state.servings / ctx.servings;
        if (state.mode === "fraction") return state.fraction.value;
        const familyYield = activeYield();
        if (!familyYield || !(state.amount > 0)) return 0;
        return (
            (state.amount * YIELD_UNIT_TO_BASE[state.unit]) /
            (familyYield.quantity * YIELD_UNIT_TO_BASE[familyYield.unit])
        );
    }

    function portionLabel() {
        if (state.mode === "servings") {
            return `${plainFractionText(state.servings)} serving${state.servings === 1 ? "" : "s"}`;
        }
        if (state.mode === "fraction") {
            const { numerator, denominator } = state.fraction;
            if (numerator === 1 && denominator === 1) return "the whole recipe";
            return `${numerator}/${denominator} of the recipe`;
        }
        return yieldAmountText(state.amount, state.unit);
    }

    function render() {
        root.querySelectorAll(".mode-btn").forEach((button) => {
            button.setAttribute(
                "aria-selected",
                button.dataset.mode === state.mode ? "true" : "false",
            );
        });
        root.querySelectorAll(".mode-panel").forEach((panel) => {
            panel.hidden = panel.dataset.panel !== state.mode;
        });
        const familyYield = activeYield();
        if (familyYield) {
            yieldText.innerHTML =
                familyYield.source === "estimated"
                    ? `Estimated yield <strong>~${escapeHtml(yieldAmountText(familyYield.quantity, familyYield.unit))}</strong> · from the ingredients`
                    : `Yield: <strong>${escapeHtml(yieldAmountText(familyYield.quantity, familyYield.unit))}</strong>`;
        } else {
            yieldText.textContent = "No yield recorded";
        }
        amountInput.disabled = !familyYield;
        unitSelect.disabled = !familyYield;
        const share = currentShare();
        const servingsEquiv = root.querySelector('[data-equiv="servings"]');
        if (servingsEquiv) {
            const servingsShareValue = state.servings / ctx.servings;
            servingsEquiv.textContent = familyYield
                ? `= ${yieldAmountText(servingsShareValue * familyYield.quantity, familyYield.unit)} of the recipe`
                : `= ${shareLabelText(servingsShareValue)} of the recipe`;
        }
        const amountEquiv = root.querySelector('[data-equiv="amount"]');
        if (amountEquiv) {
            amountEquiv.textContent = familyYield
                ? `= ${yieldAmountText((state.amount * YIELD_UNIT_TO_BASE[state.unit]) / YIELD_UNIT_TO_BASE[familyYield.unit], familyYield.unit)} of ${yieldAmountText(familyYield.quantity, familyYield.unit)}`
                : "";
        }
        const fractionEquiv = root.querySelector('[data-equiv="fraction"]');
        if (fractionEquiv) {
            fractionEquiv.textContent = familyYield
                ? `= ${yieldAmountText(state.fraction.value * familyYield.quantity, familyYield.unit)} of the recipe`
                : `= ${shareLabelText(state.fraction.value)} of the recipe`;
        }
        const tilesLabel = root.querySelector("[data-tiles-label]");
        if (tilesLabel) {
            tilesLabel.textContent = `Nutrition · for ${portionLabel()}`;
            const setTile = (key, text) => {
                const node = root.querySelector(`[data-tile="${key}"]`);
                if (node) node.textContent = text;
            };
            setTile("calories", number((ctx.totals.calories || 0) * share));
            setTile(
                "protein_g",
                number((ctx.totals.protein_g || 0) * share, 1),
            );
            setTile("carbs_g", number((ctx.totals.carbs_g || 0) * share, 1));
            setTile("fat_g", number((ctx.totals.fat_g || 0) * share, 1));
            setTile(
                "fiber_g",
                `${number((ctx.totals.fiber_g || 0) * share, 1)} g`,
            );
            setTile(
                "sugar_g",
                `${number((ctx.totals.sugar_g || 0) * share, 1)} g`,
            );
            setTile(
                "sodium_mg",
                `${number((ctx.totals.sodium_mg || 0) * share)} mg`,
            );
            const sub = root.querySelector("[data-tile-sub]");
            if (sub) {
                const label = shareLabelText(share);
                sub.textContent =
                    label === "the whole recipe"
                        ? "all of the recipe"
                        : `${label} of the recipe`;
            }
            const math = root.querySelector("[data-math]");
            if (math) {
                math.innerHTML = `Whole recipe <strong>${escapeHtml(number(ctx.totals.calories))} kcal</strong> &times; <strong>${escapeHtml(shareLabelText(share))}</strong> — every ingredient scales by the same share, from revision ${escapeHtml(ctx.revisionNumber)} exactly as saved.`;
            }
        }
        if (submitButton && !options.keepSubmitLabel) {
            submitButton.textContent = `Log ${portionLabel()}`;
        }
    }

    root.querySelectorAll(".mode-btn").forEach((button) => {
        button.addEventListener("click", () => {
            state.mode = button.dataset.mode;
            rememberRecipeLogMode(state.mode);
            render();
        });
    });
    root.querySelectorAll("[data-step]").forEach((button) => {
        button.addEventListener("click", () => {
            const next = Math.max(
                0.25,
                Math.round(
                    ((Number(servingsInput.value) || 0) +
                        Number(button.dataset.step)) *
                        4,
                ) / 4,
            );
            servingsInput.value = String(next);
            state.servings = next;
            render();
        });
    });
    servingsInput.addEventListener("input", () => {
        state.servings = Number(servingsInput.value) || 0;
        render();
    });
    amountInput.addEventListener("input", () => {
        state.amount = Number(amountInput.value) || 0;
        render();
    });
    unitSelect.addEventListener("change", () => {
        state.unit = unitSelect.value;
        state.family = YIELD_UNIT_FAMILY[state.unit];
        render();
    });
    root.querySelectorAll(".frac-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
            root.querySelectorAll(".frac-chip").forEach((other) => {
                other.setAttribute("aria-pressed", "false");
            });
            chip.setAttribute("aria-pressed", "true");
            const numerator = Number(chip.dataset.num);
            const denominator = Number(chip.dataset.den);
            state.fraction = {
                value: numerator / denominator,
                numerator,
                denominator,
            };
            render();
        });
    });
    const microsToggle = root.querySelector("[data-micros-toggle]");
    if (microsToggle) {
        microsToggle.addEventListener("click", () => {
            const panel = root.querySelector("[data-micros]");
            const open = panel.hasAttribute("hidden");
            if (open) {
                panel.removeAttribute("hidden");
            } else {
                panel.setAttribute("hidden", "");
            }
            microsToggle.setAttribute("aria-expanded", open ? "true" : "false");
        });
    }
    root.querySelector("[data-yield-adjust]")?.addEventListener("click", () => {
        if (adjustRow.hasAttribute("hidden")) {
            const familyYield = activeYield();
            yieldQtyInput.value = familyYield
                ? String(familyYield.quantity)
                : "";
            yieldUnitSelect.value = familyYield
                ? familyYield.unit
                : state.unit || "cup";
            adjustRow.removeAttribute("hidden");
        } else {
            adjustRow.setAttribute("hidden", "");
        }
    });
    root.querySelector("[data-yield-save]")?.addEventListener(
        "click",
        async (event) => {
            const quantity = Number(yieldQtyInput.value);
            const unit = yieldUnitSelect.value;
            if (!(quantity > 0) || !unit) {
                toast("Enter the total yield first.", "error");
                return;
            }
            const button = event.currentTarget;
            button.disabled = true;
            try {
                const data = await api(
                    `/api/app/recipes/${encodeURIComponent(ctx.recipeId)}/yield`,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            family: YIELD_UNIT_FAMILY[unit],
                            yield: { quantity, unit },
                        }),
                    },
                );
                const fresh = portionPickerContext(data.recipe);
                ctx.yields = fresh.yields;
                state.family = YIELD_UNIT_FAMILY[unit];
                state.unit = unit;
                rebuildUnitOptions();
                adjustRow.setAttribute("hidden", "");
                toast("Yield saved.");
                render();
            } catch (error) {
                toast(error.message || "Yield could not be saved.", "error");
            } finally {
                button.disabled = false;
            }
        },
    );

    recipePortionPickers.set(form, () => {
        if (state.mode === "servings") {
            return state.servings > 0
                ? { mode: "servings", servings: state.servings }
                : null;
        }
        if (state.mode === "amount") {
            return activeYield() && state.amount > 0
                ? { mode: "amount", amount: state.amount, unit: state.unit }
                : null;
        }
        return {
            mode: "fraction",
            numerator: state.fraction.numerator,
            denominator: state.fraction.denominator,
        };
    });

    rebuildUnitOptions();
    render();
}

/** The request body portion fields for a log submit (picker-first). */
function recipeLogPortionBody(form, values) {
    const spec = recipePortionPickers.get(form)?.();
    if (spec?.mode === "amount") {
        return {
            portion: { mode: "amount", amount: spec.amount, unit: spec.unit },
        };
    }
    if (spec?.mode === "fraction") {
        return {
            portion: {
                mode: "fraction",
                numerator: spec.numerator,
                denominator: spec.denominator,
            },
        };
    }
    if (spec?.mode === "servings") {
        return { servings_consumed: spec.servings };
    }
    // No picker (recipe payload unavailable when the dialog opened):
    // the legacy servings field stands alone, exactly as before.
    return { servings_consumed: Number(values.servings_consumed) };
}

// Log as planned (connection option #1): one tap on a meal planned
// for today opens this confirm step — the saved recipe exactly as
// planned, servings editable — and the server links the log back to
// the plan entry so it can only ever be logged once. Skips of the
// evening prompt are session-scoped, matching the shopping-mode
// pattern: the row returns tomorrow or after a restart, never
// silently forever.
const PLANNED_PROMPT_SKIP_PREFIX = "munch.planned-prompt-skip:";

function plannedPromptSkipped(plannedMealId) {
    try {
        return (
            sessionStorage.getItem(
                PLANNED_PROMPT_SKIP_PREFIX + plannedMealId,
            ) === "1"
        );
    } catch {
        return false;
    }
}

function skipPlannedPrompt(plannedMealId) {
    try {
        sessionStorage.setItem(PLANNED_PROMPT_SKIP_PREFIX + plannedMealId, "1");
    } catch {
        // Session storage unavailable: the row simply returns on the
        // next render. Nothing else depends on the dismissal.
    }
}

function plannedLogButton(meal, label) {
    return `<button class="button button-secondary button-small" type="button" data-action="log-as-planned" data-planned-meal-id="${escapeHtml(meal.planned_meal_id)}" data-recipe-id="${escapeHtml(meal.recipe_id)}" data-revision-id="${escapeHtml(meal.recipe_revision_id)}" data-name="${escapeHtml(meal.recipe_name)}" data-servings="${escapeHtml(String(meal.servings))}" data-slot="${escapeHtml(meal.meal_slot || "")}">${escapeHtml(label)}</button>`;
}

async function openPlannedLog(meal) {
    const plannedSlot = ["breakfast", "lunch", "dinner", "snack"].includes(
        meal.meal_slot,
    )
        ? meal.meal_slot
        : "dinner";
    const slotOptions = [
        ["breakfast", "Breakfast"],
        ["lunch", "Lunch"],
        ["dinner", "Dinner"],
        ["snack", "Snack"],
    ]
        .map(
            ([value, label]) =>
                `<option value="${value}"${value === plannedSlot ? " selected" : ""}>${label}</option>`,
        )
        .join("");
    // Brief §2.6: the planned form opens in Servings mode prefilled
    // with the plan's servings (the plan's own fact), switchable to
    // Amount/Fraction like every other log surface. The picker needs
    // the recipe's yields and totals, so it fetches the same payload
    // the detail view uses; if that fails, the form falls back to
    // the servings field alone, exactly as before.
    let recipe = null;
    try {
        const data = await api(
            `/api/app/recipes/${encodeURIComponent(meal.recipe_id)}`,
        );
        recipe = data.recipe;
    } catch {
        recipe = null;
    }
    const picker = recipe
        ? recipePortionPickerMarkup(portionPickerContext(recipe), "servings")
        : `<label>Servings eaten<input name="servings_consumed" type="number" min="0.001" step="any" value="${escapeHtml(String(meal.servings))}" required /></label>`;
    openDialog(
        `Log ${meal.recipe_name} as planned`,
        `<form id="planned-log-form" class="auth-form" data-id="${escapeHtml(meal.recipe_id)}" data-revision="${escapeHtml(meal.recipe_revision_id)}" data-planned-meal-id="${escapeHtml(meal.planned_meal_id)}">
            <p>Use the saved ingredients and nutrition exactly as stored. Choose how much you ate.</p>
            ${picker}
            <label>Meal<select name="meal_type">${slotOptions}</select></label>
            <label>Notes<textarea name="notes" rows="2" maxlength="2000"></textarea></label>
            <button class="button button-primary" type="submit" data-log-submit>Log food</button>
        </form>`,
    );
    if (recipe) {
        const form = dialog.querySelector("#planned-log-form");
        wireRecipePortionPicker(form, portionPickerContext(recipe), {
            startMode: "servings",
            initialServings: meal.servings,
            keepSubmitLabel: true,
        });
    }
}

function planCardActions(meal) {
    const viewButton = `<button class="button button-secondary button-small" type="button" data-action="view-recipe" data-id="${escapeHtml(meal.recipe_id)}">View recipe</button>`;
    if (meal.logged) return viewButton;
    const swapButton = `<button class="button button-secondary button-small" type="button" data-action="meal-swap" data-id="${escapeHtml(meal.planned_meal_id)}" data-version="${escapeHtml(meal.version)}">Swap recipe</button>`;
    const today = dateInTimezone(state.bootstrap?.profile?.timezone || "UTC");
    return meal.planned_date === today
        ? `${viewButton}${swapButton}${plannedLogButton(meal, "Log as planned")}`
        : `${viewButton}${swapButton}`;
}

async function openRecipeLog(id, revisionId, options = {}) {
    // Cross-work §4: "From my pantry" — servings cooked drive the
    // pantry draw-down, servings eaten drive the logged nutrition,
    // and the two stay visibly separate. The option exists only
    // while the Pantry module is on (hidden entirely, never
    // disabled). Guided-cook entry points default it checked;
    // library/detail entry points default it unchecked.
    const pantryOn = featureFlags().pantry;
    const fromPantryDefault = Boolean(options.fromPantryDefault);
    const pantryFields = pantryOn
        ? `<label class="checkbox-row"><input type="checkbox" name="from_pantry" ${fromPantryDefault ? "checked" : ""} /> From my pantry</label><label class="field" data-cooked-field ${fromPantryDefault ? "" : "hidden"}><span>Servings cooked</span><input name="servings_cooked" type="number" min="0.01" step="0.01" value="1" /></label>`
        : "";
    // The portion picker needs the recipe's yields and totals; it
    // opens in the last-used mode. If the payload cannot load, the
    // form falls back to the servings field alone, exactly as before.
    let recipe = null;
    try {
        const data = await api(`/api/app/recipes/${encodeURIComponent(id)}`);
        recipe = data.recipe;
    } catch {
        recipe = null;
    }
    const startMode = recipe ? rememberedRecipeLogMode() : "servings";
    const picker = recipe
        ? recipePortionPickerMarkup(portionPickerContext(recipe), startMode)
        : `<label class="field"><span>Servings eaten</span><input name="servings_consumed" type="number" min="0.01" step="0.01" value="1" required /></label>`;
    openDialog(
        "Log saved recipe",
        `<form id="recipe-log-form" class="auth-form" data-id="${escapeHtml(id)}" data-revision="${escapeHtml(revisionId || "")}"><p>Use the saved ingredients and nutrition exactly as stored. Choose how much you ate.</p>${pantryFields}${picker}<label class="field"><span>Meal type</span><select name="meal_type">${mealTypeOptionsHtml(
            defaultMealType(new Date(), state.bootstrap?.profile?.timezone),
        )}</select></label><label class="field"><span>Notes</span><input name="notes" maxlength="4000" placeholder="Optional" /></label><button class="button button-primary" type="submit" data-log-submit>Log food</button></form>`,
    );
    if (recipe) {
        wireRecipePortionPicker(
            dialog.querySelector("#recipe-log-form"),
            portionPickerContext(recipe),
            { startMode },
        );
    }
}

// Cross-work §4 confirmation: the draw-down summary rides the log
// confirmation as data-shaped rows in the existing food-row style —
// amount used + estimated remainder per ingredient, skipped
// ingredients named as skipped. No filler lines.
let pendingDrawdownSummary = null;

function queueDrawdownSummary(drawdown) {
    if (!drawdown) return;
    if (drawdown.status === "applied" && drawdown.lines?.length) {
        pendingDrawdownSummary = drawdown;
    } else if (drawdown.status === "not_applied") {
        pendingDrawdownSummary = drawdown;
    }
}

function drawdownSummaryMarkup(drawdown) {
    if (drawdown.status === "not_applied") {
        return `<section class="food-items"><article class="food-row"><div><strong>Pantry draw-down</strong><small>Not applied</small></div></article></section>`;
    }
    const rows = drawdown.lines
        .map((line) => {
            const detail =
                line.status === "skipped"
                    ? `Skipped · ${escapeHtml(line.reason || "not in pantry")}`
                    : [
                          line.used_quantity == null
                              ? null
                              : `−${formatRecipeQuantity(line.used_quantity, line.used_unit) ?? number(line.used_quantity, 3)}${line.used_unit ? ` ${escapeHtml(line.used_unit)}` : ""}`,
                          escapeHtml(line.remainder_text || ""),
                      ]
                          .filter(Boolean)
                          .join(" · ");
            return `<article class="food-row"><div><strong>${escapeHtml(line.pantry_name || line.ingredient)}</strong><small>${detail}</small></div></article>`;
        })
        .join("");
    return `<section class="food-items">${rows}</section>`;
}

function showPendingDrawdownSummary() {
    if (!pendingDrawdownSummary) return;
    const drawdown = pendingDrawdownSummary;
    pendingDrawdownSummary = null;
    openDialog("Pantry draw-down", drawdownSummaryMarkup(drawdown));
}

// C1 outlier soft prompt: the water/weight entry has ALREADY saved
// when this surfaces — the prompt is advisory only. "Log it anyway"
// (the dialog's Close/keep path) leaves the entry untouched; only an
// explicit Remove tap deletes it, through the existing delete route.
let pendingOutlierPrompt = null;

function queueOutlierPrompt(kind, result) {
    const prompt = result?.outlier_prompt;
    if (!prompt?.message || !result?.entry?.id) return;
    pendingOutlierPrompt = { kind, entryId: result.entry.id, prompt };
}

function showPendingOutlierPrompt() {
    if (!pendingOutlierPrompt) return;
    const { kind, entryId, prompt } = pendingOutlierPrompt;
    pendingOutlierPrompt = null;
    openDialog(
        kind === "water" ? "Check this water entry" : "Check this weight entry",
        `<p>${escapeHtml(prompt.message)}</p><p class="tiny">It is already in your log. Keep it as logged, or remove it and log it again.</p>`,
        `<div class="auth-actions spacer-top"><button class="button button-primary" type="button" data-action="close-dialog">Log it anyway</button><button class="button button-secondary" type="button" data-action="outlier-remove-entry" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(entryId)}">Remove entry</button></div>`,
    );
}

function openRecipePlan(id) {
    openDialog(
        "Add recipe to meal plan",
        `<form id="recipe-plan-form" class="auth-form" data-id="${escapeHtml(id)}"><label class="field"><span>Date</span><input name="planned_date" type="date" value="${escapeHtml(state.date)}" required /></label><label class="field"><span>Meal slot</span><select name="meal_slot">${mealTypeOptionsHtml(
            defaultMealType(new Date(), state.bootstrap?.profile?.timezone),
        )}</select></label><label class="field"><span>Servings planned</span><input name="servings" type="number" min="0.01" step="0.01" value="1" required /></label><button class="button button-primary" type="submit">Add to plan</button></form>`,
    );
}

// Recipe experience R3: the servings prompt. Default is the recipe
// as written; amounts scale to whatever the user is cooking.
function openRecipeGroceries(id, name, servings) {
    const recipeServings = Number(servings) || 1;
    openDialog(
        "Add to grocery list",
        `<form id="recipe-groceries-form" class="auth-form" data-id="${escapeHtml(id)}"><p>Every ingredient in <strong>${escapeHtml(name || "this recipe")}</strong> that isn't marked optional goes on your grocery list. Items already on the list merge by name and unit — quantities add.</p><label class="field"><span>Servings you're cooking</span><input name="servings" type="number" min="0.01" step="0.01" value="${escapeHtml(recipeServings)}" required /></label><p class="tiny">The recipe makes ${number(recipeServings, 3)} servings; ingredient amounts scale to the servings you enter.</p><button class="button button-primary" type="submit">Add to grocery list</button></form>`,
    );
}

function weekDays(start) {
    return Array.from({ length: 7 }, (_, index) => shiftDate(start, index));
}

async function renderPlan() {
    setLoading("Loading the meal plan…");
    const data = await planningData();
    const start = shiftDate(
        state.date,
        -((new Date(`${state.date}T12:00:00Z`).getUTCDay() + 6) % 7),
    );
    const byDate = Object.groupBy(
        data.plannedMeals,
        (meal) => meal.planned_date,
    );
    // S6 slice 3 (density law): the week summary is merged into the
    // heading line — planned count, days covered, and the daily
    // average on planned days — instead of a separate summary panel
    // pushing the week's rows down (the tightened mock carries the
    // same facts in its heading block).
    const plannedCount = data.plannedMeals.length;
    const daysPlanned = weekDays(start).filter(
        (date) => (byDate[date] || []).length,
    ).length;
    const totalCalories = data.plannedMeals.reduce(
        (sum, meal) =>
            sum + (meal.nutrition_per_serving?.calories || 0) * meal.servings,
        0,
    );
    const weekSummary = plannedCount
        ? ` ${number(plannedCount)} planned across ${daysPlanned} of 7 days · ${number(totalCalories / Math.max(daysPlanned, 1))} kcal daily average on planned days.`
        : "";
    // Tightening pass (2026-11-21): empty days collapse to their
    // header row only (the header already reads "0 planned"), and a
    // "Today" chip in the heading scrolls to today's group when the
    // displayed week contains it (ruling 3, 2026-11-21).
    const todayDate = dateInTimezone(
        state.bootstrap?.profile?.timezone || "UTC",
    );
    const todayChip = weekDays(start).includes(todayDate)
        ? `<button class="button button-secondary button-small" type="button" data-action="plan-jump-today">Today</button>`
        : "";
    content.innerHTML = `<div class="operate-view plan-view">${kitchenHubTabsMarkup("plan")}<div class="page-heading"><div><h2>Week of ${escapeHtml(formatDate(start))}</h2>${weekSummary ? `<p>${weekSummary.trim()}</p>` : ""}</div><div class="auth-actions">${brainChatLink("meal_plan", "Talk to the AI about this plan")}<button class="button button-primary button-small" type="button" data-action="guided-planner">Guided planner</button><button class="button button-secondary button-small" type="button" data-action="guidance-preferences">Preferences</button>${todayChip}<button class="button button-secondary button-small" data-action="date-week-prev">Previous week</button><button class="button button-secondary button-small" data-action="date-today">This week</button><button class="button button-secondary button-small" data-action="date-week-next">Next week</button></div></div><div class="meal-groups">${weekDays(
        start,
    )
        .map(
            (date) =>
                `<section class="meal-group plan-day"${date === todayDate ? ` data-plan-today="true"` : ""}><header class="meal-group-header"><div><strong>${escapeHtml(formatDate(date, { weekday: true }))}</strong></div><span>${(byDate[date] || []).length} planned</span></header>${(byDate[date] || []).length ? (byDate[date] || []).map((meal) => `<article class="meal-card plan-meal-card"><div class="meal-card-head"><div><h4>${escapeHtml(meal.recipe_name)}</h4><div class="meal-meta"><span>${escapeHtml(meal.meal_slot || "Meal")}</span><span>${escapeHtml(meal.ownership)}</span>${meal.created_by ? `<span>Added by ${escapeHtml(meal.created_by)}</span>` : ""}${meal.logged ? `<span>Logged</span>` : ""}</div></div><strong class="plan-servings">${number(meal.servings, 1)} servings</strong></div><div class="meal-macros"><span class="macro-chip">${number((meal.nutrition_per_serving?.calories || 0) * meal.servings)} kcal</span><span class="macro-chip">P ${number((meal.nutrition_per_serving?.protein_g || 0) * meal.servings, 1)}g</span></div><div class="auth-actions">${planCardActions(meal)}</div></article>`).join("") : ""}</section>`,
        )
        .join("")}</div></div>`;
}

function currentWeekStart() {
    return shiftDate(
        state.date,
        -((new Date(`${state.date}T12:00:00Z`).getUTCDay() + 6) % 7),
    );
}

function csvList(value) {
    return String(value || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
}

function preferenceTextField(label, key, preferences) {
    const value = (preferences[key] || []).join(", ");
    return `<label class="field"><span>${escapeHtml(label)}</span><input class="input" name="${escapeHtml(key)}" value="${escapeHtml(value)}" maxlength="1200" placeholder="Separate items with commas" /></label>`;
}

function guidancePreferencesMarkup(preferences) {
    return `<form id="guidance-preferences-form" class="auth-form" data-version="${escapeHtml(preferences.version)}"><p>These preferences guide suggestions and safety checks. They do not change logged meals or set nutrition targets.</p><label class="field"><span>Objective</span><select name="objective"><option value="track_only" ${preferences.objective === "track_only" ? "selected" : ""}>Track only</option><option value="maintain" ${preferences.objective === "maintain" ? "selected" : ""}>Maintain weight</option><option value="gain" ${preferences.objective === "gain" ? "selected" : ""}>Gain weight</option><option value="lose" ${preferences.objective === "lose" ? "selected" : ""}>Lose weight</option></select></label><label class="check-row"><input type="checkbox" name="suggestions_enabled" ${preferences.suggestions_enabled ? "checked" : ""} /><span>Allow optional goal review prompts</span></label>${preferenceTextField("Allergies", "allergies", preferences)}${preferenceTextField("Excluded ingredients", "excluded_ingredients", preferences)}${preferenceTextField("Disliked ingredients", "disliked_ingredients", preferences)}${preferenceTextField("Liked ingredients", "liked_ingredients", preferences)}${preferenceTextField("Cuisines", "cuisines", preferences)}${preferenceTextField("Flavor preferences", "flavors", preferences)}${preferenceTextField("Available equipment", "equipment", preferences)}${preferenceTextField("Preferred cooking methods", "preferred_methods", preferences)}${preferenceTextField("Avoided cooking methods", "avoided_methods", preferences)}<label class="field"><span>Cooking difficulty</span><select name="difficulty"><option value="any" ${preferences.difficulty === "any" ? "selected" : ""}>Any</option><option value="easy" ${preferences.difficulty === "easy" ? "selected" : ""}>Easy</option><option value="moderate" ${preferences.difficulty === "moderate" ? "selected" : ""}>Moderate</option><option value="advanced" ${preferences.difficulty === "advanced" ? "selected" : ""}>Advanced</option></select></label><div class="form-grid"><label class="field"><span>Max prep minutes</span><input class="input" name="max_prep_minutes" type="number" min="1" max="1440" value="${escapeHtml(preferences.max_prep_minutes ?? "")}" /></label><label class="field"><span>Max total minutes</span><input class="input" name="max_total_minutes" type="number" min="1" max="1440" value="${escapeHtml(preferences.max_total_minutes ?? "")}" /></label><label class="field"><span>Usual servings</span><input class="input" name="servings" type="number" min="0.25" max="50" step="0.25" value="${escapeHtml(preferences.servings)}" /></label><label class="field"><span>Repeat window days</span><input class="input" name="repeat_window_days" type="number" min="0" max="365" value="${escapeHtml(preferences.repeat_window_days)}" /></label></div><label class="check-row"><input type="checkbox" name="allow_repeats" ${preferences.allow_repeats ? "checked" : ""} /><span>Allow recipe repeats</span></label><button class="button button-primary" type="submit">Save preferences</button></form>`;
}

async function openGuidancePreferences() {
    const data = await api("/api/app/guidance/preferences", {
        keepPrevious: true,
    });
    openDialog(
        "Guidance preferences",
        guidancePreferencesMarkup(data.preferences),
    );
}

function guidedPlanOverride(form) {
    const overrides = {};
    for (const key of ["allergies", "excluded_ingredients", "equipment"]) {
        const enabled = form.querySelector(
            `[data-guided-override="${key}"]`,
        )?.checked;
        if (enabled)
            overrides[key] = csvList(form.elements[`override_${key}`]?.value);
    }
    return overrides;
}

async function openGuidedPlanner() {
    const weekStart = currentWeekStart();
    const weekEnd = shiftDate(weekStart, 6);
    const workspace = await planningData();
    const canPersonal = workspace.permissions?.personal === true;
    const canHousehold = workspace.permissions?.household === true;
    if (!canPersonal && !canHousehold)
        throw new Error("Planning is read-only for this account.");
    const scope = canPersonal ? "personal" : "household";
    const context = await api(
        `/api/app/guidance/context?scope=${scope}&start=${weekStart}&end=${weekEnd}`,
        { keepPrevious: true },
    );
    state.guided.context = context;
    state.guided.workspace = workspace;
    state.guided.scope = scope;
    const recipes = context.saved_recipes || [];
    const currentPlan = context.current_plan || [];
    const recipeOptions = `<option value="">Skip this day</option>${recipes.map((recipe) => `<option value="${escapeHtml(`${recipe.id}|${recipe.recipe_revision_id}`)}">${escapeHtml(recipe.name)}</option>`).join("")}`;
    const scopeSelector = canHousehold
        ? `<label class="field"><span>Plan scope</span><select name="scope"><option value="${canPersonal ? "personal" : "household"}" selected>${canPersonal ? "Personal" : "Household"}</option>${canPersonal ? '<option value="household">Household</option>' : ""}${canPersonal ? "" : '<option value="personal" disabled>Personal unavailable</option>'}</select></label>`
        : `<input type="hidden" name="scope" value="personal" />`;
    const rows = weekDays(weekStart)
        .map(
            (date) =>
                `<details class="item-edit-more guided-plan-row" data-guided-date="${date}"><summary><span>${escapeHtml(formatDate(date, { weekday: true }))}</span></summary><div class="item-edit-drawer"><label class="field"><span>Saved recipe</span><select class="input" name="recipe_choice">${recipeOptions}</select></label><div class="item-edit-grid-2"><label class="field"><span>Meal slot</span><select class="input" name="meal_slot">${mealTypeOptionsHtml(
                    defaultMealType(
                        new Date(),
                        state.bootstrap?.profile?.timezone,
                    ),
                )}</select></label><label class="field"><span>Servings</span><input class="input" name="servings" type="number" min="0.25" max="50" step="0.25" value="${escapeHtml(context.preferences.servings || 1)}" /></label></div></div></details>`,
        )
        .join("");
    const existingPlanNote = currentPlan.length
        ? `<p class="tiny">Already scheduled: ${currentPlan.map((meal) => `${escapeHtml(meal.planned_date)} ${escapeHtml(meal.meal_slot || "meal")} — ${escapeHtml(meal.recipe_name)}`).join("; ")}</p>`
        : "";
    openSheet({
        title: "Guided weekly plan",
        headerActions: `<button class="header-util" type="button" data-action="guidance-preferences">Preferences</button>`,
        body: `${existingPlanNote}<form id="guided-plan-form" class="auth-form" data-start="${weekStart}" data-end="${weekEnd}">${scopeSelector}<div class="item-accordion-list">${rows}</div><label class="check-row"><input type="checkbox" name="replace_existing" /><span>Replace matching scheduled slots</span></label><details class="item-edit-more"><summary>Temporary overrides</summary><div class="spacer-top">${["allergies", "excluded_ingredients", "equipment"].map((key) => `<label class="check-row"><input type="checkbox" data-guided-override="${key}" /><span>Override ${key.replaceAll("_", " ")}</span></label><label class="field"><span>${key.replaceAll("_", " ")}</span><input class="input" name="override_${key}" placeholder="Comma-separated" /></label>`).join("")}</div></details><label class="field"><span>Optional request for AI</span><textarea class="input" name="request" maxlength="800" rows="2" placeholder="e.g. include two vegetarian dinners"></textarea></label>${recipes.length ? "" : `<p class="tiny">No saved recipes yet — use AI suggestions or add recipes in Kitchen → Recipes.</p>`}</form>`,
        footer: `<button class="button button-secondary button-small" type="button" data-action="guided-ai-create">Suggest with AI</button><button class="button button-primary button-small" type="submit" form="guided-plan-form">Create draft</button>`,
    });
}

function selectedGuidedSavedItems(form) {
    return [...form.querySelectorAll(".guided-plan-row")].flatMap((row) => {
        const selection =
            row.querySelector('[name="recipe_choice"]')?.value || "";
        if (!selection) return [];
        const [recipe_id, recipe_revision_id] = selection.split("|");
        return [
            {
                date: row.dataset.guidedDate,
                meal_slot: row.querySelector('[name="meal_slot"]').value,
                servings: Number(row.querySelector('[name="servings"]').value),
                recipe_id,
                recipe_revision_id,
            },
        ];
    });
}

async function createGuidedDraftFromForm(form, mode, candidateItems) {
    const selectedScope =
        form.elements.scope?.value || state.guided.scope || "personal";
    const householdId =
        state.bootstrap?.household?.householdId ||
        state.bootstrap?.household?.id;
    const request = {
        start_date: form.dataset.start,
        end_date: form.dataset.end,
        timezone: state.bootstrap?.profile?.timezone || "UTC",
        scope: selectedScope,
        ...(selectedScope === "household" && householdId
            ? { household_id: householdId }
            : {}),
        mode,
        preferences_override: guidedPlanOverride(form),
        replace_existing: form.elements.replace_existing?.checked === true,
        idempotency_key: crypto.randomUUID(),
        items: candidateItems,
    };
    const result = await api("/api/app/planning/drafts", {
        method: "POST",
        body: JSON.stringify(request),
        keepPrevious: true,
    });
    state.guided.scope = selectedScope;
    closeAppDialog();
    await renderGuidedDraftReview(result.draft);
}

function savedRecipeChoices(currentId, currentRevision, recipes) {
    const current = `${currentId || ""}|${currentRevision || ""}`;
    return recipes
        .map((recipe) => {
            const value = `${recipe.id}|${recipe.recipe_revision_id}`;
            return `<option value="${escapeHtml(value)}" ${value === current ? "selected" : ""}>${escapeHtml(recipe.name)}</option>`;
        })
        .join("");
}

// S6 slice 3 — inline confirmations for Meal Plan flows, following
// S6 slice 1's pattern for the meal-draft Abandon fix: the native
// window.confirm() is gone from every Meal Plan flow in this slice
// (draft commit, draft cancel, grocery commit, swap apply, swap
// undo, guidance-preferences save). Where a JS-dialog handler is
// dismissed or never answers — automated browsers by default,
// WebViews without one — confirm() reads as "no" and the click
// silently no-ops. The confirmation is now in-dialog UI, identical
// everywhere and covered by the packaged-bundle e2e regressions.
// Two shapes: a single anchor button is hidden and an inline
// confirmation row takes its place (showInlineConfirm); the draft
// review's three-button action row is swapped whole
// (showPlanDraftInlineConfirm), so unsaved edits and scroll survive.
function showInlineConfirm(
    anchor,
    {
        note,
        confirmLabel,
        confirmAction,
        confirmAttrs = {},
        dismissLabel,
        destructive = false,
    },
) {
    if (!anchor || anchor.dataset.confirmPending) return;
    anchor.dataset.confirmPending = "true";
    anchor.style.display = "none";
    const { box, confirmButton } = buildInlineConfirmBox({
        note,
        confirmLabel,
        confirmAction,
        confirmAttrs,
        dismissLabel,
        destructive,
    });
    anchor.insertAdjacentElement("afterend", box);
    confirmButton.focus();
}

function buildInlineConfirmBox(options) {
    const {
        note,
        confirmLabel,
        confirmAction,
        confirmAttrs = {},
        dismissLabel,
        destructive = false,
    } = options;
    const box = document.createElement("div");
    box.className = "plan-inline-confirm";
    const noteElement = document.createElement("p");
    noteElement.className = destructive
        ? "plan-inline-note is-destructive"
        : "plan-inline-note";
    noteElement.setAttribute("role", "alert");
    noteElement.textContent = note;
    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = destructive
        ? "button button-primary plan-inline-confirm-danger"
        : "button button-primary";
    confirmButton.dataset.action = confirmAction;
    for (const [key, value] of Object.entries(confirmAttrs))
        confirmButton.dataset[key] = value;
    confirmButton.textContent = confirmLabel;
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "button button-secondary";
    dismissButton.dataset.action = "dismiss-plan-inline-confirm";
    dismissButton.textContent = dismissLabel;
    box.append(noteElement, confirmButton, dismissButton);
    return { box, confirmButton };
}

/**
 * In-card variant for the meal-details item cards (owner-approved
 * 2026-11-22): the confirmation takes its place inside the card
 * instead of replacing a hidden anchor button — the card's Remove
 * lives in the swipe tray, so there is no in-card button to hide.
 */
function showCardInlineConfirm(
    card,
    {
        note,
        confirmLabel,
        confirmAction,
        confirmAttrs = {},
        dismissLabel,
        destructive = false,
    },
) {
    if (!card || card.dataset.confirmPending) return;
    card.dataset.confirmPending = "true";
    const { box, confirmButton } = buildInlineConfirmBox({
        note,
        confirmLabel,
        confirmAction,
        confirmAttrs,
        dismissLabel,
        destructive,
    });
    card.append(box);
    confirmButton.focus();
}

function dismissInlineConfirm(button) {
    const box = button.closest(".plan-inline-confirm");
    if (box?.parentElement?.classList.contains("food-row")) {
        delete box.parentElement.dataset.confirmPending;
        box.remove();
        return;
    }
    const anchor = box?.previousElementSibling;
    if (anchor instanceof HTMLElement) {
        anchor.style.display = "";
        delete anchor.dataset.confirmPending;
        anchor.focus();
    }
    box?.remove();
}

function planDraftActionsMarkup(blockers) {
    return `<button class="button button-secondary" type="submit">Save edits and recheck</button><button class="button button-primary" type="button" data-action="guided-draft-commit" ${blockers.length ? "disabled" : ""}>Confirm plan</button><button class="button button-quiet" type="button" data-action="guided-draft-cancel">Cancel draft</button>`;
}

function showPlanDraftInlineConfirm(kind) {
    const actions = document.querySelector(
        "#guided-plan-edit-form .auth-actions",
    );
    if (!actions || actions.dataset.confirmKind) return;
    actions.dataset.confirmKind = kind;
    actions.innerHTML =
        kind === "commit"
            ? `<p class="plan-inline-note" role="alert">Confirm and schedule this plan? It will not be recorded as food eaten.</p><button class="button button-primary" type="button" data-action="guided-draft-commit-confirm">Yes, schedule plan</button><button class="button button-secondary" type="button" data-action="guided-draft-confirm-dismiss">Keep reviewing</button>`
            : `<p class="plan-inline-note is-destructive" role="alert">Cancel this plan draft? The calendar will not change.</p><button class="button button-primary plan-inline-confirm-danger" type="button" data-action="guided-draft-cancel-confirm">Yes, cancel draft</button><button class="button button-secondary" type="button" data-action="guided-draft-confirm-dismiss">Keep draft</button>`;
    actions
        .querySelector(
            '[data-action="guided-draft-commit-confirm"], [data-action="guided-draft-cancel-confirm"]',
        )
        ?.focus();
}

function dismissPlanDraftInlineConfirm() {
    const actions = document.querySelector(
        "#guided-plan-edit-form .auth-actions",
    );
    if (!actions) return;
    const blockers = (state.guided.draft?.items || []).flatMap(
        (item) => item.blockers || [],
    );
    delete actions.dataset.confirmKind;
    actions.innerHTML = planDraftActionsMarkup(blockers);
}

async function renderGuidedDraftReview(draft) {
    if (
        !state.guided.context ||
        state.guided.context.scope?.type !== draft.scope?.type
    ) {
        const scope =
            draft.scope?.type === "household" ? "household" : "personal";
        const context = await api(
            `/api/app/guidance/context?scope=${scope}&start=${draft.start_date}&end=${draft.end_date}`,
            { keepPrevious: true },
        );
        state.guided.context = context;
        state.guided.scope = scope;
    }
    state.guided.draft = draft;
    const recipes = state.guided.context?.saved_recipes || [];
    const blockers = draft.items.flatMap((item) => item.blockers || []);
    // S6 slice 3 (density): the recipe-proposal textarea renders only
    // where it can carry a proposal — generated items, and any item
    // in mixed mode (its source can switch to generated). A saved
    // item in a saved-only draft previously showed a large empty
    // disabled box: dead space with nothing to edit or read.
    const items = draft.items
        .map((item) => {
            const isGenerated = item.source_type === "generated";
            const sourceControl =
                draft.mode === "mixed"
                    ? `<label class="field"><span>Recipe source</span><select class="input" name="source_type"><option value="saved" ${isGenerated ? "" : "selected"}>Saved recipe</option><option value="generated" ${isGenerated ? "selected" : ""}>Recipe draft</option></select></label>`
                    : `<input type="hidden" name="source_type" value="${isGenerated ? "generated" : "saved"}" />`;
            const nutrition = item.nutrition?.per_serving || {};
            return `<div class="meal-card guided-draft-item" data-guided-item="${item.position}"><input type="hidden" name="date" value="${escapeHtml(item.date)}" /><div class="meal-card-head"><strong>${escapeHtml(formatDate(item.date, { weekday: true }))} · ${escapeHtml(item.meal_slot)}</strong><span>${escapeHtml(item.nutrition_status)}</span></div>${sourceControl}${!isGenerated || draft.mode === "mixed" ? `<label class="field"><span>Saved recipe</span><select class="input" name="recipe_choice"><option value="">Choose a saved recipe</option>${savedRecipeChoices(item.recipe_id, item.recipe_revision_id, recipes)}</select></label>` : ""}${isGenerated || draft.mode === "mixed" ? `<label class="field"><span>${isGenerated ? "Editable recipe proposal (nutrition is calculated separately)" : "Recipe proposal"}</span><textarea class="input" name="generated_recipe" rows="8" ${isGenerated ? "" : "disabled"}>${isGenerated ? escapeHtml(JSON.stringify(item.generated_recipe, null, 2)) : ""}</textarea></label>` : ""}<div class="meal-macros"><span class="macro-chip">${number(nutrition.calories)} kcal/serving</span><span class="macro-chip">P ${number(nutrition.protein_g, 1)}g</span><span class="macro-chip">C ${number(nutrition.carbs_g, 1)}g</span><span class="macro-chip">F ${number(nutrition.fat_g, 1)}g</span></div>${item.blockers?.length ? `<p class="error-text">Blocked: ${item.blockers.map(escapeHtml).join("; ")}</p>` : ""}${item.warnings?.length ? `<ul class="tiny">${item.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>` : ""}</div>`;
        })
        .join("");
    // Feature toggles (T7): the committed plan's grocery-review
    // step is a Plan → Groceries action; with Groceries off it hides
    // and the plan simply stands on its own.
    const groceryStep = featureFlags().groceries
        ? `<div class="auth-actions spacer-top"><button class="button button-primary" type="button" data-action="guided-groceries">Review groceries separately</button></div>`
        : "";
    const editForm =
        draft.status === "draft"
            ? `<form id="guided-plan-edit-form" class="auth-form" data-version="${draft.version}">${items}<div class="auth-actions">${planDraftActionsMarkup(blockers)}</div></form>`
            : `<div class="meal-groups">${items}</div>${groceryStep}<p class="tiny spacer-top">The plan is scheduled. Nothing has been logged as eaten, and no groceries have been added.</p>`;
    openDialog(
        draft.status === "committed" ? "Plan committed" : "Review meal plan",
        `<p>${draft.items.length} meal${draft.items.length === 1 ? "" : "s"} · ${escapeHtml(draft.start_date)} to ${escapeHtml(draft.end_date)}. ${draft.status === "draft" ? "Review every blocker and warning before confirming." : ""}</p>${editForm}`,
    );
}

async function previewGuidedGroceries() {
    const draft = state.guided.draft;
    if (!draft || draft.status !== "committed")
        throw new Error("Commit the plan before reviewing groceries.");
    const preview = await api(
        `/api/app/planning/drafts/${encodeURIComponent(draft.id)}/groceries`,
        { keepPrevious: true },
    );
    state.guided.groceries = preview;
    const suggestions = preview.suggestions || [];
    openDialog(
        "Review grocery suggestions",
        `<p>Select the items to add. This separate step will add only the checked items to your grocery list.</p>${suggestions.length ? `<div class="meal-groups">${suggestions.map((item) => `<label class="meal-card check-row guided-grocery-row"><input type="checkbox" data-guided-grocery-index="${item.index}" ${item.already_on_list ? "disabled" : "checked"} /><span><strong>${escapeHtml(item.name)}</strong>${pantryFlagMarkup(item.pantry_flag)}<small>${item.quantity == null ? "Quantity unavailable" : `${formatRecipeQuantity(item.quantity, item.unit) ?? number(item.quantity, 2)} ${escapeHtml(item.unit || "")}`} · ${escapeHtml((item.recipes || []).join(", "))}${item.already_on_list ? " · already on list" : ""}</small></span></label>`).join("")}</div>` : `<div class="empty-state"><div><h3>No quantity-based suggestions</h3><p>Ingredients without a known amount need manual entry.</p></div></div>`}<div class="auth-actions spacer-top"><button class="button button-primary" type="button" data-action="guided-grocery-commit" ${suggestions.length ? "" : "disabled"}>Add selected groceries</button></div><p class="tiny">This does not change pantry inventory or mark anything as eaten.</p>`,
    );
}

async function previewMealSwap(button) {
    const preview = await api(
        `/api/app/planning/${encodeURIComponent(button.dataset.id)}/swaps`,
        { keepPrevious: true },
    );
    const candidates = preview.candidates || [];
    const body = candidates.length
        ? `<div class="meal-groups">${candidates.map((item) => `<article class="meal-card swap-candidate"><div class="meal-card-head"><h3>${escapeHtml(item.recipe_name)}</h3><span>${escapeHtml(item.nutrition_status)}</span></div><p>${number(item.calories_per_serving)} kcal/serving (${item.calories_delta_per_serving == null ? "unknown change" : `${number(item.calories_delta_per_serving, 1)} kcal change`}) · Protein ${number(item.protein_g_per_serving, 1)}g (${item.protein_delta_per_serving == null ? "unknown change" : `${number(item.protein_delta_per_serving, 1)}g change`})</p>${item.warnings?.length ? `<p class="tiny">${item.warnings.map(escapeHtml).join("; ")}</p>` : ""}<button class="button button-secondary button-small" type="button" data-action="meal-swap-apply" data-meal-id="${escapeHtml(preview.planned_meal_id)}" data-version="${preview.expected_version}" data-recipe-id="${escapeHtml(item.recipe_id)}" data-revision-id="${escapeHtml(item.recipe_revision_id)}">Apply swap</button></article>`).join("")}</div>`
        : `<div class="empty-state"><div><h3>No suitable saved recipes</h3><p>Save another recipe with nutrition data to see swap choices.</p></div></div>`;
    openDialog(
        `Swap ${escapeHtml(preview.current.recipe_name)}`,
        `<p>Swap choices use the saved recipe library and your recorded preferences. Applying one requires a separate confirmation.</p>${body}`,
    );
}

// S6 slice 6 — Groceries grouping: items group by where they came
// from (the tightened mock groups its sections the same way a shopper
// scans the list; the real data dimension is source, not store aisle):
// meal-plan items first, then recipe items, then manual additions.
const GROCERY_GROUPS = [
    { key: "plan", label: "From meal plan" },
    { key: "recipe", label: "From recipe" },
    { key: "manual", label: "Added manually" },
];

function groceryItemGroup(item) {
    if (item.source_planned_meal_id) return "plan";
    if (item.source_recipe_id) return "recipe";
    return "manual";
}

// The pantry-presence flag (owner redesign, Nov 11; three-state
// system, Nov 13): ONE component on every surface that lists an item
// for an add decision — recipe ingredients, the grocery list, the
// plan shortfall rundown, the guided-plan preview. The server
// attaches `pantry_flag` (presence only — identity, never an
// amount): "have" (a non-depleted Pantry item matches), "none" (no
// match), or "listed" (already on the open grocery list — the state
// that outranks "have" at add moments). `pantry_flag: null` means
// the Pantry module is off and no flag renders at all. State is
// carried three ways at once — fill, mark, and word — and the flag
// states facts only: it is not a warning and carries no verdict
// about buying more or having "enough"; whether the user ran out is
// theirs to say, at the moment of the add (the run-out prompt
// below). Marks are small stroke SVGs in the app's icon vocabulary,
// never emoji; "none" is a quiet outline, never red.
const PANTRY_FLAG_CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#176b3a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>`;
const PANTRY_FLAG_CIRCLE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/></svg>`;
const PANTRY_FLAG_BASKET_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1.3 11a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8L5 8z"/><path d="M8.5 8L11 3.5M15.5 8L13 3.5"/></svg>`;

function pantryFlagMarkup(flag) {
    if (!flag) return "";
    if (flag.state === "have") {
        return `<span class="pantry-flag pantry-flag-have"${flag.pantry_item_id ? ` data-pantry-item-id="${escapeHtml(flag.pantry_item_id)}"` : ""}>${PANTRY_FLAG_CHECK_SVG}In your pantry</span>`;
    }
    if (flag.state === "listed") {
        return `<span class="pantry-flag pantry-flag-listed">${PANTRY_FLAG_BASKET_SVG}On your list</span>`;
    }
    if (flag.state === "none") {
        return `<span class="pantry-flag pantry-flag-none">${PANTRY_FLAG_CIRCLE_SVG}Not in pantry</span>`;
    }
    return "";
}

// Grocery rows render the same component from the list payload's
// flag (have / none — a row is on the list by definition, so
// "listed" never appears here). Payloads that predate the flag fall
// back to the shipped `pantry_match` badge semantics: matched or
// nothing.
function groceryPantryBadgeMarkup(item) {
    if (item.pantry_flag !== undefined)
        return pantryFlagMarkup(item.pantry_flag);
    if (!item.pantry_match) return "";
    return pantryFlagMarkup({
        state: "have",
        pantry_item_id: item.pantry_match.pantry_item_id,
    });
}

function pantryRunOutPromptKey(scope, pantryItemId) {
    return `${scope}:${pantryItemId}`;
}

function shouldShowPantryRunOutPrompt(scope, item) {
    return (
        Boolean(item?.pantry_match) &&
        !state.pantryRunOutPrompted.has(
            pantryRunOutPromptKey(scope, item.pantry_match.pantry_item_id),
        )
    );
}

function groceryPantryPromptMarkup(item, scope) {
    const pantryItemId = escapeHtml(item.pantry_match.pantry_item_id);
    return `<div class="grocery-pantry-prompt"><p class="grocery-pantry-prompt-note">${escapeHtml(item.name)} is shown in the pantry — did you run out?</p><button class="button button-primary button-small" type="button" data-action="pantry-ran-out" data-scope="${scope}" data-pantry-item-id="${pantryItemId}">Ran out</button><button class="button button-secondary button-small" type="button" data-action="pantry-still-have">Still have it</button></div>`;
}

// The prompt rides directly under the just-added item's row, in the
// surface's inline grammar (the remove/clear confirmations' shape,
// without their danger styling — running out is not an error). It is
// marked as asked BEFORE it renders, so no re-render or repeat add
// in this session can surface it twice for the same Pantry item.
function showPantryRunOutPrompt(scope, item) {
    if (!shouldShowPantryRunOutPrompt(scope, item)) return;
    const list = document.querySelector(
        `[data-grocery-scope="${CSS.escape(scope)}"]`,
    );
    const row = list?.querySelector(
        `[data-grocery-item-id="${CSS.escape(String(item.id))}"]`,
    );
    if (!row) return;
    state.pantryRunOutPrompted.add(
        pantryRunOutPromptKey(scope, item.pantry_match.pantry_item_id),
    );
    const template = document.createElement("template");
    template.innerHTML = groceryPantryPromptMarkup(item, scope).trim();
    const prompt = template.content.firstElementChild;
    if (!prompt) return;
    row.insertAdjacentElement("afterend", prompt);
    prompt.querySelector('[data-action="pantry-ran-out"]')?.focus();
}

let pendingPantryRunOutPrompts = [];

function showPendingPantryRunOutPrompts() {
    const pending = pendingPantryRunOutPrompts;
    pendingPantryRunOutPrompts = [];
    for (const entry of pending)
        showPantryRunOutPrompt(entry.scope, entry.item);
}

function groceryItemRowMarkup(item, scope, editable) {
    const detail = `${item.quantity == null ? "" : ` · ${formatRecipeQuantity(item.quantity, item.unit) ?? number(item.quantity, 2)} ${escapeHtml(item.unit || "")}`}${item.note ? ` · ${escapeHtml(item.note)}` : ""}${item.added_by ? ` · Added by ${escapeHtml(item.added_by)}` : ""}`;
    return `<article class="grocery-item-row ${item.purchased_at ? "is-purchased" : ""}" data-grocery-item-id="${escapeHtml(item.grocery_item_id)}" data-quantity="${escapeHtml(item.quantity ?? "")}" data-unit="${escapeHtml(item.unit || "")}" data-note="${escapeHtml(item.note || "")}"><label class="grocery-check"><input class="grocery-check-input" type="checkbox" data-action="toggle-grocery-purchased" data-id="${escapeHtml(item.grocery_item_id)}" data-version="${escapeHtml(item.version)}" data-scope="${scope}" ${item.purchased_at ? "checked" : ""} ${editable ? "" : "disabled"} aria-label="${escapeHtml(item.name)} purchased" /></label><div class="grocery-item-main" data-action="toggle-grocery-by-name"><strong>${escapeHtml(item.name)}</strong><span class="grocery-item-detail">${detail}</span>${groceryPantryBadgeMarkup(item)}</div>${editable ? `<div class="grocery-item-actions"><button class="button button-secondary button-small" type="button" data-action="edit-grocery" data-id="${escapeHtml(item.grocery_item_id)}" data-version="${escapeHtml(item.version)}" data-scope="${scope}">Edit</button><button class="button button-quiet button-small" type="button" data-action="remove-grocery" data-id="${escapeHtml(item.grocery_item_id)}" data-version="${escapeHtml(item.version)}" data-scope="${scope}">Remove</button></div>` : ""}</article>`;
}

// S6 slice 6 — inline confirmations for the Groceries destructive
// flows (remove item, clear purchased), following S6 slice 1's
// pattern: the native window.confirm() is gone from this surface —
// wherever that dialog is dismissed or never answered (automated
// browsers, WebViews without a JS-dialog handler) it reads as "no"
// and the click silently no-ops. The anchor button is hidden and an
// inline confirmation row takes its place after `insertAfter`; only
// the confirm click sends the request, and dismissing restores the
// anchor exactly (no re-render, scroll preserved).
function showGroceryInlineConfirm(
    anchor,
    insertAfter,
    { note, confirmLabel, confirmAction, confirmAttrs = {}, dismissLabel },
) {
    if (!anchor || !insertAfter || anchor.dataset.confirmPending) return;
    anchor.dataset.confirmPending = "true";
    anchor.style.display = "none";
    const box = document.createElement("div");
    box.className = "grocery-inline-confirm";
    const noteElement = document.createElement("p");
    noteElement.className = "grocery-inline-note";
    noteElement.setAttribute("role", "alert");
    noteElement.textContent = note;
    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className =
        "button button-primary grocery-inline-confirm-danger";
    confirmButton.dataset.action = confirmAction;
    for (const [key, value] of Object.entries(confirmAttrs))
        confirmButton.dataset[key] = value;
    confirmButton.textContent = confirmLabel;
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "button button-secondary";
    dismissButton.dataset.action = "dismiss-grocery-confirm";
    dismissButton.textContent = dismissLabel;
    box.append(noteElement, confirmButton, dismissButton);
    insertAfter.insertAdjacentElement("afterend", box);
    confirmButton.focus();
}

function dismissGroceryInlineConfirm(button) {
    const box = button.closest(".grocery-inline-confirm");
    const host = box?.previousElementSibling;
    const anchor = host?.querySelector?.("[data-confirm-pending]");
    if (anchor instanceof HTMLElement) {
        anchor.style.display = "";
        delete anchor.dataset.confirmPending;
        anchor.focus();
    }
    box?.remove();
}

// Grocery fix G1: a check-off updates the rendered list in place —
// the row's purchased styling, the version stamps the next toggle
// sends, the list header's checked count, the page heading's totals
// and the Clear-purchased button's presence/count — instead of
// rebuilding the whole view (the old renderRoute() call flickered
// and put scroll position at the rebuild's mercy on every tap).
// Counts are recounted from the DOM itself, so the headers can never
// drift from the rows on screen.
function syncGroceryPurchasedInPlace(input, updatedItem, purchased) {
    const row = input.closest(".grocery-item-row");
    if (!row) return;
    row.classList.toggle("is-purchased", purchased);
    const version = updatedItem?.version;
    if (version != null) {
        for (const stamped of row.querySelectorAll("[data-version]")) {
            stamped.dataset.version = String(version);
        }
    }
    const section = row.closest(".grocery-list");
    if (section) {
        const total = section.querySelectorAll(".grocery-item-row").length;
        const checked = section.querySelectorAll(
            ".grocery-item-row.is-purchased",
        ).length;
        const counts = section.querySelector(".grocery-list-counts");
        if (counts) {
            counts.textContent = `${total} item${total === 1 ? "" : "s"} · ${checked} checked`;
        }
        const actions = section.querySelector(".grocery-list-actions");
        let clear = actions?.querySelector('[data-action="clear-purchased"]');
        if (clear) {
            clear.dataset.count = String(checked);
            // The button leaves with the last purchased item — unless
            // its inline confirmation is open, in which case the
            // confirmation owns the button until it resolves.
            if (checked === 0 && !clear.dataset.confirmPending) {
                clear.remove();
            }
        } else if (checked > 0 && actions && !input.disabled) {
            // First item checked on an editable list: the button
            // appears with the same markup a fresh render emits.
            clear = document.createElement("button");
            clear.className = "button button-quiet button-small";
            clear.type = "button";
            clear.dataset.action = "clear-purchased";
            clear.dataset.scope = input.dataset.scope;
            clear.dataset.count = String(checked);
            clear.textContent = "Clear purchased";
            actions.append(clear);
        }
    }
    const view = row.closest(".groceries-view");
    if (view) {
        const totalAll = view.querySelectorAll(".grocery-item-row").length;
        const checkedAll = view.querySelectorAll(
            ".grocery-item-row.is-purchased",
        ).length;
        const summary = view.querySelector(".grocery-total-counts");
        if (summary) {
            summary.textContent = ` ${totalAll} item${totalAll === 1 ? "" : "s"} · ${checkedAll} checked.`;
        }
    }
}

// Grocery fix G2: shopping mode is a session-level preference. The
// flag survives in-app navigation and same-session reloads
// (sessionStorage), and the body class — the only thing the mode's
// CSS keys on — is applied solely while the groceries route is on
// screen, so its chrome (sidebar and bottom nav hidden, content
// centered) can never leak onto another surface.
const SHOPPING_MODE_STORAGE_KEY = "munch-shopping-mode";

function readShoppingModePreference() {
    try {
        return sessionStorage.getItem(SHOPPING_MODE_STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

function writeShoppingModePreference(enabled) {
    try {
        if (enabled) {
            sessionStorage.setItem(SHOPPING_MODE_STORAGE_KEY, "1");
        } else {
            sessionStorage.removeItem(SHOPPING_MODE_STORAGE_KEY);
        }
    } catch {
        // Storage unavailable (private WebView): the in-memory flag
        // still holds the mode for this page session.
    }
}

function applyShoppingModeChrome() {
    document.body.classList.toggle(
        "shopping-mode",
        Boolean(state.shoppingMode) && state.route === "groceries",
    );
}

// ---------------------------------------------------------------------
// Cross-work slice 5 (brief §3) — plan → pantry shortfall.
//
// The indicator is a dot on the Groceries nav tab plus a "!" badge
// beside the Groceries title (design authority §9: a dot or a small
// badge the user taps — never a banner). Both open the "Short for
// this week" rundown. The rundown only PROPOSES: items reach the
// grocery list solely through the Add taps below, which ride the
// existing POST /api/app/groceries/items path.

function shortfallWeekRange() {
    const today = dateInTimezone(state.bootstrap?.profile?.timezone || "UTC");
    const start = shiftDate(
        today,
        -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7),
    );
    return { start, end: shiftDate(start, 6) };
}

async function refreshShortfall() {
    const flags = featureFlags();
    if (!flags.plan || !flags.groceries || !flags.pantry) {
        state.shortfall = null;
        paintShortfallIndicator();
        return;
    }
    const { start, end } = shortfallWeekRange();
    try {
        const data = await api(
            `/api/app/planning/shortfall?start=${start}&end=${end}`,
        );
        state.shortfall = data.shortfall?.enabled ? data.shortfall : null;
    } catch {
        // A failed rundown reads as no indicator — never a stale dot.
        state.shortfall = null;
    }
    paintShortfallIndicator();
}

function paintShortfallIndicator() {
    const active = Boolean(state.shortfall?.items?.length);
    document.querySelectorAll('a[data-route="groceries"]').forEach((anchor) => {
        let dot = anchor.querySelector(".nav-shortfall-dot");
        if (active && !dot) {
            dot = document.createElement("span");
            dot.className = "nav-shortfall-dot";
            dot.setAttribute("aria-hidden", "true");
            anchor.append(dot);
        }
        if (!active && dot) dot.remove();
    });
}

function shortfallQty(value, unit) {
    return (
        formatRecipeQuantity(value, unit) ??
        String(Number(Number(value ?? 0).toFixed(2)))
    );
}

function shortfallRowMarkup(item, index) {
    const reasons = item.reasons
        .map((reason) =>
            reason.times > 1
                ? `${escapeHtml(reason.recipe_name)} ×${reason.times}`
                : escapeHtml(reason.recipe_name),
        )
        .join(" · ");
    const pantry =
        item.pantry_state === "none"
            ? "Pantry: none"
            : `Pantry: ~${shortfallQty(item.have_quantity, item.need_unit)}${item.need_unit ? ` ${escapeHtml(item.need_unit)}` : ""}`;
    const need = `need ~${shortfallQty(item.short_quantity, item.need_unit)}${item.need_unit ? ` ${escapeHtml(item.need_unit)}` : ""}`;
    // C2: a persistent contradiction between this row and its pantry
    // flag (flagged by the shortfall-check seat, recomputed once
    // server-side) is surfaced as a plain double-check note — the row
    // itself, its flag, and its Add action are unchanged.
    const contradiction = item.contradiction_flag
        ? `<span class="shortfall-contradiction">This row and its pantry flag disagree — worth a double-check before you buy.</span>`
        : "";
    // The presence flag rides beside the row's own pantry line and
    // stays a separate channel: the flag reports presence, the row
    // reports quantity. A row already on the list shows the "listed"
    // flag and NO Add button — it is already handled.
    const action = item.on_list
        ? ""
        : item.added
          ? `<button class="button button-secondary button-small" type="button" disabled>Added</button>`
          : `<button class="button button-secondary button-small" type="button" data-action="shortfall-add" data-index="${index}">Add</button>`;
    return `<div class="shortfall-row"><div class="shortfall-row-main"><strong>${escapeHtml(item.name)}</strong><span>${need} · ${reasons} · ${pantry}</span>${pantryFlagMarkup(item.pantry_flag)}${contradiction}</div>${action}</div>`;
}

function openShortfallDialog() {
    const items = state.shortfall?.items || [];
    if (!items.length) return;
    const rows = items
        .map((item, index) => shortfallRowMarkup(item, index))
        .join("");
    const remaining = items.some((item) => !item.added && !item.on_list);
    openDialog(
        "Short for this week",
        `<div class="shortfall-rows">${rows}</div>`,
        remaining
            ? `<div class="auth-actions spacer-top"><button class="button button-secondary" type="button" data-action="shortfall-add-all">Add all</button></div>`
            : "",
    );
}

async function addShortfallItems(items) {
    await api("/api/app/groceries/items", {
        method: "POST",
        body: JSON.stringify({
            scope: "personal",
            items: items.map((item) => ({
                name: item.name,
                quantity: item.short_quantity,
                unit: item.need_unit || undefined,
                source_planned_meal_id: item.planned_meal_id,
                note: item.reasons
                    .map((reason) => reason.recipe_name)
                    .join(", "),
            })),
        }),
    });
    for (const item of items) item.added = true;
}

async function renderGroceries() {
    setLoading("Loading grocery lists…");
    await refreshShortfall();
    const data = await planningData();
    // S6 slice 6 (density law): the list totals merge into the heading
    // line (the tightened mock carries the same facts in its meta row)
    // instead of a summary panel pushing the first items down.
    const allItems = (data.groceries || []).flatMap((list) => list.items);
    const totalPurchased = allItems.filter((item) => item.purchased_at).length;
    const listSummary = allItems.length
        ? ` ${allItems.length} item${allItems.length === 1 ? "" : "s"} · ${totalPurchased} checked.`
        : "";
    const lists = (data.groceries || [])
        .map((list) => {
            const editable = Boolean(data.permissions?.[list.scope]);
            const purchasedCount = list.items.filter(
                (item) => item.purchased_at,
            ).length;
            const listAddButton = editable
                ? `<button class="button button-primary button-small" type="button" data-action="add-grocery" data-scope="${list.scope}">Add item</button>`
                : "";
            const groups = GROCERY_GROUPS.map((group) => ({
                ...group,
                items: list.items.filter(
                    (item) => groceryItemGroup(item) === group.key,
                ),
            })).filter((group) => group.items.length);
            const groupedItems = groups
                .map(
                    (group) =>
                        `<div class="grocery-group"><div class="grocery-group-head"><h4>${group.label}</h4><span class="grocery-group-count">${group.items.length} item${group.items.length === 1 ? "" : "s"}</span></div><div class="grocery-items">${group.items.map((item) => groceryItemRowMarkup(item, list.scope, editable)).join("")}</div></div>`,
                )
                .join("");
            return `<section class="panel grocery-list" data-grocery-scope="${list.scope}"><div class="panel-title"><div><h3>${list.scope === "household" ? "Household list" : "Personal list"}</h3><span>${list.scope === "household" && data.permissions?.householdRole ? `${escapeHtml(data.permissions.householdRole)} · ` : ""}<span class="grocery-list-counts">${list.items.length} items · ${purchasedCount} checked</span></span></div><div class="auth-actions grocery-list-actions">${listAddButton}${editable && purchasedCount ? `<button class="button button-quiet button-small" type="button" data-action="clear-purchased" data-scope="${list.scope}" data-count="${purchasedCount}">Clear purchased</button>` : ""}</div></div>${list.items.length ? groupedItems : `<div class="empty-state"><div><h3>The list is empty</h3><p>Add an item manually or ask your AI assistant to record an explicit shopping need.</p>${editable ? `<div class="auth-actions spacer-top"><button class="button button-primary button-small" type="button" data-action="add-grocery" data-scope="${list.scope}">Add item</button></div>` : ""}</div></div>`}</section>`;
        })
        .join("");
    content.innerHTML = `<div class="operate-view groceries-view"><div class="page-heading"><div><h2>Groceries${state.shortfall?.items?.length ? `<button class="shortfall-badge" type="button" data-action="shortfall-open" aria-label="Short for this week — view the rundown">!</button>` : ""}</h2>${listSummary ? `<p><span class="grocery-total-counts">${listSummary.trim()}</span></p>` : ""}${state.shoppingMode ? `<p class="shopping-mode-caption">Shopping mode · larger tap targets</p>` : ""}</div><div class="auth-actions"><button class="button button-secondary button-small" type="button" data-action="shopping-mode" aria-pressed="${state.shoppingMode ? "true" : "false"}">${state.shoppingMode ? "Exit shopping mode" : "Shopping mode"}</button></div></div>${lists || `<section class="panel"><div class="empty-state"><div><h3>No grocery lists</h3><p>Grocery lists are not available for this account.</p></div></div></section>`}</div>`;
}

function cookCardActionsMarkup(cook) {
    const statusAction =
        cook.status === "active"
            ? '<button class="button button-secondary button-small" type="button" data-action="finish-cook" data-id="' +
              escapeHtml(cook.id) +
              '">Finish</button>'
            : '<button class="button button-secondary button-small" type="button" data-action="reopen-cook" data-id="' +
              escapeHtml(cook.id) +
              '">Reopen</button>';
    return (
        '<button class="button button-primary button-small" type="button" data-action="open-cook" data-id="' +
        escapeHtml(cook.id) +
        '">Open cook</button>' +
        statusAction
    );
}

function cookDetailActionsMarkup(cook) {
    const lifecycle =
        cook.status === "active"
            ? '<button class="button button-secondary button-small" type="button" data-action="finish-cook" data-id="' +
              escapeHtml(cook.id) +
              '">Finish</button>'
            : '<button class="button button-secondary button-small" type="button" data-action="reopen-cook" data-id="' +
              escapeHtml(cook.id) +
              '">Reopen</button>';
    return (
        '<button class="button button-secondary button-small" type="button" data-action="edit-cook" data-id="' +
        escapeHtml(cook.id) +
        '">Edit details</button>' +
        lifecycle +
        '<button class="button button-quiet button-small" type="button" data-action="repeat-cook" data-id="' +
        escapeHtml(cook.id) +
        '">Cook again</button>' +
        '<button class="button button-quiet button-small" type="button" data-action="delete-cook" data-id="' +
        escapeHtml(cook.id) +
        '">Delete</button>'
    );
}

function cookSummaryCard(cook) {
    const photo = cook.latest_photo_url
        ? '<img class="cook-card-photo" src="' +
          escapeHtml(cook.latest_photo_url) +
          '" alt="Saved photo from ' +
          escapeHtml(cook.title) +
          '" loading="lazy" />'
        : "";
    const sourceNote = cook.source_cook_id
        ? " · based on an earlier attempt"
        : "";
    const meta =
        escapeHtml(formatDate(cook.cook_date, { year: true })) +
        " · " +
        number(cook.photo_count) +
        " saved photo" +
        (Number(cook.photo_count) === 1 ? "" : "s") +
        sourceNote;
    return `<article class="cook-card cook-panel" data-cook-id="${escapeHtml(cook.id)}"><div class="cook-card-main">${photo}<div class="cook-card-copy"><span class="cook-status">${cook.status === "active" ? "Active" : "Finished"}</span><h3 class="cook-title">${escapeHtml(cook.title)}</h3><p class="cook-card-meta">${meta}</p>${cook.notes ? '<p class="cook-notes">' + escapeHtml(cook.notes) + "</p>" : ""}</div></div><div class="cook-card-actions-row"><div class="auth-actions cook-actions" data-cook-actions data-context="card" data-id="${escapeHtml(cook.id)}" data-status="${escapeHtml(cook.status)}">${cookCardActionsMarkup(cook)}</div><label class="cook-select"><input type="checkbox" data-cook-select="${escapeHtml(cook.id)}" aria-label="Select ${escapeHtml(cook.title)} for comparison" /> Compare</label></div></article>`;
}

async function renderCooks() {
    setLoading("Loading cook history…");
    const query = state.cookQuery.trim();
    const filters = state.cookFilters;
    const params = new URLSearchParams({
        status: filters.status || "all",
    });
    if (query) params.set("q", query);
    if (filters.dish) params.set("dish", filters.dish);
    if (filters.method) params.set("method", filters.method);
    if (filters.flavor) params.set("flavor", filters.flavor);
    if (filters.dateFrom) params.set("from", filters.dateFrom);
    if (filters.dateTo) params.set("to", filters.dateTo);
    const data = await api("/api/app/cooks?" + params.toString());
    const cooks = data.cooks || [];
    const active = cooks.filter((cook) => cook.status === "active");
    const finished = cooks.filter((cook) => cook.status !== "active");
    const hasFilters = Boolean(
        query ||
        filters.dish ||
        filters.method ||
        filters.flavor ||
        filters.dateFrom ||
        filters.dateTo ||
        filters.status !== "all",
    );
    const activeMarkup = active.length
        ? '<section class="panel"><div class="panel-title"><div><h3>Active cooks</h3><span>Continue an in-progress session</span></div><span class="source-chip source-saved">Live</span></div><div class="cook-list">' +
          active.map(cookSummaryCard).join("") +
          "</div></section>"
        : "";
    const historyMarkup = finished.length
        ? '<div class="cook-list">' +
          finished.map(cookSummaryCard).join("") +
          "</div>"
        : hasFilters
          ? '<div class="empty-state"><div><h3>No matching cooks</h3><p>Try another keyword, or clear the search and filters.</p><button class="button button-secondary button-small spacer-top" type="button" data-action="clear-cook-search">Clear search</button></div></div>'
          : active.length
            ? '<p class="cook-none-line">No finished cooks yet.</p>'
            : '<div class="empty-state"><div><h3>No cooks yet</h3><p>Start before cooking, add a photo and message while cooking, or record a past attempt.</p><button class="button button-primary button-small spacer-top" type="button" data-action="new-cook">Start your first cook</button></div></div>';
    content.innerHTML = `<div class="operate-view cooks-view">${kitchenHubTabsMarkup("cooks")}<div class="page-heading"><div><h2>Cooks</h2></div><div class="auth-actions"><button class="button button-primary button-small" type="button" data-action="new-cook">Start cook</button><button class="button button-secondary button-small" type="button" data-action="compare-cooks">Compare selected</button></div></div>${activeMarkup}<section class="panel cook-search-panel"><form id="cook-search-form" class="cook-search-form"><div class="cook-search-row"><label class="field cook-search-query"><span>Search history</span><input class="input" name="query" type="search" value="${escapeHtml(state.cookQuery)}" placeholder="Search wings, notes, updates…" autocomplete="off" /></label><button class="button button-primary button-small" type="submit">Search history</button></div><details class="cook-filters"${hasFilters ? " open" : ""}><summary>Filters${[filters.dish, filters.method, filters.flavor, filters.dateFrom, filters.dateTo].filter(Boolean).length + (filters.status !== "all" ? 1 : 0) ? ` · ${[filters.dish, filters.method, filters.flavor, filters.dateFrom, filters.dateTo].filter(Boolean).length + (filters.status !== "all" ? 1 : 0)} set` : ""}</summary><div class="cook-filter-grid"><label class="field"><span>Dish</span><input class="input" name="dish" value="${escapeHtml(filters.dish)}" placeholder="Dish" /></label><label class="field"><span>Method</span><input class="input" name="method" value="${escapeHtml(filters.method)}" placeholder="Method" /></label><label class="field"><span>Flavor / seasoning</span><input class="input" name="flavor" value="${escapeHtml(filters.flavor)}" placeholder="Flavor / seasoning" /></label><label class="field"><span>Status</span><select name="status" aria-label="Cook status"><option value="all" ${filters.status === "all" ? "selected" : ""}>All statuses</option><option value="active" ${filters.status === "active" ? "selected" : ""}>Active</option><option value="finished" ${filters.status === "finished" ? "selected" : ""}>Finished</option></select></label><label class="field"><span>From</span><input class="input" name="date_from" type="date" value="${escapeHtml(filters.dateFrom)}" /></label><label class="field"><span>To</span><input class="input" name="date_to" type="date" value="${escapeHtml(filters.dateTo)}" /></label></div></details>${hasFilters ? '<div class="auth-actions cook-search-actions"><button class="button button-quiet button-small" type="button" data-action="clear-cook-search">Clear search</button></div>' : ""}</form></section><section class="panel"><div class="panel-title"><div><h3>${hasFilters ? "Matching history" : "Recent history"}</h3><span>${cooks.length} cook${cooks.length === 1 ? "" : "s"}</span></div></div>${historyMarkup}</section></div>`;
}

function cookDishFormMarkup() {
    return `<div class="cook-create-dish" data-cook-dish><div class="panel-title"><h3>Dish</h3><span>Labels and actual ingredients are editable later.</span></div><label class="field"><span>Dish name</span><input name="dish_name" maxlength="200" placeholder="Wings, mac and cheese…" required /></label><div class="meal-composer-grid"><label class="field"><span>Method</span><input name="method" maxlength="500" placeholder="Smoked, grilled…" /></label><label class="field"><span>Flavor</span><input name="flavor" maxlength="500" placeholder="Lemon pepper, spicy…" /></label><label class="field"><span>Cut / ingredient</span><input name="ingredient_or_cut" maxlength="500" placeholder="Bone-in thighs…" /></label><label class="field"><span>Equipment</span><input name="equipment" maxlength="500" placeholder="Pellet smoker…" /></label></div><label class="field"><span>Actual ingredients (optional, one per line)</span><textarea name="actual_ingredients" rows="2" maxlength="6000" placeholder="Chicken wings\nLemon pepper\nOil"></textarea></label></div>`;
}

function openCookCreate() {
    const scopeOptions = state.bootstrap?.capabilities?.householdCookWrite
        ? '<label class="field"><span>Save to</span><select name="scope"><option value="personal">Personal cooks</option><option value="household">Household cooks</option></select></label>'
        : '<input type="hidden" name="scope" value="personal" />';
    openDialog(
        "Start a cook",
        `<form id="cook-create-form" class="auth-form" enctype="multipart/form-data"><p>Create a cook before, during, or after the fact. This does not log a meal or change pantry inventory.</p>${scopeOptions}<label class="field"><span>Cook title</span><input name="title" maxlength="200" placeholder="Smoked lemon pepper wings" required /></label><div class="meal-composer-grid"><label class="field"><span>Date</span><input name="cook_date" type="date" value="${escapeHtml(state.date)}" required /></label><label class="field"><span>Timezone</span><input name="timezone" value="${escapeHtml(state.bootstrap?.profile?.timezone || "UTC")}" maxlength="100" /></label></div><section id="cook-create-dishes" class="cook-create-dishes">${cookDishFormMarkup()}</section><button class="button button-quiet button-small" type="button" data-action="add-cook-dish">Add another dish</button><label class="field"><span>What are you doing?</span><textarea name="message" rows="3" maxlength="20000" placeholder="I’m starting these wings. I heated the grill to 250°F a couple minutes ago."></textarea></label><div class="field">${photoCaptureMarkup({ name: "photos", label: "Photos", multiple: true })}<small class="tiny">JPEG, PNG, or WebP; up to 8 MB each. Notes are kept if a photo transfer fails.</small></div><button class="button button-primary" type="submit">Create cook</button></form>`,
    );
}

function cookTimelineMarkup(detail) {
    if (!detail.events?.length)
        return '<div class="empty-state"><div><strong>No timeline events yet.</strong><p>Describe what happened in the update box and Munch will append supported events.</p></div></div>';
    const rows = detail.events
        .map(
            (event) =>
                '<article class="cook-event-row"><div><strong>' +
                escapeHtml(String(event.event_type).replaceAll("_", " ")) +
                "</strong><small>" +
                escapeHtml(formatTime(event.event_at, detail.cook.timezone)) +
                " · submitted " +
                escapeHtml(
                    formatTime(event.submitted_at, detail.cook.timezone),
                ) +
                (event.time_precision === "approximate"
                    ? " · approximate"
                    : "") +
                "</small></div><p>" +
                escapeHtml(event.note || event.original_message || "No note") +
                (event.relative_phrase
                    ? ' <span class="tiny">(' +
                      escapeHtml(event.relative_phrase) +
                      ")</span>"
                    : "") +
                (event.setpoint_temperature != null
                    ? " · setpoint " +
                      number(event.setpoint_temperature, 1) +
                      "°" +
                      escapeHtml(event.setpoint_unit || "")
                    : "") +
                (event.ambient_temperature != null
                    ? " · environment " +
                      number(event.ambient_temperature, 1) +
                      "°" +
                      escapeHtml(event.ambient_unit || "")
                    : "") +
                (event.internal_temperature != null
                    ? " · internal " +
                      number(event.internal_temperature, 1) +
                      "°" +
                      escapeHtml(event.internal_unit || "")
                    : "") +
                '</p><button class="button button-quiet button-small" type="button" data-action="edit-cook-event" data-id="' +
                escapeHtml(event.id) +
                '" data-cook-id="' +
                escapeHtml(detail.cook.id) +
                '">Correct</button></article>',
        )
        .join("");
    return '<div class="cook-timeline">' + rows + "</div>";
}

function cookModeIngredientLabel(ingredient) {
    if (typeof ingredient === "string") return ingredient;
    const parts = [
        ingredient.quantity != null
            ? `${formatRecipeQuantity(ingredient.quantity, ingredient.unit) ?? number(ingredient.quantity, 3)}${ingredient.unit ? ` ${ingredient.unit}` : ""}`
            : "",
        ingredient.name || "Ingredient",
        ingredient.preparation ? `(${ingredient.preparation})` : "",
    ].filter(Boolean);
    return parts.join(" ");
}

// Recipe experience R2 — cook mode. A dish started from a recipe
// carries recipe_progress (steps pinned from the revision + checked
// positions); the panel renders it as two checklists with the current
// step obvious, and — once every step is checked — offers Log recipe
// and Finish cook. State persists server-side on the dish; this panel
// only renders and toggles it.
function cookModeMarkup(detail) {
    const sessions = (detail.dishes || []).filter(
        (dish) => dish.recipe_progress,
    );
    if (!sessions.length) return "";
    return sessions
        .map((dish) => {
            const progress = dish.recipe_progress;
            const steps = progress.steps || [];
            const checkedSteps = new Set(progress.checked_steps || []);
            const checkedIngredients = new Set(
                progress.checked_ingredients || [],
            );
            const currentStep = steps.findIndex(
                (_, index) => !checkedSteps.has(index),
            );
            const allStepsDone =
                steps.length > 0 && checkedSteps.size >= steps.length;
            const ingredients = (dish.actual_ingredients || [])
                .map((ingredient, index) => {
                    const checked = checkedIngredients.has(index);
                    return `<label class="cook-mode-row${checked ? " is-checked" : ""}"><input type="checkbox" class="cook-mode-check" data-kind="ingredients" data-cook-id="${escapeHtml(detail.cook.id)}" data-dish-id="${escapeHtml(dish.id)}" data-index="${index}" ${checked ? "checked" : ""} /><span>${escapeHtml(cookModeIngredientLabel(ingredient))}</span></label>`;
                })
                .join("");
            const stepRows = steps
                .map((step, index) => {
                    const checked = checkedSteps.has(index);
                    const current = index === currentStep;
                    return `<label class="cook-mode-row cook-mode-step${checked ? " is-checked" : ""}${current ? " is-current" : ""}"><input type="checkbox" class="cook-mode-check" data-kind="steps" data-cook-id="${escapeHtml(detail.cook.id)}" data-dish-id="${escapeHtml(dish.id)}" data-index="${index}" ${checked ? "checked" : ""} /><span class="cook-mode-step-number">${index + 1}</span><span class="cook-mode-step-text">${escapeHtml(step)}${current ? ' <span class="cook-mode-current-tag">Up next</span>' : ""}</span></label>`;
                })
                .join("");
            const finishBlock =
                allStepsDone && detail.cook.status === "active"
                    ? `<div class="cook-mode-finish"><p><strong>Every step is checked off.</strong></p><div class="auth-actions" data-cook-actions data-context="detail" data-id="${escapeHtml(detail.cook.id)}" data-status="${escapeHtml(detail.cook.status)}"><button class="button button-primary" type="button" data-action="log-recipe" data-from-pantry="1" data-id="${escapeHtml(dish.recipe_id)}" data-revision="${escapeHtml(dish.recipe_revision_id)}">Log recipe</button><button class="button button-secondary" type="button" data-action="finish-cook" data-id="${escapeHtml(detail.cook.id)}">Finish cook</button></div></div>`
                    : "";
            return `<section class="cook-detail-section cook-mode" data-cook-mode data-dish-id="${escapeHtml(dish.id)}"><div class="panel-title"><div><h3>Cook mode</h3><span data-cook-mode-progress>${checkedIngredients.size} of ${(dish.actual_ingredients || []).length} ingredients · ${checkedSteps.size} of ${steps.length} steps</span></div></div>${ingredients ? `<h4 class="cook-mode-heading">Ingredients</h4><div class="cook-mode-list">${ingredients}</div>` : ""}${steps.length ? `<h4 class="cook-mode-heading">Steps</h4><div class="cook-mode-list">${stepRows}</div>` : `<p class="tiny">This recipe has no recorded steps.</p>`}${finishBlock}</section>`;
        })
        .join("");
}

// Recompute a cook-mode panel's row states + progress line + finish
// block after a toggle, without re-fetching (the cook dialog keeps
// its scroll position mid-cook).
function refreshCookModePanel(panel) {
    const boxes = [...panel.querySelectorAll(".cook-mode-check")];
    const ingredientBoxes = boxes.filter(
        (box) => box.dataset.kind === "ingredients",
    );
    const stepBoxes = boxes.filter((box) => box.dataset.kind === "steps");
    for (const box of boxes) {
        box.closest(".cook-mode-row")?.classList.toggle(
            "is-checked",
            box.checked,
        );
    }
    const currentStep = stepBoxes.findIndex((box) => !box.checked);
    stepBoxes.forEach((box, index) => {
        const row = box.closest(".cook-mode-row");
        if (!row) return;
        const isCurrent = index === currentStep;
        row.classList.toggle("is-current", isCurrent);
        const tag = row.querySelector(".cook-mode-current-tag");
        if (isCurrent && !tag) {
            row.querySelector(".cook-mode-step-text")?.insertAdjacentHTML(
                "beforeend",
                ' <span class="cook-mode-current-tag">Up next</span>',
            );
        }
        if (!isCurrent && tag) tag.remove();
    });
    const progress = panel.querySelector("[data-cook-mode-progress]");
    if (progress) {
        progress.textContent = `${ingredientBoxes.filter((box) => box.checked).length} of ${ingredientBoxes.length} ingredients · ${stepBoxes.filter((box) => box.checked).length} of ${stepBoxes.length} steps`;
    }
    // The finish block depends on server-rendered cook status, so a
    // final-step toggle re-opens the cook to render it authoritatively.
    return stepBoxes.length > 0 && stepBoxes.every((box) => box.checked);
}

// The one cook-update form. On a completed cook it renders as the
// detail's bottom section; on an active cook it opens as a sheet —
// the same markup and the same cook-update-form submit branch either
// way, so the payload (timezone, message, photos) never forks.
function cookUpdateFormMarkup(cook, { message = "" } = {}) {
    return `<form id="cook-update-form" class="auth-form" data-id="${escapeHtml(cook.id)}" enctype="multipart/form-data"><input type="hidden" name="timezone" value="${escapeHtml(cook.timezone)}" /><label class="field"><span>What happened?</span><textarea name="message" rows="3" maxlength="20000" placeholder="A couple minutes ago I wrapped the wings. Internal temp was 155°F.">${escapeHtml(message)}</textarea></label><div class="field">${photoCaptureMarkup({ name: "photos", label: "Add photos", multiple: true })}</div><button class="button button-primary" type="submit">Record update</button></form>`;
}

// The active-cook update strip (tools-to-top N5): a one-line field,
// the camera, and the door to the full form, pinned directly under
// the header/checklist where the cook is working — instead of a form
// parked below Dishes, Photos, and the whole Timeline. Its form is a
// second door into the same update submit branch, with the identical
// field contract (timezone, message, photos).
function cookUpdateStripMarkup(cook) {
    return `<section class="cook-detail-section cook-update-strip-section"><form id="cook-update-strip-form" class="cook-update-strip" data-id="${escapeHtml(cook.id)}" enctype="multipart/form-data"><input type="hidden" name="timezone" value="${escapeHtml(cook.timezone)}" /><label class="cook-update-strip-field"><span class="sr-only">What happened?</span><input name="message" type="text" maxlength="20000" placeholder="What happened?" autocomplete="off" /></label>${photoCaptureMarkup({ name: "photos", multiple: true, compact: true })}<button class="button button-quiet" type="button" data-action="open-cook-update-form" data-id="${escapeHtml(cook.id)}">Full form</button><button class="button button-primary" type="submit">Record</button></form></section>`;
}

// The full update form as a sheet, carrying over whatever the strip
// already holds — typed text and chosen photos — so moving up to the
// full form mid-entry loses nothing.
function openCookUpdateForm(cook, { message = "", files = [] } = {}) {
    openDialog("Record an update", cookUpdateFormMarkup(cook, { message }));
    if (files.length) {
        const control = dialog.querySelector("[data-photo-capture]");
        if (control) setPhotoCaptureFiles(control, files);
    }
}

function cookDetailMarkup(detail) {
    const cook = detail.cook;
    const photoMarkup = detail.media?.length
        ? '<div class="cook-gallery">' +
          detail.media
              .map(
                  (photo) =>
                      '<figure><a href="' +
                      escapeHtml(photo.url) +
                      '" target="_blank" rel="noopener noreferrer" aria-label="Open original cook photo"><img src="' +
                      escapeHtml(photo.url) +
                      '" alt="' +
                      escapeHtml(
                          photo.caption || photo.file_name || "Cook photo",
                      ) +
                      '" loading="lazy" /></a><figcaption>' +
                      escapeHtml(photo.file_name || "Saved photo") +
                      "</figcaption></figure>",
              )
              .join("") +
          "</div>"
        : '<p class="tiny">No saved photos yet.</p>';
    const dishes = detail.dishes
        .map(
            (dish) =>
                '<article class="cook-dish"><div class="cook-dish-main"><strong>' +
                escapeHtml(dish.name) +
                "</strong><span>" +
                escapeHtml(
                    [
                        dish.method,
                        dish.flavor,
                        dish.equipment,
                        dish.ingredient_or_cut,
                    ]
                        .filter(Boolean)
                        .join(" · ") || "No labels yet",
                ) +
                "</span>" +
                (dish.recipe_id
                    ? "<small>Linked recipe revision " +
                      escapeHtml(dish.recipe_revision_id || "") +
                      "</small>"
                    : "") +
                '</div><div class="auth-actions cook-dish-actions">' +
                '<button class="button button-quiet button-small" type="button" data-action="edit-cook-dish" data-id="' +
                escapeHtml(dish.id) +
                '" data-cook-id="' +
                escapeHtml(detail.cook.id) +
                '" data-cook-version="' +
                escapeHtml(detail.cook.version) +
                '">Edit dish</button>' +
                (dish.recipe_id
                    ? '<button class="button button-quiet button-small" type="button" data-action="log-cook-dish" data-from-pantry="1" data-id="' +
                      escapeHtml(dish.recipe_id) +
                      '" data-revision="' +
                      escapeHtml(dish.recipe_revision_id || "") +
                      '">Log eaten portion</button>'
                    : "") +
                "</div></article>",
        )
        .join("");
    const outcome =
        (detail.outcomes || []).find((item) => item.dish_id == null) ||
        detail.outcomes?.[0];
    const updateMarkup = detail.updates?.length
        ? '<details class="cook-original"><summary>Original updates (' +
          detail.updates.length +
          ")</summary>" +
          detail.updates
              .map(
                  (update) =>
                      "<p><strong>" +
                      escapeHtml(
                          formatTime(update.submitted_at, cook.timezone),
                      ) +
                      "</strong> · " +
                      escapeHtml(update.source) +
                      " · " +
                      escapeHtml(update.raw_message) +
                      (update.media_status === "failed"
                          ? ' <span class="error-text">Photo needs retry</span>'
                          : "") +
                      "</p>",
              )
              .join("") +
          "</details>"
        : "";
    const charLines = Object.entries(outcome?.characteristics || {})
        .map(([k, v]) => `${k.replaceAll("_", " ")}: ${v}`)
        .join("\n");
    return `<div class="cook-detail-view"><div class="cook-detail-head"><div class="auth-actions cook-actions" data-cook-actions data-context="detail" data-id="${escapeHtml(cook.id)}" data-status="${escapeHtml(cook.status)}">${cookDetailActionsMarkup(cook)}</div></div>${cook.original_message ? '<details class="cook-original"><summary>Original context</summary><p>' + escapeHtml(cook.original_message) + "</p></details>" : ""}<div data-cook-pane="timeline">${cookModeMarkup(detail)}${cook.status === "active" ? cookUpdateStripMarkup(cook) : ""}<section class="cook-detail-section"><div class="panel-title"><div><h3>Timeline</h3><span>${detail.events.length} event${detail.events.length === 1 ? "" : "s"}</span></div></div>${cookTimelineMarkup(detail)}</section>${cook.status === "active" ? "" : `<section class="cook-detail-section"><div class="panel-title"><div><h3>Record an update</h3></div></div>${cookUpdateFormMarkup(cook)}</section>`}${updateMarkup}</div><div data-cook-pane="dishes" hidden><section class="cook-detail-section"><div class="panel-title"><div><h3>Dishes</h3><span>${detail.dishes.length} recorded</span></div></div><div class="cook-dishes">${dishes}</div></section><section class="cook-detail-section"><div class="panel-title"><div><h3>Photos</h3><span>${detail.media.length} saved</span></div></div>${photoMarkup}</section></div><div data-cook-pane="result" hidden><section class="cook-detail-section"><form id="cook-outcome-form" class="auth-form" data-id="${escapeHtml(cook.id)}" data-version="${escapeHtml(outcome?.version || "")}"><label class="field"><span>Feedback</span><textarea name="written_feedback" rows="3" maxlength="20000" placeholder="What did it taste and feel like?">${escapeHtml(outcome?.written_feedback || "")}</textarea></label><div class="item-edit-grid-2"><label class="field"><span>Overall assessment (1–5)</span><input name="overall_assessment" type="number" min="1" max="5" step="0.1" value="${escapeHtml(outcome?.overall_assessment || "")}" /></label><label class="checkbox-row" style="align-self:end"><input name="is_preferred" type="checkbox" ${outcome?.is_preferred ? "checked" : ""} /> Preferred attempt</label></div><label class="field"><span>Notes by trait (one per line, e.g. Smoke: medium)</span><textarea name="characteristics" rows="2" maxlength="4000" placeholder="Smoke: medium\nCrust: crisp">${escapeHtml(charLines)}</textarea></label><label class="field"><span>What worked</span><textarea name="worked" rows="2" maxlength="10000">${escapeHtml(outcome?.worked || "")}</textarea></label><label class="field"><span>What disappointed you</span><textarea name="disappointed" rows="2" maxlength="10000">${escapeHtml(outcome?.disappointed || "")}</textarea></label><label class="field"><span>Change next time</span><textarea name="next_time_notes" rows="2" maxlength="10000">${escapeHtml(outcome?.next_time_notes || "")}</textarea></label><div class="auth-actions"><button class="button button-primary" type="submit">Save result</button><button class="button button-secondary button-small" type="button" data-action="cook-recipe-draft" data-id="${escapeHtml(cook.id)}">Save as recipe</button><button class="button button-secondary button-small" type="button" data-action="set-preferred-cook" data-id="${escapeHtml(cook.id)}">Set preferred</button></div></form></section></div></div>`;
}

function formatCookIngredientsLines(items) {
    return (Array.isArray(items) ? items : [])
        .map((item) => {
            if (typeof item === "string") return item;
            if (!item || typeof item !== "object") return "";
            const qty = item.quantity != null ? String(item.quantity) : "";
            const unit = item.unit ? String(item.unit) : "";
            const name = item.name ? String(item.name) : "";
            return [qty, unit, name].filter(Boolean).join(" ").trim();
        })
        .filter(Boolean)
        .join("\n");
}

function parseCookIngredientsInput(raw) {
    const text = String(raw || "").trim();
    if (!text) return [];
    if (text.startsWith("[")) {
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) return parsed;
        } catch {
            // fall through to line parser
        }
    }
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((name) => ({ name }));
}

function parseCookCharacteristicsInput(raw) {
    const text = String(raw || "").trim();
    if (!text) return {};
    if (text.startsWith("{")) {
        try {
            const parsed = JSON.parse(text);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
                return parsed;
        } catch {
            // fall through to line parser
        }
    }
    const out = {};
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const sep = trimmed.indexOf(":");
        if (sep > 0) {
            const key = trimmed
                .slice(0, sep)
                .trim()
                .toLowerCase()
                .replace(/\s+/g, "_");
            const val = trimmed.slice(sep + 1).trim();
            if (key && val) out[key] = val;
        } else {
            out[trimmed.toLowerCase().replace(/\s+/g, "_")] = true;
        }
    }
    return out;
}

function openCookDishEditor(dish, cookId, cookVersion) {
    const ingredientLines = formatCookIngredientsLines(dish.actual_ingredients);
    openSheet({
        title: "Edit cook dish",
        body: `<form id="cook-dish-edit-form" class="auth-form" data-id="${escapeHtml(dish.id)}" data-cook-id="${escapeHtml(cookId)}" data-cook-version="${escapeHtml(cookVersion)}"><label class="field"><span>Dish name</span><input name="name" maxlength="200" value="${escapeHtml(dish.name)}" required /></label><div class="item-edit-grid-2"><label class="field"><span>Method</span><input name="method" maxlength="500" value="${escapeHtml(dish.method || "")}" /></label><label class="field"><span>Flavor</span><input name="flavor" maxlength="500" value="${escapeHtml(dish.flavor || "")}" /></label><label class="field"><span>Cut / ingredient</span><input name="ingredient_or_cut" maxlength="500" value="${escapeHtml(dish.ingredient_or_cut || "")}" /></label><label class="field"><span>Equipment</span><input name="equipment" maxlength="500" value="${escapeHtml(dish.equipment || "")}" /></label></div><label class="field"><span>Dish notes</span><textarea name="notes" rows="2" maxlength="20000">${escapeHtml(dish.notes || "")}</textarea></label><label class="field"><span>Actual ingredients (one per line)</span><textarea name="actual_ingredients" rows="5" maxlength="20000" placeholder="2 lb chicken wings\n1 tbsp olive oil">${escapeHtml(ingredientLines)}</textarea></label></form>`,
        footer: `<button class="button button-quiet button-small" type="button" data-action="close-dialog">Cancel</button><button class="button button-primary button-small" type="submit" form="cook-dish-edit-form">Save dish</button>`,
    });
}

async function openCook(id) {
    const detail = await api("/api/app/cooks/" + encodeURIComponent(id));
    const cook = detail.cook;
    const tabs = `<div class="sheet-tabs" role="tablist"><button class="sheet-tab is-active" type="button" role="tab" aria-selected="true" data-action="cook-tab" data-tab="timeline">Timeline</button><button class="sheet-tab" type="button" role="tab" aria-selected="false" data-action="cook-tab" data-tab="dishes">Dishes &amp; Photos</button><button class="sheet-tab" type="button" role="tab" aria-selected="false" data-action="cook-tab" data-tab="result">Result</button></div>`;
    openSheet({
        title: cook.title,
        subtitle: `${escapeHtml(cook.status === "active" ? "Active cook" : "Completed cook")} · ${escapeHtml(formatDate(cook.cook_date, { year: true }))}`,
        tabs,
        body: cookDetailMarkup(detail),
    });
}

function openCookEdit(cook) {
    openDialog(
        "Edit cook details",
        `<form id="cook-edit-form" class="auth-form" data-id="${escapeHtml(cook.id)}" data-version="${escapeHtml(cook.version)}"><label class="field"><span>Title</span><input name="title" maxlength="200" value="${escapeHtml(cook.title)}" required /></label><div class="meal-composer-grid"><label class="field"><span>Date</span><input name="cook_date" type="date" value="${escapeHtml(cook.cook_date)}" required /></label><label class="field"><span>Status</span><select name="status"><option value="active" ${cook.status === "active" ? "selected" : ""}>Active</option><option value="finished" ${cook.status === "finished" ? "selected" : ""}>Finished</option></select></label></div><label class="field"><span>Notes</span><textarea name="notes" rows="4" maxlength="20000">${escapeHtml(cook.notes || "")}</textarea></label><button class="button button-primary" type="submit">Save details</button></form>`,
    );
}

function openCookEventEditor(eventRecord, cookId) {
    const localTime = eventRecord.event_at
        ? new Date(eventRecord.event_at).toISOString().slice(0, 16)
        : "";
    const types = [
        "preparation",
        "preheat",
        "food_on",
        "temperature_change",
        "wrap",
        "sauce",
        "remove",
        "rest",
        "taste",
        "note",
        "custom",
    ];
    openDialog(
        "Correct timeline event",
        `<form id="cook-event-edit-form" class="auth-form" data-id="${escapeHtml(eventRecord.id)}" data-cook-id="${escapeHtml(cookId)}" data-version="${escapeHtml(eventRecord.version)}"><label class="field"><span>Event</span><select name="event_type">${types.map((type) => '<option value="' + type + '" ' + (eventRecord.event_type === type ? "selected" : "") + ">" + type.replaceAll("_", " ") + "</option>").join("")}</select></label><label class="field"><span>Event time (UTC)</span><input name="event_at" type="datetime-local" value="${escapeHtml(localTime)}" required /></label><label class="field"><span>Note</span><textarea name="note" rows="3" maxlength="20000">${escapeHtml(eventRecord.note || eventRecord.original_message || "")}</textarea></label><div class="meal-composer-grid"><label class="field"><span>Setpoint</span><input name="setpoint_temperature" type="number" step="0.1" value="${escapeHtml(eventRecord.setpoint_temperature ?? "")}" /></label><label class="field"><span>Setpoint unit</span><select name="setpoint_unit"><option value="F" ${eventRecord.setpoint_unit === "F" ? "selected" : ""}>°F</option><option value="C" ${eventRecord.setpoint_unit === "C" ? "selected" : ""}>°C</option></select></label><label class="field"><span>Cooking environment</span><input name="ambient_temperature" type="number" step="0.1" value="${escapeHtml(eventRecord.ambient_temperature ?? "")}" /></label><label class="field"><span>Environment unit</span><select name="ambient_unit"><option value="F" ${eventRecord.ambient_unit === "F" ? "selected" : ""}>°F</option><option value="C" ${eventRecord.ambient_unit === "C" ? "selected" : ""}>°C</option></select></label><label class="field"><span>Internal</span><input name="internal_temperature" type="number" step="0.1" value="${escapeHtml(eventRecord.internal_temperature ?? "")}" /></label><label class="field"><span>Internal unit</span><select name="internal_unit"><option value="F" ${eventRecord.internal_unit === "F" ? "selected" : ""}>°F</option><option value="C" ${eventRecord.internal_unit === "C" ? "selected" : ""}>°C</option></select></label></div><button class="button button-primary" type="submit">Save correction</button></form>`,
    );
}

async function openCookRecipeDraft(cookId) {
    const data = await api(
        "/api/app/cooks/" + encodeURIComponent(cookId) + "/recipe-draft",
        { method: "POST", body: JSON.stringify({}), keepPrevious: true },
    );
    const draft = data.draft;
    const recipe = draft.draft;
    openDialog(
        "Review recipe from cook",
        `<form id="cook-recipe-form" class="auth-form" data-cook-id="${escapeHtml(cookId)}" data-dish-id="${escapeHtml(draft.source_dish_id)}"><p>${escapeHtml(draft.review_note)}</p>${draft.missing_fields?.length ? '<p class="notice warning">Still needed: ' + escapeHtml(draft.missing_fields.join(", ")) + "</p>" : ""}<label class="field"><span>Name</span><input name="name" maxlength="200" value="${escapeHtml(recipe.name)}" required /></label><label class="field"><span>Servings</span><input name="servings" type="number" min="0.01" step="0.01" value="${escapeHtml(recipe.servings ?? "")}" required /></label><label class="field"><span>Actual ingredients JSON</span><textarea name="ingredients_json" rows="7" required>${escapeHtml(JSON.stringify(recipe.ingredients || [], null, 2))}</textarea><small class="tiny">Edit this before saving; Munch will resolve nutrition only at save time.</small></label><label class="field"><span>Instructions</span><textarea name="instructions" rows="7" required>${escapeHtml((recipe.instructions || []).join("\n"))}</textarea><small class="tiny">One step per line.</small></label><button class="button button-primary" type="submit">Save reviewed recipe</button></form>`,
    );
}

function openCookComparison(comparison) {
    const cooks = comparison.cooks || [];
    const columns = cooks
        .map((cook, index) => {
            const outcomes = comparison.outcomes?.[index] || [];
            const photos = comparison.photos?.[index] || [];
            const notes =
                outcomes
                    .map(
                        (outcome) =>
                            outcome.written_feedback || outcome.next_time_notes,
                    )
                    .filter(Boolean)
                    .join(" · ") || "No result recorded";
            return (
                '<article class="cook-compare-column"><h3>' +
                escapeHtml(cook.title) +
                '</h3><p class="tiny">' +
                escapeHtml(cook.cook_date) +
                " · " +
                escapeHtml(cook.status) +
                "</p><h4>Timeline</h4><p>" +
                number((comparison.timelines?.[index] || []).length) +
                " events</p><h4>Result</h4><p>" +
                escapeHtml(notes) +
                '</p><h4>Photos</h4><div class="cook-compare-photos">' +
                (photos
                    .map(
                        (photo) =>
                            '<img src="' +
                            escapeHtml(photo.url) +
                            '" alt="Cook photo" loading="lazy" />',
                    )
                    .join("") || '<span class="tiny">None</span>') +
                "</div></article>"
            );
        })
        .join("");
    openDialog(
        "Compare cook attempts",
        '<p class="tiny">Selected attempts remain separate histories. Use the individual result forms to record or change a preferred attempt.</p><div class="cook-comparison">' +
            columns +
            "</div>",
    );
}

function openGroceryAdd(scope) {
    openDialog(
        scope === "household"
            ? "Add household grocery"
            : "Add personal grocery",
        `<form id="grocery-add-form" class="auth-form" data-scope="${escapeHtml(scope)}"><label class="field"><span>Item</span><input name="name" maxlength="300" required placeholder="Onions, oat milk…" /></label><div class="meal-composer-grid"><label class="field"><span>Quantity</span><input name="quantity" type="number" min="0.01" step="0.01" placeholder="Optional" /></label><label class="field"><span>Unit</span><input name="unit" maxlength="80" placeholder="whole, lb, carton…" /></label></div><label class="field"><span>Note</span><textarea name="note" rows="2" maxlength="500" placeholder="Optional preparation or brand note"></textarea></label><button class="button button-primary" type="submit">Add to list</button></form>`,
    );
}

function openGroceryEdit(item, scope) {
    openDialog(
        "Edit grocery item",
        `<form id="grocery-edit-form" class="auth-form" data-id="${escapeHtml(item.grocery_item_id)}" data-version="${escapeHtml(item.version)}" data-scope="${escapeHtml(scope)}"><label class="field"><span>Item</span><input name="name" maxlength="300" required value="${escapeHtml(item.name)}" /></label><div class="meal-composer-grid"><label class="field"><span>Quantity</span><input name="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity ?? "")}" placeholder="Optional" /></label><label class="field"><span>Unit</span><input name="unit" maxlength="80" value="${escapeHtml(item.unit || "")}" placeholder="whole, lb, carton…" /></label></div><label class="field"><span>Note</span><textarea name="note" rows="2" maxlength="500">${escapeHtml(item.note || "")}</textarea></label><button class="button button-primary" type="submit">Save item</button></form>`,
    );
}

function accountContext() {
    return {
        content,
        api,
        state,
        toast,
        setLoading,
        renderRoute,
        navigate,
        nativeProviderIdToken,
        // Feature toggles (T5/T6): a saved flag set updates the
        // in-memory bootstrap and re-renders both navs in place.
        applyFeatures: (features) => {
            if (state.bootstrap) state.bootstrap.features = features;
            applyFeatureNav(features);
        },
    };
}

/** The account's feature flags, normalized (missing = all on). */
function featureFlags() {
    return normalizeFeatureFlags(state.bootstrap?.features);
}

// ---------------------------------------------------------------------
// S8 — AI chat agent (Amendment D; v2 per the chat-v2 brief).
// Editorial Serif from its first commit — it renders inside
// .operate-view with the chat rules in app-overrides.css.
// Premium-only, server-enforced: the surface renders the honest gate
// state for Free accounts (no fake chat box that errors on send), and
// a working conversation for Premium. Request/response, matching
// every other AI seam in the codebase (no streaming transport exists
// in the app today). v2: the agent works through Munch's MCP tools
// server-side; anything it proposes to log arrives as a meal draft —
// the card below opens the existing draft review, and nothing is
// logged until the user confirms there. Placement is contextual
// only: this view is reached from the Today / Meal Plan / Pantry /
// Insights entry rows (chatEntryRow), never from global navigation.
// ---------------------------------------------------------------------
const chatState = {
    loaded: false,
    loadedSurface: null,
    premium: null,
    gateMessage: null,
    unavailable: false,
    conversation: null,
    messages: [],
    // Chat v2: the entry seed for a conversation opened from a
    // surface entry ({surface, summary, opener, starters}) — the
    // server assembles it live; null for unseeded conversations.
    seed: null,
    sending: false,
    error: null,
    pendingText: "",
};

const CHAT_SURFACE_LABELS = {
    today: "Today",
    meal_plan: "Meal Plan",
    pantry: "Pantry",
    insights: "Trends",
};

function chatDraftCard(message) {
    if (!message.draftId) return "";
    const trace = Array.isArray(message.groundingTrace)
        ? message.groundingTrace
        : [];
    const rows = trace
        .map((entry) => {
            const label = entry.grounded
                ? `Grounded · ${escapeHtml(entry.provider === "usda" ? "USDA" : entry.provider === "open_food_facts" ? "Open Food Facts" : entry.groundingSource || "Catalog")}`
                : "No verified nutrition yet — the draft will ask you before it can be confirmed";
            return `<li><span>${escapeHtml(entry.name)}</span><small>${label}</small></li>`;
        })
        .join("");
    return `<div class="chat-draft-card"><p class="chat-draft-kicker">Meal draft proposed</p>${rows ? `<ul class="chat-draft-items">${rows}</ul>` : ""}<p class="chat-draft-note">Nothing is logged yet. Review the draft, check portions, and confirm it there to log the meal.</p><button class="button button-primary button-small" type="button" data-action="open-meal-draft" data-id="${escapeHtml(message.draftId)}">Review draft</button></div>`;
}

function chatToolTraceMarkup(message) {
    const trace = Array.isArray(message.toolTrace) ? message.toolTrace : [];
    if (!trace.length) return "";
    const names = trace
        .map((entry) =>
            entry.outcome && entry.outcome !== "ok"
                ? `${escapeHtml(entry.name)} (${escapeHtml(entry.outcome)})`
                : escapeHtml(entry.name),
        )
        .join(" · ");
    return `<p class="chat-tool-trace">Used: ${names}</p>`;
}

function chatMessageMarkup(message) {
    const role = message.role === "user" ? "user" : "assistant";
    return `<article class="chat-message chat-message-${role}"><p class="chat-message-role">${role === "user" ? "You" : "Munch"}</p><p class="chat-message-body">${escapeHtml(message.content)}</p>${role === "assistant" ? chatToolTraceMarkup(message) + chatDraftCard(message) : ""}</article>`;
}

function chatGateMarkup() {
    return `<div class="operate-view chat-view"><div class="page-heading"><div><h2>Chat</h2><p>The AI chat agent is part of Munch Premium.</p></div></div><section class="panel chat-gate" data-testid="chat-gate"><h3>A Premium feature</h3><p>${escapeHtml(chatState.gateMessage || "The Munch chat agent is part of Munch Premium ($3.99/month).")}</p><ul class="chat-premium-list"><li>Ad-free in the app</li><li>MCP access for your own AI</li><li>This chat agent — a thinking partner over your pantry, goals, and history</li></ul><div class="auth-actions"><a class="button button-primary" href="/app/settings/billing">View plan &amp; billing</a></div></section></div>`;
}

function chatUnavailableMarkup() {
    return `<div class="operate-view chat-view"><div class="page-heading"><div><h2>Chat</h2></div></div><section class="panel chat-gate" data-testid="chat-unavailable"><h3>Chat is unavailable right now</h3><p>Premium status could not be verified, so the chat agent is closed rather than guessing. Try again in a moment.</p><div class="auth-actions"><button class="button button-primary" type="button" data-action="chat-retry">Try again</button></div></section></div>`;
}

function chatSeedStripMarkup() {
    if (!chatState.seed) return "";
    return `<section class="chat-ctx-strip" data-testid="chat-seed"><p class="chat-ctx-kicker">Context attached</p><p class="chat-ctx-summary">${escapeHtml(chatState.seed.summary || "")}</p></section>`;
}

function renderChatView() {
    if (chatState.premium === false) {
        content.innerHTML = chatState.unavailable
            ? chatUnavailableMarkup()
            : chatGateMarkup();
        return;
    }
    const seed = chatState.seed;
    const messages = chatState.messages;
    let thread;
    if (messages.length) {
        thread = `${chatSeedStripMarkup()}<div class="chat-thread">${messages.map(chatMessageMarkup).join("")}</div>`;
    } else if (seed) {
        // Concept-2 seeded opening: the context strip, an opener
        // written from that context, and starters derived from it —
        // the first exchange is useful instead of a blank box.
        const starters = (seed.starters || [])
            .map(
                (starter) =>
                    `<button class="button button-secondary" type="button" data-action="chat-starter" data-prompt="${escapeHtml(starter)}">${escapeHtml(starter)}</button>`,
            )
            .join("");
        thread = `${chatSeedStripMarkup()}<div class="chat-thread"><article class="chat-message chat-message-assistant"><p class="chat-message-role">Munch</p><p class="chat-message-body">${escapeHtml(seed.opener || "")}</p></article></div>${starters ? `<div class="chat-starters chat-starters-seeded">${starters}</div>` : ""}`;
    } else {
        thread = `<section class="panel chat-empty" data-testid="chat-empty"><h3>A thinking partner over your own data</h3><p>Ask about your pantry, today's log, or your goals — the agent reads them live through Munch's own tools, or ask it to log a meal and it will set up a draft for you to review and confirm. Nutrition it quotes comes from your logged, provider-grounded records; it never invents figures.</p><div class="chat-starters"><button class="button button-secondary" type="button" data-action="chat-starter" data-prompt="What can I make with what's in my pantry?">What can I make with my pantry?</button><button class="button button-secondary" type="button" data-action="chat-starter" data-prompt="How is today looking against my goals?">How is today looking?</button><button class="button button-secondary" type="button" data-action="chat-starter" data-prompt="What have I been eating a lot of lately?">What have I been eating lately?</button></div></section>`;
    }
    const subline = seed
        ? `Premium · started from ${escapeHtml(CHAT_SURFACE_LABELS[seed.surface] || "a surface")}.`
        : "Premium · reads your data live; proposals become drafts.";
    content.innerHTML = `<div class="operate-view chat-view"><div class="page-heading"><div><h2>Chat</h2><p>${subline}</p></div><div class="auth-actions"><button class="button button-secondary button-small" type="button" data-action="chat-new">New chat</button></div></div>${thread}${chatState.error ? `<p class="chat-error" role="alert">${escapeHtml(chatState.error)}</p>` : ""}<form id="chat-form" class="chat-composer"><label class="chat-composer-label" for="chat-input">Message the agent</label><textarea id="chat-input" name="message" rows="2" maxlength="4000" placeholder="Ask about your pantry, today, or a meal to log…" ${chatState.sending ? "disabled" : ""}>${escapeHtml(chatState.pendingText)}</textarea><div class="chat-composer-row"><small>Proposals become drafts — nothing is logged until you confirm.</small><button class="button button-primary" type="submit" ${chatState.sending ? "disabled" : ""}>${chatState.sending ? "Thinking…" : "Send"}</button></div></form></div>`;
    const threadElement = content.querySelector(".chat-thread");
    if (threadElement) threadElement.scrollTop = threadElement.scrollHeight;
}

async function renderChat() {
    // Chat v2 placement: the surface entry that opened this view is
    // carried in the query string (?surface=today|meal_plan|pantry|
    // insights). Entering from an entry resumes (or starts) that
    // surface's seeded conversation; a bare /app/chat loads the
    // latest conversation as before.
    const requestedSurface = new URLSearchParams(location.search).get(
        "surface",
    );
    const surface = Object.hasOwn(CHAT_SURFACE_LABELS, requestedSurface || "")
        ? requestedSurface
        : null;
    if (!chatState.loaded || chatState.loadedSurface !== surface) {
        setLoading("Loading chat…");
        try {
            if (surface) {
                const started = await api("/api/app/chat/conversations", {
                    method: "POST",
                    body: JSON.stringify({ surface }),
                    keepPrevious: true,
                });
                chatState.conversation = started.conversation || null;
                chatState.seed = started.seed || null;
                if (chatState.conversation?.id) {
                    const data = await api(
                        `/api/app/chat?conversation_id=${encodeURIComponent(chatState.conversation.id)}`,
                        { keepPrevious: true },
                    );
                    chatState.conversation =
                        data.conversation || chatState.conversation;
                    chatState.messages = data.messages || [];
                    chatState.seed = data.seed || chatState.seed;
                } else {
                    chatState.messages = [];
                }
            } else {
                const data = await api("/api/app/chat", {
                    keepPrevious: true,
                });
                chatState.conversation = data.conversation || null;
                chatState.messages = data.messages || [];
                chatState.seed = data.seed || null;
            }
            chatState.premium = true;
        } catch (error) {
            if (error?.status === 403) {
                chatState.premium = false;
                chatState.unavailable = false;
                chatState.gateMessage = error.message;
            } else if (error?.status === 503) {
                chatState.premium = false;
                chatState.unavailable = true;
            } else {
                throw error;
            }
        }
        chatState.loaded = true;
        chatState.loadedSurface = surface;
    }
    renderChatView();
}

async function sendChatFromForm(form) {
    const input = form.querySelector("#chat-input");
    const message = input?.value?.trim();
    if (!message || chatState.sending) return;
    chatState.sending = true;
    chatState.error = null;
    chatState.pendingText = message;
    renderChatView();
    try {
        const data = await api("/api/app/chat/messages", {
            method: "POST",
            body: JSON.stringify({
                message,
                conversation_id: chatState.conversation?.id,
            }),
            keepPrevious: true,
        });
        chatState.conversation = data.conversation || chatState.conversation;
        if (data.user_message) chatState.messages.push(data.user_message);
        if (data.assistant_message)
            chatState.messages.push(data.assistant_message);
        chatState.pendingText = "";
    } catch (error) {
        if (error?.status === 403) {
            chatState.premium = false;
            chatState.gateMessage = error.message;
        } else {
            // The message was not saved (the service persists a turn
            // only with its reply) — keep the text in the composer so
            // sending again is one tap.
            chatState.error =
                error.message || "The chat agent could not reply. Try again.";
        }
    } finally {
        chatState.sending = false;
        renderChatView();
        const nextInput = document.getElementById("chat-input");
        if (nextInput && chatState.pendingText) nextInput.focus();
    }
}

async function startNewChat() {
    if (chatState.sending) return;
    const data = await api("/api/app/chat/conversations", {
        method: "POST",
        body: JSON.stringify({}),
        keepPrevious: true,
    });
    chatState.conversation = data.conversation || null;
    chatState.messages = [];
    chatState.seed = null;
    chatState.loadedSurface = null;
    chatState.error = null;
    chatState.pendingText = "";
    renderChatView();
}

let linkPromptInFlight = false;

/**
 * Cross-provider collision prompt (2026-11-12): a sign-in refused
 * because the provider's email belongs to this account under a
 * different method leaves a short-lived pending-link record — a
 * server cookie on the web, an on-device secure-store record in the
 * packaged app, whose bearer transport cannot carry the cookie.
 * Once the user is signed in with their original method, ask — once
 * per page load, over whatever route they landed on — whether to add
 * that provider to this same account (Amendment I link; declining
 * leaves the account untouched).
 */
async function maybeShowLinkPrompt() {
    if (state.linkPromptChecked || linkPromptInFlight) return;
    linkPromptInFlight = true;
    try {
        // Packaged app: the pending provider was recorded on-device at
        // collision time (the web's cookie cannot reach its bearer
        // transport), so present it as the native prompt header. Web:
        // pendingNativeLinkPrompt() is null and the cookie alone
        // drives the same endpoint, unchanged.
        const nativeProvider = await pendingNativeLinkPrompt();
        // This probe goes through requestJson, not api(): api() aborts
        // the route's tracked in-flight request, and the native record
        // check above resolves asynchronously — an api() call landing
        // after the renderer started its load would abort that load
        // and strand the route on its loading state. A background
        // prompt probe must never disturb the route it floats over.
        const { prompt } = await requestJson(
            "/api/app/sign-in-methods/link-prompt",
            {
                ...(nativeProvider
                    ? {
                          headers: {
                              [LINK_PROMPT_NATIVE_HEADER]: nativeProvider,
                          },
                      }
                    : {}),
            },
        );
        state.linkPromptChecked = true;
        if (!prompt?.provider) {
            // No prompt for the recorded attempt (already linked,
            // expired server-side, or not this account's collision):
            // the on-device record is stale — drop it so it cannot
            // re-offer on a later launch.
            if (nativeProvider) await clearPendingNativeLinkPrompt();
            return;
        }
        const label = prompt.label || prompt.provider;
        openDialog(
            `Add ${label} sign-in?`,
            `<p>We found an account with this email — earlier you tried to sign in with ${escapeHtml(label)}, and this account uses a different method. Add ${escapeHtml(label)} as another way to sign in to this same account? Your meals, plans, and Premium stay exactly as they are.</p>`,
            `<div class="auth-actions"><button class="button button-primary" type="button" data-action="link-prompt-confirm" data-provider="${escapeHtml(prompt.provider)}" data-provider-label="${escapeHtml(label)}">Add ${escapeHtml(label)}</button><button class="button button-secondary" type="button" data-action="link-prompt-dismiss">Not now</button></div>`,
        );
    } catch {
        // A failed prompt check must never block the app; the cookie
        // expires on its own and Settings linking remains available.
    } finally {
        linkPromptInFlight = false;
    }
}

async function renderRoute() {
    // T8: the Insights destination retired — its route lands on Trends.
    if (location.pathname === "/app/insights") {
        history.replaceState({}, "", "/app/trends");
    }
    const previousRoute = state.route;
    state.route = routes[location.pathname] || "today";
    // S8: entering Chat from another surface refetches the persisted
    // conversation (it may have advanced in another tab/device).
    if (state.route === "chat" && previousRoute !== "chat") {
        chatState.loaded = false;
    }
    syncAndroidAdPlacement();
    setActiveRoute(state.route);
    // Grocery fix G2: the shopping-mode class follows the route —
    // present only while Groceries is the surface on screen.
    applyShoppingModeChrome();
    try {
        if (!state.bootstrap) {
            state.bootstrap = await api("/api/app/bootstrap");
            state.date = dateInTimezone(
                state.bootstrap.profile?.timezone || "UTC",
            );
        }
        // Collision prompt check: after the session is known-good, once.
        void maybeShowLinkPrompt();
        // Feature toggles (T6): both navs render from the account's
        // flags every route render, so a toggle saved anywhere —
        // including another device — is honored on the next render.
        applyFeatureNav(state.bootstrap?.features);
        // Cross-work slice 5: keep the Groceries shortfall dot honest
        // on every route render (fire-and-forget; it paints when the
        // rundown lands and never blocks navigation).
        void refreshShortfall();
        // Feature toggles (T3): a disabled module's route lands on
        // Today with the one-line notice — never a dead page.
        const gatedModule = ROUTE_FEATURE_MODULES[state.route];
        if (gatedModule && !featureFlags()[gatedModule]) {
            history.replaceState({}, "", "/app");
            queueModuleOffNotice(gatedModule);
            state.route = "today";
            setActiveRoute("today");
        }
        if (isAccountRoute(state.route) && !accountTitles[state.route]) {
            throw new Error("Unknown account route");
        }
        const renderers = {
            today: renderToday,
            log: renderLog,
            trends: renderTrends,
            foods: renderFoods,
            recipes: renderRecipes,
            cooks: renderCooks,
            plan: renderPlan,
            pantry: () =>
                renderPantryView({
                    content,
                    openSheet,
                    closeDialog: closeAppDialog,
                    toast,
                    kitchenTabs: kitchenHubTabsMarkup("pantry"),
                    brainLink: brainChatLink(
                        "pantry",
                        "Cook from what's here — talk to the AI about your pantry",
                    ),
                }),
            groceries: renderGroceries,
            chat: renderChat,
            more: () => renderAccountRoute("more", accountContext()),
            goals: () => renderAccountRoute("goals", accountContext()),
            household: () => renderAccountRoute("household", accountContext()),
            settings: () => renderAccountRoute("settings", accountContext()),
            "settings-profile": () =>
                renderAccountRoute("settings-profile", accountContext()),
            "settings-features": () =>
                renderAccountRoute("settings-features", accountContext()),
            "settings-goals": () =>
                renderAccountRoute("settings-goals", accountContext()),
            "settings-billing": () =>
                renderAccountRoute("settings-billing", accountContext()),
            "settings-connections": () =>
                renderAccountRoute("settings-connections", accountContext()),
            "settings-data": () =>
                renderAccountRoute("settings-data", accountContext()),
            "settings-account": () =>
                renderAccountRoute("settings-account", accountContext()),
        };
        await (renderers[state.route] || renderToday)();
        syncAndroidAdPlacement();
        // Feature toggles (T3): surface the queued module-off notice
        // once, on the Today landing it redirected to.
        if (state.route === "today") {
            const noticeModule = takeModuleOffNotice();
            if (noticeModule) toast(moduleOffNotice(noticeModule));
        }
        if (state.route === "today") {
            const actions = content.querySelector(
                ".page-heading .auth-actions",
            );
            if (actions && !actions.querySelector('[data-action="add-meal"]')) {
                actions.insertAdjacentHTML(
                    "afterbegin",
                    '<button class="button button-primary button-small" data-action="add-meal">Log meal</button><button class="button button-secondary button-small" data-action="log-by-photo">Photo</button>',
                );
            }
        }
        content.focus({ preventScroll: true });
        void maybeRestoreAfterAuth();
    } catch (error) {
        errorState(error);
    }
}

function navigate(href) {
    history.pushState({}, "", href);
    renderRoute();
}

// UX fix wave F4: meal names come from the meal data captured at
// render time (mealCard receives the meal object), never from the
// card's DOM heading — the heading is presentation, and reading the
// name back out of it is how the delete prompt once named a meal
// "1 food" after the density rewrite.
const mealDescriptionsById = new Map();
const mealTypesById = new Map();

function findMeal(id) {
    const fromData = mealDescriptionsById.get(String(id));
    if (fromData) return fromData;
    const card = document.querySelector(`[data-meal-id="${CSS.escape(id)}"]`);
    return card
        ? card.querySelector(".meal-summary-name, h4")?.textContent || "Meal"
        : "Meal";
}

function openDialog(title, body, actions = "", headerActions = "") {
    // A new dialog supersedes a pending animated close: several flows
    // close one dialog and immediately open the next (guided draft
    // submit -> edit form), and the deferred close must not fire into
    // the replacement content.
    window.clearTimeout(dialogCloseTimer);
    dialog.classList.remove("is-closing");
    const header = headerActions
        ? `<div class="panel-title"><h2 style="font-size:1.6rem">${escapeHtml(title)}</h2><div class="sheet-actions">${headerActions}<button class="button button-quiet button-small dialog-close" type="button" data-action="close-dialog" aria-label="Close">Close</button></div></div>`
        : `<div class="panel-title"><h2 style="font-size:1.6rem">${escapeHtml(title)}</h2><button class="button button-quiet button-small dialog-close" type="button" data-action="close-dialog" aria-label="Close">Close</button></div>`;
    dialog.innerHTML = `<div class="auth-card" style="min-width:min(92vw,520px);max-height:85vh;overflow:auto">${header}${body}${actions}</div>`;
    if (!dialog.open) dialog.showModal();
}

/**
 * Structured Sheet Frame (DESIGN.md amended 2026-11-29):
 * pinned header (title, optional subtitle, utility actions, optional
 * .sheet-tabs), independently scrolling .sheet-body, and optional
 * pinned .sheet-footer. Keeps navigation and save controls reachable
 * without scrolling through long forms.
 */
function openSheet({
    title,
    subtitle = "",
    headerActions = "",
    tabs = "",
    body = "",
    footer = "",
    cardClass = "",
}) {
    window.clearTimeout(dialogCloseTimer);
    dialog.classList.remove("is-closing");
    const subHtml = subtitle
        ? `<p class="sheet-head-sub">${subtitle}</p>`
        : "";
    const footerHtml = footer
        ? `<div class="sheet-footer">${footer}</div>`
        : "";
    dialog.innerHTML = `<div class="auth-card sheet-card${cardClass ? ` ${cardClass}` : ""}"><div class="sheet-head"><div class="sheet-head-row"><div class="sheet-head-title"><h2>${escapeHtml(title)}</h2>${subHtml}</div><div class="sheet-head-utils">${headerActions}<button class="button button-quiet button-small dialog-close" type="button" data-action="close-dialog" aria-label="Close">Close</button></div></div>${tabs}</div><div class="sheet-body">${body}</div>${footerHtml}</div>`;
    if (!dialog.open) dialog.showModal();
}

// Motion pass (design-authority-addendum-motion rule 3): dialog exits
// animate on the shared tokens instead of snapping shut. The real
// close is deferred one --motion-fast beat so the fade can run; the
// dialog stays modal until it fires, and a second close request (or
// reduced motion) closes immediately. Every app.js close path routes
// through here — the "close" event still fires on the real close.
let dialogCloseTimer = null;
function closeAppDialog() {
    if (!dialog.open) return;
    if (
        dialog.classList.contains("is-closing") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
        window.clearTimeout(dialogCloseTimer);
        dialog.classList.remove("is-closing");
        dialog.close();
        return;
    }
    dialog.classList.add("is-closing");
    dialogCloseTimer = window.setTimeout(() => {
        dialog.classList.remove("is-closing");
        if (dialog.open) dialog.close();
    }, 130);
}

dialog.addEventListener("cancel", (event) => {
    // Esc takes the same animated exit as every other close path.
    event.preventDefault();
    closeAppDialog();
});

dialog.addEventListener("close", stopRecipeImportProgress);
new MutationObserver(syncAndroidAdPlacement).observe(dialog, {
    attributes: true,
    attributeFilter: ["open"],
});

// In-flow slot tracking: the slot scrolls with the page, so its
// geometry reaches the native banner only if placement re-syncs on
// scroll and viewport resize. rAF-throttled, and the sync itself
// dedupes unchanged payloads, so a settled page costs no bridge
// traffic.
let adPlacementSyncFrame = null;
function scheduleAdPlacementSync() {
    if (adPlacementSyncFrame !== null) return;
    adPlacementSyncFrame = requestAnimationFrame(() => {
        adPlacementSyncFrame = null;
        syncAndroidAdPlacement();
    });
}
window.addEventListener("scroll", scheduleAdPlacementSync, {
    capture: true,
    passive: true,
});
window.addEventListener("resize", scheduleAdPlacementSync);

const webImportFields = [
    { key: "logged_at", label: "Date", required: true },
    { key: "time", label: "Time" },
    { key: "description", label: "Food name" },
    { key: "meal_type", label: "Meal type" },
    { key: "calories", label: "Calories" },
    { key: "protein_g", label: "Protein (g)" },
    { key: "carbs_g", label: "Carbs (g)" },
    { key: "fat_g", label: "Fat (g)" },
    { key: "fiber_g", label: "Fiber (g)" },
    { key: "sugar_g", label: "Total sugar (g)" },
    { key: "alcohol_g", label: "Alcohol (g)", alcoholOnly: true },
    { key: "notes", label: "Notes" },
    { key: "deleted", label: "Deleted flag" },
];

const webImportAliases = {
    logged_at: ["date", "day", "logged_at", "timestamp", "datum"],
    time: ["time", "uhrzeit"],
    description: [
        "food",
        "food_name",
        "description",
        "name",
        "item",
        "lebensmittel",
    ],
    meal_type: ["meal", "meal_type", "type", "group", "mahlzeit"],
    calories: ["calories", "energy_kcal", "energy", "kcal", "kalorien"],
    protein_g: ["protein_g", "protein", "eiweiss"],
    carbs_g: [
        "carbs_g",
        "carbohydrates_g",
        "carbs",
        "carbohydrates",
        "kohlenhydrate",
    ],
    fat_g: ["fat_g", "fat", "total_fat", "fett"],
    fiber_g: [
        "fiber_g",
        "fiber",
        "fibre_g",
        "fibre",
        "dietary_fiber",
        "ballaststoffe",
    ],
    sugar_g: [
        "sugar_g",
        "sugar",
        "sugars",
        "total_sugar",
        "total_sugars",
        "zucker",
    ],
    alcohol_g: [
        "alcohol_g",
        "alcohol",
        "alcohol_ethyl",
        "ethanol",
        "ethanol_g",
        "alkohol",
    ],
    notes: ["note", "notes", "comment", "kommentar"],
    deleted: ["deleted"],
};

function webImportHeader(value) {
    return String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

function webImportFindColumn(headers, aliases) {
    const normalized = headers.map(webImportHeader);
    const wanted = aliases.map(webImportHeader);
    const exact = wanted.find((alias) => normalized.includes(alias));
    if (exact !== undefined) return normalized.indexOf(exact);
    return normalized.findIndex((header) =>
        wanted.some(
            (alias) =>
                alias.length > 3 &&
                (header.includes(alias) || alias.includes(header)),
        ),
    );
}

function webImportDateFormat(values) {
    let ambiguous = false;
    let detected = "iso";
    for (const raw of values) {
        const value = String(raw ?? "").trim();
        const slash = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(value);
        if (!slash) {
            if (/^\d{4}-\d{2}-\d{2}/.test(value)) detected = "iso";
            continue;
        }
        const first = Number(slash[1]);
        const second = Number(slash[2]);
        if (first > 12 && second <= 12) detected = "dmy";
        else if (second > 12 && first <= 12) detected = "mdy";
        else ambiguous = true;
    }
    return {
        format: detected === "iso" && ambiguous ? "mdy" : detected,
        ambiguous,
    };
}

function webImportToIsoDate(raw, format) {
    const value = String(raw ?? "").trim();
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
    const slash = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(value);
    let year;
    let month;
    let day;
    if (iso) {
        year = Number(iso[1]);
        month = Number(iso[2]);
        day = Number(iso[3]);
    } else if (slash) {
        const first = Number(slash[1]);
        const second = Number(slash[2]);
        year = Number(slash[3]);
        month = format === "dmy" ? second : first;
        day = format === "dmy" ? first : second;
    } else return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
        !Number.isInteger(year) ||
        !Number.isInteger(month) ||
        !Number.isInteger(day) ||
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        return null;
    }
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function webImportTime(raw) {
    const value = String(raw ?? "").trim();
    if (!value) return "";
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(value);
    if (!match) return "";
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3] || 0);
    const meridiem = (match[4] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59 || second > 59) return "";
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
}

function webImportNumber(raw, decimalSeparator) {
    const value = String(raw ?? "").trim();
    if (
        !value ||
        ["-", "--", "n/a", "na", "null", "none"].includes(value.toLowerCase())
    )
        return undefined;
    const normalized =
        decimalSeparator === ","
            ? value.replace(/\./g, "").replace(",", ".")
            : value.replace(/,/g, "");
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function webImportDeleted(raw) {
    return ["1", "true", "yes", "deleted"].includes(
        String(raw ?? "")
            .trim()
            .toLowerCase(),
    );
}

function webImportAlcoholEnabled() {
    return state.bootstrap?.profile?.alcohol_tracking_enabled === true;
}

function webImportAutoMap() {
    const headers = webMealImport.table.headers;
    webMealImport.mapping = Object.fromEntries(
        webImportFields.map((field) => [
            field.key,
            webImportFindColumn(headers, webImportAliases[field.key] || []),
        ]),
    );
    const dateColumn = webMealImport.mapping.logged_at;
    const sniffed = webImportDateFormat(
        dateColumn >= 0
            ? webMealImport.table.rows
                  .slice(0, 50)
                  .map((row) => row[dateColumn])
            : [],
    );
    webMealImport.dateFormat = sniffed.format;
    webMealImport.dateAmbiguous = sniffed.ambiguous;
}

function webImportMapped(row, key) {
    const index = webMealImport.mapping[key];
    return index >= 0 ? row[index] : undefined;
}

function webImportBuildRows() {
    const table = webMealImport.table;
    if (!table || webMealImport.mapping.logged_at < 0) {
        webMealImport.warnings = ["Map a date column before continuing."];
        return false;
    }
    const rows = [];
    let skipped = 0;
    for (let index = 0; index < table.rows.length; index++) {
        const source = table.rows[index];
        if (webImportDeleted(webImportMapped(source, "deleted"))) {
            skipped++;
            continue;
        }
        const date = webImportToIsoDate(
            webImportMapped(source, "logged_at"),
            webMealImport.dateFormat,
        );
        if (!date) {
            skipped++;
            continue;
        }
        const separateTime = webImportTime(webImportMapped(source, "time"));
        const embeddedTime = /[T ](\d{1,2}:\d{2}(?::\d{2})?)/.exec(
            String(webImportMapped(source, "logged_at") || ""),
        );
        const time = separateTime || webImportTime(embeddedTime?.[1]);
        const row = {
            source_line: table.sourceLines[index],
            logged_at: time ? `${date}T${time}` : date,
            description: String(
                webImportMapped(source, "description") ||
                    `${webMealImport.sourceApp || "Imported"} meal`,
            ).trim(),
            meal_type:
                String(webImportMapped(source, "meal_type") || "").trim() ||
                undefined,
            calories: webImportNumber(
                webImportMapped(source, "calories"),
                table.decimalSeparator,
            ),
            protein_g: webImportNumber(
                webImportMapped(source, "protein_g"),
                table.decimalSeparator,
            ),
            carbs_g: webImportNumber(
                webImportMapped(source, "carbs_g"),
                table.decimalSeparator,
            ),
            fat_g: webImportNumber(
                webImportMapped(source, "fat_g"),
                table.decimalSeparator,
            ),
            fiber_g: webImportNumber(
                webImportMapped(source, "fiber_g"),
                table.decimalSeparator,
            ),
            sugar_g: webImportNumber(
                webImportMapped(source, "sugar_g"),
                table.decimalSeparator,
            ),
            alcohol_g: webImportAlcoholEnabled()
                ? webImportNumber(
                      webImportMapped(source, "alcohol_g"),
                      table.decimalSeparator,
                  )
                : undefined,
            notes:
                String(webImportMapped(source, "notes") || "").trim() ||
                undefined,
        };
        if (webMealImport.energyUnit === "kj" && row.calories != null) {
            row.calories = Math.round((row.calories / 4.184) * 10) / 10;
        }
        for (const key of Object.keys(row)) {
            if (row[key] === undefined || row[key] === "") delete row[key];
        }
        rows.push(row);
    }
    webMealImport.rows = rows;
    webMealImport.skipped = skipped;
    const mapped = new Set(
        Object.values(webMealImport.mapping).filter((value) => value >= 0),
    );
    webMealImport.unmappedColumns = table.headers.filter(
        (_, index) => !mapped.has(index),
    );
    webMealImport.localDuplicateCount = 0;
    const seen = new Set();
    for (const row of rows) {
        const digest = JSON.stringify([
            row.description,
            row.meal_type,
            row.calories,
            row.protein_g,
            row.carbs_g,
            row.fat_g,
            row.notes,
            row.logged_at,
        ]);
        if (seen.has(digest)) webMealImport.localDuplicateCount++;
        seen.add(digest);
    }
    webMealImport.warnings = [
        ...(table.warnings || []),
        ...(skipped
            ? [
                  `${skipped} row${skipped === 1 ? "" : "s"} will be skipped because the date is unreadable or the source marks it deleted.`,
              ]
            : []),
    ];
    return rows.length > 0;
}

function webImportPayload(rows, dryRun, firstBatch = false) {
    const payload = {
        meals: rows,
        expected_row_count: rows.length,
        dry_run: dryRun,
        on_error: "continue",
        rows_skipped: firstBatch ? webMealImport.skipped : 0,
        source_app: webMealImport.sourceApp || undefined,
        unmapped_columns: webMealImport.unmappedColumns || [],
    };
    if (rows.every((row) => row.calories !== undefined)) {
        payload.expected_total_kcal = rows.reduce(
            (sum, row) => sum + row.calories,
            0,
        );
    }
    return payload;
}

function resetWebMealImport() {
    Object.assign(webMealImport, {
        table: null,
        mapping: {},
        dateFormat: "iso",
        dateAmbiguous: false,
        energyUnit: "kcal",
        sourceApp: "",
        rows: [],
        skipped: 0,
        warnings: [],
        unmappedColumns: [],
        localDuplicateCount: 0,
        preview: null,
        result: null,
        fileName: "",
        busy: false,
    });
}

function webImportOptionList(selected) {
    return `<option value="-1">Not in file</option>${webMealImport.table.headers
        .map(
            (header, index) =>
                `<option value="${index}" ${selected === index ? "selected" : ""}>${escapeHtml(header || `Column ${index + 1}`)}</option>`,
        )
        .join("")}`;
}

function webImportFileView() {
    return `<form id="web-import-file-form" class="auth-form"><p class="tiny">Upload a supported CSV export. Munch parses it for mapping and preview; nothing is saved at this step.</p><label class="field"><span>Meal-history CSV</span><input name="file" type="file" accept=".csv,text/csv,text/plain" required /></label><button class="button button-primary" type="submit">Parse file</button></form>`;
}

function webImportMappingView() {
    const fields = webImportFields
        .filter((field) => !field.alcoholOnly || webImportAlcoholEnabled())
        .map((field) => {
            const selected = webMealImport.mapping[field.key] ?? -1;
            const sample =
                selected >= 0
                    ? webMealImport.table.rows[0]?.[selected] || ""
                    : "";
            return `<label class="field"><span>${escapeHtml(field.label)}${field.required ? " *" : ""}</span><select name="${field.key}">${webImportOptionList(selected)}</select><small class="tiny">${sample ? `Example: ${escapeHtml(sample)}` : "No value detected"}</small></label>`;
        })
        .join("");
    const alcoholNotice =
        !webImportAlcoholEnabled() &&
        webImportFindColumn(
            webMealImport.table.headers,
            webImportAliases.alcohol_g,
        ) >= 0
            ? `<div class="notice"><strong>Alcohol column excluded.</strong> Alcohol tracking is off, so this column will not be imported. Turn it on in Profile & preferences before importing to retain it.</div>`
            : "";
    return `<form id="web-import-map-form" class="auth-form"><p class="tiny"><strong>${escapeHtml(webMealImport.fileName)}</strong> · ${number(webMealImport.table.rows.length)} parsed rows · ${escapeHtml(webMealImport.table.encoding)}</p>${webMealImport.table.warnings.map((warning) => `<div class="notice">${escapeHtml(warning)}</div>`).join("")}${alcoholNotice}${webMealImport.dateAmbiguous ? `<div class="notice"><strong>Confirm date order.</strong> The sample contains dates that could be month/day or day/month.</div>` : ""}<div class="import-native-grid">${fields}</div><div class="import-native-grid"><label class="field"><span>Date format</span><select name="date_format"><option value="iso" ${webMealImport.dateFormat === "iso" ? "selected" : ""}>Year-month-day</option><option value="mdy" ${webMealImport.dateFormat === "mdy" ? "selected" : ""}>Month/day/year</option><option value="dmy" ${webMealImport.dateFormat === "dmy" ? "selected" : ""}>Day/month/year</option></select></label><label class="field"><span>Energy unit</span><select name="energy_unit"><option value="kcal" ${webMealImport.energyUnit === "kcal" ? "selected" : ""}>Calories (kcal)</option><option value="kj" ${webMealImport.energyUnit === "kj" ? "selected" : ""}>Kilojoules (kJ)</option></select></label><label class="field"><span>Source app (optional)</span><input name="source_app" value="${escapeHtml(webMealImport.sourceApp)}" maxlength="120" placeholder="MyFitnessPal, Cronometer…" /></label></div><div class="auth-actions"><button class="button button-primary" type="submit">Preview import</button><button class="button button-quiet" type="button" data-action="restart-web-import">Choose another file</button></div></form>`;
}

function webImportPreviewView() {
    const preview = webMealImport.preview || {};
    const rows = webMealImport.rows.slice(0, 12);
    const totalKcal = webMealImport.rows.reduce(
        (sum, row) => sum + (row.calories || 0),
        0,
    );
    const previewErrors = (preview.results || [])
        .filter((row) => row.error)
        .slice(0, 5);
    const blocked = preview.status === "failed";
    return `<section class="import-native-stack"><p class="tiny"><strong>${escapeHtml(webMealImport.fileName)}</strong> · Review the exact rows and warnings before anything is saved.</p><div class="import-native-stats"><div><strong>${number(webMealImport.rows.length)}</strong><span>ready</span></div><div><strong>${number(totalKcal)}</strong><span>kcal</span></div><div><strong>${number(webMealImport.skipped)}</strong><span>skipped</span></div><div><strong>${number(webMealImport.localDuplicateCount)}</strong><span>duplicate rows</span></div></div>${webMealImport.warnings.map((warning) => `<div class="notice">${escapeHtml(warning)}</div>`).join("")}${(preview.warnings || []).map((warning) => `<div class="notice">${escapeHtml(warning)}</div>`).join("")}${preview.summary ? `<div class="tiny">Canonical validation preview: ${number(preview.summary.would_create || 0)} would be added, ${number(preview.summary.deduplicated || 0)} already logged, ${number(preview.summary.failed || 0)} need attention.</div>` : ""}${previewErrors.map((row) => `<div class="notice warning">Line ${number(row.source_line)}: ${escapeHtml(row.error.message)}</div>`).join("")}${rows.length ? `<div class="import-native-table-wrap"><table class="import-native-table"><thead><tr><th>Date</th><th>Meal</th><th>Food</th><th>kcal</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(row.logged_at)}</td><td>${escapeHtml(row.meal_type || "—")}</td><td>${escapeHtml(row.description || "Imported meal")}</td><td>${row.calories == null ? "—" : number(row.calories)}</td></tr>`).join("")}</tbody></table></div>` : ""}${webMealImport.rows.length > rows.length ? `<p class="tiny">Showing the first ${number(rows.length)} of ${number(webMealImport.rows.length)} rows.</p>` : ""}<div class="auth-actions"><button class="button button-primary" type="button" data-action="web-import-commit" ${blocked || !webMealImport.rows.length ? "disabled" : ""}>Import ${number(webMealImport.rows.length)} meals</button><button class="button button-quiet" type="button" data-action="web-import-map-back">Back to mapping</button></div>${blocked ? `<div class="notice danger">The canonical validation pass found blocking errors. Go back, correct the mapping, and preview again.</div>` : `<p class="tiny">This confirmation is explicit. The import is idempotent, so retrying the same file will report already logged rows instead of duplicating them.</p>`}</section>`;
}

function webImportProgressView(done, total, label) {
    const percent = total ? Math.round((done / total) * 100) : 0;
    return `<section class="import-native-stack" aria-live="polite"><p class="tiny">${escapeHtml(label)}</p><div class="progress" aria-label="Import progress"><span style="width:${percent}%"></span></div><p class="tiny">Batch ${number(done)} of ${number(total)}</p></section>`;
}

function webImportReportView() {
    const result = webMealImport.result || {};
    const errors = result.rowErrors || [];
    const success = !result.failed && !result.chunkErrors?.length;
    return `<section class="import-native-stack" aria-live="polite"><div class="import-native-stats"><div><strong>${number(result.created)}</strong><span>imported</span></div><div><strong>${number(result.deduplicated)}</strong><span>already logged</span></div><div><strong>${number(result.failed)}</strong><span>failed</span></div><div><strong>${number(webMealImport.skipped)}</strong><span>skipped</span></div></div><h3>${success ? "Meal history imported" : "Import finished with issues"}</h3>${(result.chunkErrors || []).map((error) => `<div class="notice danger">${escapeHtml(error)}</div>`).join("")}${(result.warnings || []).map((warning) => `<div class="notice">${escapeHtml(warning)}</div>`).join("")}${errors
        .slice(0, 8)
        .map(
            (error) =>
                `<div class="notice warning">Line ${number(error.line)}: ${escapeHtml(error.message)}</div>`,
        )
        .join(
            "",
        )}${errors.length > 8 ? `<p class="tiny">${number(errors.length - 8)} more row errors are available by retrying with the corrected rows.</p>` : ""}<div class="auth-actions"><button class="button button-primary" type="button" data-action="close-import-report">Done</button><button class="button button-quiet" type="button" data-action="restart-web-import">Import another file</button></div></section>`;
}

function openWebMealImport() {
    resetWebMealImport();
    openDialog("Import meal history", webImportFileView());
}

async function previewWebMealImport() {
    if (!webImportBuildRows()) {
        openDialog("Map meal history", webImportMappingView());
        return;
    }
    const batch = webMealImport.rows.slice(0, 50);
    webMealImport.preview = await api("/api/app/import", {
        method: "POST",
        body: JSON.stringify(webImportPayload(batch, true, true)),
        keepPrevious: true,
    });
    openDialog("Preview meal history", webImportPreviewView());
}

async function runWebMealImport() {
    if (webMealImport.busy || !webMealImport.rows.length) return;
    webMealImport.busy = true;
    const batches = [];
    for (let index = 0; index < webMealImport.rows.length; index += 50) {
        batches.push(webMealImport.rows.slice(index, index + 50));
    }
    webMealImport.result = {
        created: 0,
        deduplicated: 0,
        failed: 0,
        rowErrors: [],
        chunkErrors: [],
        warnings: [],
    };
    for (let index = 0; index < batches.length; index++) {
        const batch = batches[index];
        openDialog(
            "Importing meal history",
            webImportProgressView(
                index,
                batches.length,
                `Saving rows ${number(batch[0].source_line)}–${number(batch[batch.length - 1].source_line)}…`,
            ),
        );
        try {
            const result = await api("/api/app/import", {
                method: "POST",
                body: JSON.stringify(
                    webImportPayload(batch, false, index === 0),
                ),
                keepPrevious: true,
            });
            webMealImport.result.created += result.summary?.created || 0;
            webMealImport.result.deduplicated +=
                result.summary?.deduplicated || 0;
            webMealImport.result.failed += result.summary?.failed || 0;
            webMealImport.result.warnings.push(...(result.warnings || []));
            if (result.status === "failed" && !(result.results || []).length) {
                webMealImport.result.chunkErrors.push(
                    `Rows ${batch[0].source_line}–${batch[batch.length - 1].source_line}: ${(result.warnings || []).join(" ") || "The batch failed validation."}`,
                );
                webMealImport.result.failed += batch.length;
            }
            for (const row of result.results || []) {
                if (row.error) {
                    webMealImport.result.rowErrors.push({
                        line: row.source_line,
                        message: row.error.message,
                    });
                }
            }
        } catch (error) {
            webMealImport.result.chunkErrors.push(
                `Rows ${batch[0].source_line}–${batch[batch.length - 1].source_line}: ${error.message || "Import failed"}`,
            );
            webMealImport.result.failed += batch.length;
        }
    }
    webMealImport.busy = false;
    openDialog("Import report", webImportReportView());
}

const draftNutrientFields = [
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "fiber_g",
    "sugar_g",
    "alcohol_g",
    "sodium_mg",
    "saturated_fat_g",
    "cholesterol_mg",
    "potassium_mg",
];

function draftDateTimeValue(value) {
    return value ? new Date(value).toISOString().slice(0, 16) : "";
}

function draftNumber(value) {
    if (value === "" || value == null) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function draftNutrientLabel(key) {
    return key
        .replace("_g", " (g)")
        .replace("_mg", " (mg)")
        .replace("saturated_fat", "sat. fat");
}

// Draft quantity rescale (W2 logging math Finding 1): draft items
// store TOTAL nutrients for their current quantity, so rescaling a
// quantity change always starts from the item's stored totals —
// never from whatever a previous live edit left in the DOM.
function draftBaseQuantity(item) {
    const quantity = Number(item?.quantity);
    return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function scaleDraftValue(baseValue, baseQuantity, nextQuantity) {
    return Math.round(((baseValue * nextQuantity) / baseQuantity) * 100) / 100;
}

function draftItemPayloadFromDom(index) {
    const root = document.querySelector(`[data-draft-item-index="${index}"]`);
    const original = mealDraftReview.draft.items[index];
    if (!root || !original)
        throw new Error("Draft item is no longer available");
    const field = (name) => root.querySelector(`[data-draft-field="${name}"]`);
    const nutrientValues = Object.fromEntries(
        draftNutrientFields
            .map((key) => [key, draftNumber(field(key)?.value)])
            .filter(([, value]) => value !== undefined),
    );
    const payload = {
        name: field("name")?.value || original.name,
        quantity: draftNumber(field("quantity")?.value),
        portion_label: field("portion_label")?.value || undefined,
        gram_weight: draftNumber(field("gram_weight")?.value),
        nutrients: nutrientValues,
        source_type: original.source_type,
        provider: original.provider || undefined,
        provider_food_id: original.provider_food_id || undefined,
        provider_revision: original.provider_revision || undefined,
        source_url: original.source_url || undefined,
        source_updated_at: original.source_updated_at || undefined,
        confidence: original.confidence ?? undefined,
        assumptions: original.assumptions || [],
        source_snapshot: original.source_snapshot || {},
    };
    // Portion picker: a chosen real portion drives the item's label,
    // gram weight, and nutrients (portion × quantity) through the same
    // draft math as a freshly added food. "Custom portion…" keeps the
    // free-text fields exactly as edited.
    const portionSelect = field("portion_id");
    const chosenPortion =
        portionSelect && portionSelect.value !== "__custom__"
            ? (original.portions || []).find(
                  (portion) => portion.id === portionSelect.value,
              )
            : undefined;
    if (chosenPortion) {
        const factor = payload.quantity ?? 1;
        const scaled = {};
        for (const key of draftNutrientFields) {
            const value = chosenPortion.nutrients?.[key];
            if (value != null) {
                scaled[key] = Math.round(value * factor * 100) / 100;
            }
        }
        payload.nutrients = scaled;
        payload.portion_label =
            field("portion_label")?.value || chosenPortion.label;
        payload.gram_weight =
            chosenPortion.gram_weight == null
                ? payload.gram_weight
                : Math.round(chosenPortion.gram_weight * factor * 100) / 100;
        payload.source_snapshot = {
            ...payload.source_snapshot,
            selected_portion_id: chosenPortion.id,
            selected_portion_label: chosenPortion.label,
        };
    } else if (payload.quantity != null && payload.quantity > 0) {
        // No portion picker (manual foods, past-meal snapshots,
        // model-estimate photo items) or "Custom portion…": the
        // stored nutrients are totals for the item's ORIGINAL
        // quantity, so a quantity change rescales them here. Fields
        // the user hand-edited keep their DOM values; fields the
        // live editor already rescaled (draftAutoValue) recompute
        // from the original totals, never from the rescaled DOM.
        const baseQuantity = draftBaseQuantity(original);
        if (payload.quantity !== baseQuantity) {
            const rescaleField = (key, baseValue, assign) => {
                if (baseValue == null || !Number.isFinite(Number(baseValue)))
                    return;
                const rescaled = scaleDraftValue(
                    Number(baseValue),
                    baseQuantity,
                    payload.quantity,
                );
                const element = field(key);
                const domVal = draftNumber(element?.value);
                const untouched =
                    !element?.dataset?.draftEdited &&
                    (domVal === undefined
                        ? !element || element.value === ""
                        : domVal === Number(baseValue) ||
                          domVal === rescaled ||
                          (element?.dataset?.draftAutoValue !== undefined &&
                              String(domVal) ===
                                  element.dataset.draftAutoValue));
                if (untouched) assign(rescaled);
            };
            for (const key of draftNutrientFields) {
                rescaleField(key, original.nutrients?.[key], (rescaled) => {
                    payload.nutrients[key] = rescaled;
                });
            }
            rescaleField("gram_weight", original.gram_weight, (rescaled) => {
                payload.gram_weight = rescaled;
            });
        }
    }
    return payload;
}

function draftManualPayloadFromDom(index) {
    const root = document.querySelector(
        `[data-draft-pending-index="${index}"]`,
    );
    if (!root) throw new Error("Manual draft item is no longer available");
    const field = (name) => root.querySelector(`[data-draft-field="${name}"]`);
    const nutrientValues = Object.fromEntries(
        draftNutrientFields
            .map((key) => [key, draftNumber(field(key)?.value)])
            .filter(([, value]) => value !== undefined),
    );
    return {
        name: field("name")?.value || "",
        quantity: draftNumber(field("quantity")?.value),
        portion_label: field("portion_label")?.value || undefined,
        gram_weight: draftNumber(field("gram_weight")?.value),
        nutrients: nutrientValues,
        source_type: "user_supplied",
        assumptions: [],
        source_snapshot: { resolution_layer: "web_manual" },
    };
}

function draftItemEditor(item, index) {
    const nutrientFields = draftNutrientFields
        .map(
            (key) =>
                `<label class="field"><span>${escapeHtml(draftNutrientLabel(key))}</span><input data-draft-field="${key}" type="number" min="0" step="0.1" value="${escapeHtml(item.nutrients?.[key] ?? "")}" /></label>`,
        )
        .join("");
    const portionField = draftPortionField(item);
    // Photo-flow P3: item editors are collapsed by default — the
    // review reads as a compact list (name, provenance, kcal, portion)
    // and the full editor opens on tap. Expanded state lives in
    // mealDraftReview.expandedItems so re-renders preserve it.
    const expanded = mealDraftReview.expandedItems.has(
        item.id ?? `index:${index}`,
    );
    const calories = item.nutrients?.calories;
    // Simplified review (owner-approved 2026-11-12): the row IS the
    // item — name, portion, kcal — tapping it opens the quantity/unit
    // editor below; swiping it left (or Remove inside the editor)
    // removes it. Badges and provenance live inside the editor, off
    // the row's surface.
    return `<article class="meal-draft-item" data-draft-item-index="${index}"><button class="meal-draft-item-toggle" type="button" data-action="toggle-draft-item" data-index="${index}" aria-expanded="${expanded}"><span class="meal-draft-item-summary"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.portion_label || "")}</small></span><span class="meal-draft-item-kcal" data-draft-item-kcal>${calories != null ? `${number(calories)} kcal` : ""}</span><span class="meal-draft-item-chevron" aria-hidden="true">${expanded ? "▾" : "▸"}</span></button><div class="meal-draft-item-fields" ${expanded ? "" : "hidden"}><div class="meal-composer-grid"><label class="field"><span>Name</span><input data-draft-field="name" value="${escapeHtml(item.name)}" maxlength="500" required /></label>${portionField}<label class="field"><span>Quantity</span><input data-draft-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity ?? 1)}" /></label><label class="field"><span>Gram weight</span><input data-draft-field="gram_weight" type="number" min="0.01" step="0.1" value="${escapeHtml(item.gram_weight ?? "")}" /></label></div><div class="meal-composer-nutrients">${nutrientFields}</div><details class="food-audit"><summary>Provenance and assumptions</summary><div class="food-audit-body"><div>${sourceBadge(item.source_type)} ${confidenceBadge(item.confidence)}</div><div>${escapeHtml(item.provider || "Source snapshot preserved")}</div>${item.source_url ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">View source</a>` : ""}${item.assumptions?.length ? `<div>Assumptions: ${escapeHtml(item.assumptions.join("; "))}</div>` : ""}</div></details><button class="button button-quiet meal-draft-item-remove" type="button" data-action="remove-draft-item" data-index="${index}">Remove</button></div></article>`;
}

function draftManualEditor(item, index) {
    const nutrientFields = draftNutrientFields
        .map(
            (key) =>
                `<label class="field"><span>${escapeHtml(draftNutrientLabel(key))}</span><input data-draft-field="${key}" type="number" min="0" step="0.1" value="${escapeHtml(item.nutrients?.[key] ?? "")}" /></label>`,
        )
        .join("");
    return `<article class="meal-draft-item meal-composer-item" data-draft-pending-index="${index}"><div class="meal-composer-item-head"><div><strong>New manual food</strong><small>${sourceBadge("user_supplied")} Enter the nutrition used</small></div><button class="button button-primary button-small" type="button" data-action="save-draft-manual" data-index="${index}">Add item</button></div><div class="meal-composer-grid"><label class="field"><span>Name</span><input data-draft-field="name" value="${escapeHtml(item.name || "")}" maxlength="500" required /></label><label class="field"><span>Portion</span><input data-draft-field="portion_label" value="${escapeHtml(item.portion_label || "")}" placeholder="1 bowl, 1 slice…" /></label><label class="field"><span>Quantity</span><input data-draft-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity ?? 1)}" /></label><label class="field"><span>Gram weight</span><input data-draft-field="gram_weight" type="number" min="0.01" step="0.1" value="${escapeHtml(item.gram_weight ?? "")}" /></label></div><div class="meal-composer-nutrients">${nutrientFields}</div></article>`;
}

// --- Photo-flow P4: ONE save model for the draft review -----------
// Every edit (item fields, meal details) is local until "Save
// changes" commits it. Dirty state is tracked per item + details,
// shown in the save bar, and unsaved editor contents are snapshotted
// before any re-render and restored after it, so a re-render caused
// by another action (add text, add food, remove, question answer)
// can never silently discard an unsaved edit — the two-save trap
// this replaces (Save details re-rendered and dropped item edits).

function draftItemKey(item, index) {
    return item?.id ?? `index:${index}`;
}

function captureDraftUnsavedEdits() {
    const root = document.getElementById("meal-draft-review");
    const draft = mealDraftReview.draft;
    if (!root || !draft) return null;
    const readFields = (editor) => {
        const values = {};
        editor.querySelectorAll("[data-draft-field]").forEach((field) => {
            values[field.dataset.draftField] = field.value;
        });
        return values;
    };
    const items = new Map();
    root.querySelectorAll("[data-draft-item-index]").forEach((editor) => {
        const index = Number(editor.dataset.draftItemIndex);
        const record = draft.items[index];
        if (record) items.set(draftItemKey(record, index), readFields(editor));
    });
    const pending = new Map();
    root.querySelectorAll("[data-draft-pending-index]").forEach((editor) => {
        pending.set(
            Number(editor.dataset.draftPendingIndex),
            readFields(editor),
        );
    });
    const details = {};
    root.querySelectorAll("[data-draft-details] [data-draft-field]").forEach(
        (field) => {
            details[field.dataset.draftField] = field.value;
        },
    );
    return { items, pending, details };
}

function applyDraftUnsavedEdits(snapshot, draft) {
    if (!snapshot) return;
    const root = document.getElementById("meal-draft-review");
    if (!root) return;
    const writeFields = (editor, values) => {
        editor.querySelectorAll("[data-draft-field]").forEach((field) => {
            if (field.dataset.draftField in values) {
                field.value = values[field.dataset.draftField];
            }
        });
    };
    root.querySelectorAll("[data-draft-item-index]").forEach((editor) => {
        const index = Number(editor.dataset.draftItemIndex);
        const record = draft.items[index];
        const values = record
            ? snapshot.items.get(draftItemKey(record, index))
            : null;
        if (values) writeFields(editor, values);
    });
    root.querySelectorAll("[data-draft-pending-index]").forEach((editor) => {
        const values = snapshot.pending.get(
            Number(editor.dataset.draftPendingIndex),
        );
        if (values) writeFields(editor, values);
    });
    root.querySelectorAll("[data-draft-details] [data-draft-field]").forEach(
        (field) => {
            if (field.dataset.draftField in snapshot.details) {
                field.value = snapshot.details[field.dataset.draftField];
            }
        },
    );
}

function draftHasUnsavedChanges() {
    return mealDraftReview.detailsDirty || mealDraftReview.dirtyItems.size > 0;
}

/**
 * Show mealDraftReview.actionNote in the review WITHOUT a
 * re-render (photo-flow audit, 2026-11-12). The unsaved-edits
 * snapshot covers [data-draft-field] editors only — typed question
 * answers and add-text are not in it — so an error path that
 * re-rendered would silently discard the very text the user is
 * being asked to retry. The note element is created on first use
 * (before the save bar) and reused after; a later full render
 * produces the same element from the same state.
 */
function showDraftActionNoteInPlace() {
    const root = document.getElementById("meal-draft-review");
    if (!root || !mealDraftReview.actionNote) return;
    let note = root.querySelector("[data-draft-action-note]");
    if (!note) {
        note = document.createElement("p");
        note.className = "meal-draft-action-note";
        note.dataset.draftActionNote = "";
        note.setAttribute("role", "alert");
        const anchor =
            root.querySelector("[data-draft-savebar]") ||
            root.querySelector(".meal-draft-actions");
        if (anchor) anchor.before(note);
        else root.append(note);
    }
    note.textContent = mealDraftReview.actionNote;
}

function refreshDraftSaveBar() {
    const bar = document.querySelector("[data-draft-savebar]");
    if (!bar) return;
    const dirty = draftHasUnsavedChanges();
    const button = bar.querySelector('[data-action="save-draft-all"]');
    if (button) button.disabled = !dirty;
    const note = bar.querySelector("[data-draft-save-note]");
    if (note) {
        note.textContent = dirty
            ? "Unsaved changes"
            : (mealDraftReview.savedMessage ?? "");
        note.className = dirty ? "meal-draft-dirty" : "meal-draft-saved";
    }
}

// Live totals for the draft review (extracted from closed PR #342):
// while the user edits item fields, the totals strip and each row's
// kcal line follow the DOM values immediately instead of waiting for
// the next full re-render (which would drop focus mid-edit). Reads
// the same per-item nutrient fields the save flow commits. #342's
// version also refreshed the row subline with macro bits; that part
// rode its restructured row markup and is not ported.
function updateDraftTotalsLive() {
    const root = document.getElementById("meal-draft-review");
    if (!root) return;
    const totals = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    root.querySelectorAll("[data-draft-item-index]").forEach((editor) => {
        const readNum = (name) => {
            const val = editor.querySelector(
                `[data-draft-field="${name}"]`,
            )?.value;
            if (val == null || val === "") return null;
            const parsed = Number(val);
            return Number.isFinite(parsed) ? parsed : null;
        };
        const cal = readNum("calories");
        const p = readNum("protein_g");
        const c = readNum("carbs_g");
        const f = readNum("fat_g");
        if (cal != null) totals.calories += cal;
        if (p != null) totals.protein_g += p;
        if (c != null) totals.carbs_g += c;
        if (f != null) totals.fat_g += f;
        const kcalEl = editor.querySelector("[data-draft-item-kcal]");
        if (kcalEl)
            kcalEl.textContent = cal != null ? `${number(cal)} kcal` : "";
    });
    const totalsBox = root.querySelector(".meal-draft-totals");
    if (!totalsBox) return;
    const calEl = totalsBox.querySelector("[data-draft-total='calories']");
    const pEl = totalsBox.querySelector("[data-draft-total='protein_g']");
    const cEl = totalsBox.querySelector("[data-draft-total='carbs_g']");
    const fEl = totalsBox.querySelector("[data-draft-total='fat_g']");
    if (calEl)
        calEl.innerHTML = `${number(totals.calories)} <small>kcal</small>`;
    if (pEl) pEl.textContent = `${number(totals.protein_g, 1)} g`;
    if (cEl) cEl.textContent = `${number(totals.carbs_g, 1)} g`;
    if (fEl) fEl.textContent = `${number(totals.fat_g, 1)} g`;
}

/** Commit every dirty item, then the details, threading the draft
 * version through each PATCH. Returns the freshest draft. */
async function saveDraftChanges() {
    if (!mealDraftReview.draft || !draftHasUnsavedChanges()) {
        return mealDraftReview.draft;
    }
    const root = document.getElementById("meal-draft-review");
    const editors = [
        ...(root?.querySelectorAll("[data-draft-item-index]") ?? []),
    ];
    for (const editor of editors) {
        const index = Number(editor.dataset.draftItemIndex);
        const record = mealDraftReview.draft.items[index];
        if (
            !record ||
            !mealDraftReview.dirtyItems.has(draftItemKey(record, index))
        ) {
            continue;
        }
        const item = draftItemPayloadFromDom(index);
        const result = await api(
            `/api/app/meal-drafts/${mealDraftReview.draft.id}/items/${record.id}`,
            {
                method: "PATCH",
                body: JSON.stringify({
                    expected_version: mealDraftReview.draft.version,
                    item,
                }),
                keepPrevious: true,
            },
        );
        mealDraftReview.draft = result.draft;
        mealDraftReview.dirtyItems.delete(draftItemKey(record, index));
    }
    if (mealDraftReview.detailsDirty) {
        const detailsRoot = root?.querySelector("[data-draft-details]");
        const field = (name) =>
            detailsRoot?.querySelector(`[data-draft-field="${name}"]`);
        // Simplified review: meal type is the one editable detail on
        // the surface; description, logged-at and notes are display
        // values now and round-trip unchanged (the PATCH contract
        // still requires them).
        const result = await api(
            `/api/app/meal-drafts/${mealDraftReview.draft.id}`,
            {
                method: "PATCH",
                body: JSON.stringify({
                    expected_version: mealDraftReview.draft.version,
                    description: mealDraftReview.draft.description ?? null,
                    meal_type:
                        field("meal_type")?.value ||
                        mealDraftReview.draft.meal_type,
                    logged_at: mealDraftReview.draft.logged_at,
                    notes: mealDraftReview.draft.notes ?? null,
                }),
                keepPrevious: true,
            },
        );
        mealDraftReview.draft = result.draft;
        mealDraftReview.detailsDirty = false;
    }
    mealDraftReview.savedMessage = "All changes saved.";
    clearMealDraftReviewEdits(mealDraftReview.draft?.id);
    return mealDraftReview.draft;
}

// Simplified review (owner-approved 2026-11-12): a blocking question
// is one the photo pipeline raised because an item has NO nutrition
// values (blocking.ts owns the key contract server-side); it is the
// only question that may interrupt this surface, as one line above
// the note box. Every other open question is accepted as shown when
// the user confirms.
const DRAFT_BLOCKING_QUESTION_PREFIX = "photo_estimate_missing_";

function openBlockingQuestionItemNames(draft) {
    const names = [];
    for (const question of draft.questions) {
        if (
            question.status !== "open" ||
            !question.question_key?.startsWith(DRAFT_BLOCKING_QUESTION_PREFIX)
        ) {
            continue;
        }
        const item = question.item_id
            ? draft.items.find((record) => record.id === question.item_id)
            : undefined;
        names.push(item?.name ?? "One food");
    }
    return names;
}

/** A horizontal swipe left past this many px on a review row removes it. */
function draftSwipeRemoves(startX, endX, startY = 0, endY = 0) {
    const deltaX = startX - endX;
    const deltaY = startY - endY;
    return deltaX >= 64 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5;
}

/** "Thu, Nov 12 · 6:42 PM" in the profile timezone — the review's meta line. */
function draftLoggedLabel(value) {
    if (!value) return "Time not recorded";
    const timezone = state.bootstrap?.profile?.timezone || undefined;
    const date = new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: timezone,
    }).format(new Date(value));
    return `${date} · ${formatTime(value)}`;
}

function renderMealDraftReview(draft) {
    const root = document.getElementById("meal-draft-review");
    const snapshot = mealDraftReview.suppressSnapshot
        ? null
        : captureDraftUnsavedEdits();
    mealDraftReview.suppressSnapshot = false;
    const scrollHost = root?.closest("dialog");
    const scrollTop = scrollHost?.scrollTop ?? 0;
    mealDraftReview.draft = draft;
    if (!root) return;
    const totals = draft.totals || {};
    const expired =
        Boolean(draft.expires_at) &&
        Number.isFinite(Date.parse(draft.expires_at)) &&
        Date.parse(draft.expires_at) <= Date.now();
    const editable =
        ["open", "awaiting_answers", "awaiting_confirmation"].includes(
            draft.status,
        ) && !expired;
    const busyText = mealDraftReview.addTextBusy;
    const photoBusy = mealDraftReview.photoBusy;
    const blockingNames = editable ? openBlockingQuestionItemNames(draft) : [];
    // Multi-photo session strip: only for the draft this session's
    // photos produced (a pending draft reopened later has no Files).
    const photoSession =
        editable &&
        draft.source_mode === "photo" &&
        mealPhotoCapture.session?.draftId === draft.id
            ? mealPhotoCapture.session
            : null;
    root.innerHTML = `<div class="meal-draft-review">${draft.description ? `<p class="meal-draft-desc">${escapeHtml(draft.description)}</p>` : ""}<div class="meal-draft-meta" data-draft-details><span>${escapeHtml(draftLoggedLabel(draft.logged_at))}</span>${editable ? `<select class="meal-draft-mealtype" data-draft-field="meal_type" aria-label="Meal type">${mealTypeOptionsHtml(draft.meal_type)}</select>` : `<span>${escapeHtml(draft.meal_type)}</span>`}</div>${busyText || photoBusy ? `<div class="meal-draft-status" role="status"><span class="meal-draft-spinner" aria-hidden="true"></span><span class="meal-draft-status-text"><strong>Re-analyzing your meal</strong>${busyText ? `<small>Your note: “${escapeHtml(busyText)}”</small>` : ""}</span></div>` : ""}<div class="meal-draft-totals${busyText || photoBusy ? " meal-draft-dim" : ""}"><div class="meal-draft-total meal-draft-total-lead"><span>Calories</span><strong data-draft-total="calories">${number(totals.calories)} <small>kcal</small></strong></div><div class="meal-draft-total"><span>Protein</span><strong data-draft-total="protein_g">${number(totals.protein_g, 1)} g</strong></div><div class="meal-draft-total"><span>Carbs</span><strong data-draft-total="carbs_g">${number(totals.carbs_g, 1)} g</strong></div><div class="meal-draft-total"><span>Fat</span><strong data-draft-total="fat_g">${number(totals.fat_g, 1)} g</strong></div></div><div class="meal-draft-items${busyText || photoBusy ? " meal-draft-dim" : ""}">${draft.items.map(draftItemEditor).join("") || `<p class="tiny">No foods are in this draft yet.</p>`}${editable ? mealDraftReview.pendingManual.map(draftManualEditor).join("") : ""}</div>${photoSession ? `<div class="meal-draft-photos">${photoSession.files.map((file, i) => `<span class="meal-draft-photo-chip">Photo ${i + 1}<button class="button button-quiet button-small" type="button" data-action="remove-draft-photo" data-index="${i}" aria-label="Remove photo ${i + 1}">Remove</button></span>`).join("")}${photoSession.files.length < 3 ? photoCaptureMarkup({ inputId: "meal-draft-photo-file", label: "Add another photo", multiple: true }) : ""}</div>` : ""}${blockingNames.length ? `<p class="meal-draft-blocker">${escapeHtml(blockingNames.join(", "))} ${blockingNames.length === 1 ? "has" : "have"} no nutrition values yet. Tap the row to add values, or swipe left to remove.</p>` : ""}${editable && draft.source_mode === "photo" ? `<section class="meal-draft-notebox meal-draft-add-text"><label class="field"><span>Anything else to add?</span><input class="input meal-draft-add-text-input" id="meal-draft-add-text-input" type="text" placeholder="I added a good bit of butter…" maxlength="500" autocomplete="off" value="${busyText ? escapeHtml(busyText) : ""}" ${busyText || photoBusy ? "disabled" : ""} /></label><button class="button button-secondary meal-draft-add-text-button" type="button" data-action="add-draft-text" ${busyText || photoBusy ? "disabled" : ""}>Add to draft</button><p id="meal-draft-add-text-status" class="tiny meal-draft-add-text-message" role="status">${mealDraftReview.addTextMessage ? escapeHtml(mealDraftReview.addTextMessage) : ""}</p></section>` : editable ? `<section class="meal-draft-section meal-draft-search"><div class="panel-title"><h4>Add a food</h4><button class="button button-secondary button-small" type="button" data-action="add-draft-manual">Add manual food</button></div><input class="input" id="meal-draft-food-search" type="search" placeholder="Search oats, yogurt, chicken…" autocomplete="off" aria-label="Search foods to add" /><div id="meal-draft-food-results" class="meal-food-results"></div></section>` : ""}${editable ? `<div class="meal-draft-actions draft-sticky-bar"><button class="button button-primary meal-draft-confirm" type="button" data-action="confirm-meal-draft" ${busyText || photoBusy ? "disabled" : ""}>Confirm and log food</button><button class="button button-quiet" type="button" data-action="cancel-meal-draft" ${busyText || photoBusy ? "disabled" : ""}>Abandon draft</button></div>` : `<p class="tiny">This draft is ${escapeHtml((expired ? "expired" : draft.status).replaceAll("_", " "))}.</p>`}</div>`;
    applyDraftUnsavedEdits(snapshot, draft);
    if (scrollHost) scrollHost.scrollTop = scrollTop;
}

function renderDraftFoodResults(data) {
    const root = document.getElementById("meal-draft-food-results");
    if (!root) return;
    mealDraftReview.options.clear();
    const sections = [];
    if (data.candidates?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Verified foods</h4>${data.candidates
                .map((candidate, index) => {
                    const key = `candidate:${index}`;
                    mealDraftReview.options.set(key, {
                        kind: "candidate",
                        candidateId: candidate.candidate_id,
                    });
                    return `<button class="meal-search-result" type="button" data-action="select-draft-food-option" data-key="${key}"><span><strong>${escapeHtml([candidate.brand, candidate.name].filter(Boolean).join(" — ") || candidate.name)}</strong><small>${sourceBadge(candidate.provider)} ${escapeHtml(candidate.default_portion?.label || "Details available after selection")}</small></span><span>${candidate.default_portion?.calories == null ? "" : `${number(candidate.default_portion.calories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.savedFoods?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Saved foods</h4>${data.savedFoods
                .map((saved, index) => {
                    const key = `saved:${index}`;
                    mealDraftReview.options.set(key, {
                        kind: "food",
                        candidateId: saved.food?.candidate_id,
                        savedFoodId: saved.id,
                        portionId: saved.defaultPortionId,
                    });
                    return `<button class="meal-search-result" type="button" data-action="select-draft-food-option" data-key="${key}"><span><strong>${escapeHtml(saved.label)}</strong><small>${sourceBadge(saved.food?.provider)} ${escapeHtml(saved.food?.name || "Saved food")}</small></span><span>${number(foodPortion(saved.food, saved.defaultPortionId)?.nutrients?.calories)} kcal</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.recentMealItems?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Recent foods</h4>${data.recentMealItems
                .map((recent, index) => {
                    const key = `recent:${index}`;
                    mealDraftReview.options.set(key, {
                        kind: "recent",
                        recent,
                    });
                    return `<button class="meal-search-result" type="button" data-action="select-draft-food-option" data-key="${key}"><span><strong>${escapeHtml(recent.name)}</strong><small>${sourceBadge("past_meal")} ${escapeHtml(recentPortionSummary(recent))}</small></span><span>${recent.nutrients?.calories == null ? "" : `${number(recent.nutrients.calories * recentQuantity(recent))} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    root.innerHTML =
        sections.join("") ||
        `<p class="tiny">No matches yet. Try a food name or add a manual food.</p>`;
}

async function searchDraftFoods(query) {
    const root = document.getElementById("meal-draft-food-results");
    if (!root) return;
    const { seq, controller } = beginSurfaceSearch(mealDraftReview);
    root.innerHTML = `<p class="tiny">Searching verified foods and personal history…</p>`;
    try {
        const data = await api(
            `/api/app/food-search?query=${encodeURIComponent(query)}&limit=8`,
            { keepPrevious: true, signal: controller.signal },
        );
        if (
            !isCurrentSurfaceSearch(
                mealDraftReview,
                seq,
                "meal-draft-food-search",
                query,
            )
        ) {
            return;
        }
        renderDraftFoodResults(data);
    } catch (error) {
        if (error?.name === "AbortError" || seq !== mealDraftReview.searchSeq)
            return;
        root.innerHTML = `<p class="tiny">${escapeHtml(error.message || "Food search failed")}</p>`;
    }
}

async function selectDraftFoodOption(key) {
    const option = mealDraftReview.options.get(key);
    const draft = mealDraftReview.draft;
    const expired =
        Boolean(draft?.expires_at) &&
        Number.isFinite(Date.parse(draft.expires_at)) &&
        Date.parse(draft.expires_at) <= Date.now();
    if (
        !option ||
        !draft ||
        expired ||
        !["open", "awaiting_answers", "awaiting_confirmation"].includes(
            draft.status,
        )
    ) {
        return;
    }
    let item;
    if (option.kind === "candidate" || option.kind === "food") {
        item = {
            candidate_id: option.candidateId,
            saved_food_id: option.savedFoodId,
            portion_id: option.portionId,
            quantity: 1,
        };
    } else {
        const quantity = recentQuantity(option.recent);
        item = {
            name: option.recent.name,
            quantity,
            portion_label: option.recent.portionLabel || undefined,
            nutrients: scaleRecentNutrients(option.recent.nutrients, quantity),
            source_type: "past_meal",
            provider: option.recent.provider,
            provider_food_id: option.recent.providerFoodId,
            source_snapshot: {
                resolution_layer: "personal_history",
                meal_id: option.recent.mealId,
                item_id: option.recent.itemId,
            },
        };
    }
    const result = await api(
        `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/items`,
        {
            method: "POST",
            body: JSON.stringify({ expected_version: draft.version, item }),
            keepPrevious: true,
        },
    );
    mealDraftReview.pendingManual = [];
    renderMealDraftReview(result.draft);
    toast("Food added to draft.");
    searchDraftFoods("");
}

async function lookupDraftFoodBarcode() {
    const input = document.getElementById("meal-draft-food-barcode");
    const root = document.getElementById("meal-draft-food-results");
    if (!input || !root || !input.value.trim()) return;
    const { seq, controller } = beginSurfaceSearch(mealDraftReview);
    root.innerHTML = `<p class="tiny">Looking up the package barcode…</p>`;
    const data = await api(
        `/api/app/food-barcode?barcode=${encodeURIComponent(input.value.trim())}`,
        { keepPrevious: true, signal: controller.signal },
    );
    if (seq !== mealDraftReview.searchSeq) return;
    renderDraftFoodResults({ ...data, savedFoods: [], recentMealItems: [] });
}

async function openMealDraft(id, { initialDraft = null } = {}) {
    window.clearTimeout(mealDraftReview.searchTimer);
    mealDraftReview.searchController?.abort();
    mealDraftReview.searchSeq = (mealDraftReview.searchSeq || 0) + 1;
    mealDraftReview.draft = null;
    mealDraftReview.options.clear();
    mealDraftReview.pendingManual = [];
    mealDraftReview.addTextMessage = null;
    mealDraftReview.addTextWorking = false;
    mealDraftReview.actionNote = null;
    mealDraftReview.dirtyItems.clear();
    mealDraftReview.detailsDirty = false;
    mealDraftReview.expandedItems.clear();
    mealDraftReview.savedMessage = null;
    mealDraftReview.suppressSnapshot = true;
    openDialog(
        "Review meal draft",
        initialDraft
            ? `<div id="meal-draft-review"></div>`
            : `<div id="meal-draft-review"><div class="skeleton" style="width:min(70vw,320px);height:54px"></div><p class="sr-only" role="status">Loading draft…</p></div>`,
    );
    const draft =
        initialDraft ??
        (
            await api(`/api/app/meal-drafts/${encodeURIComponent(id)}`, {
                keepPrevious: true,
            })
        ).draft;
    renderMealDraftReview(draft);
    const storedEdits = readMealDraftReviewEdits(draft?.id);
    if (storedEdits) {
        if (storedEdits.pendingManual?.length) {
            mealDraftReview.pendingManual = storedEdits.pendingManual;
            mealDraftReview.suppressSnapshot = true;
            renderMealDraftReview(draft);
        }
        applyDraftUnsavedEdits(storedEdits, draft);
        for (const key of storedEdits.dirtyItems || []) {
            mealDraftReview.dirtyItems.add(key);
        }
        if (storedEdits.detailsDirty) {
            mealDraftReview.detailsDirty = true;
        }
        if (storedEdits.addText) {
            const addTextInput = document.getElementById(
                "meal-draft-add-text-input",
            );
            if (addTextInput) addTextInput.value = storedEdits.addText;
        }
        refreshDraftSaveBar();
    }
    searchDraftFoods("");
}

const mealPhotoCapture = {
    idempotencyKey: null,
    submitting: false,
    entryControl: null,
    // Multi-photo session (2026-11-12): the prepared photo Files of
    // the draft currently under review, held ONLY for this session —
    // photos are never retained server-side, so removing one here
    // re-runs the estimate with the rest and replaces the draft.
    session: null,
};

function installMealPhotoEntryCapture() {
    if (mealPhotoCapture.entryControl?.isConnected) return;
    const host = document.createElement("div");
    host.id = "meal-photo-entry-capture";
    host.hidden = true;
    host.innerHTML = photoCaptureMarkup({
        inputId: "meal-photo-entry-file",
        label: "Meal photo",
        multiple: true,
    });
    host.addEventListener("photo-capture:change", (event) => {
        const files = event.detail?.files ?? [];
        if (files.length) void submitMealPhoto(files);
    });
    host.addEventListener("photo-capture:cancel", () => {
        if (!mealPhotoCapture.submitting) {
            void openMealPhotoDialog({ autoOpenCamera: false });
        }
    });
    document.body.append(host);
    mealPhotoCapture.entryControl = host.querySelector("[data-photo-capture]");
}

function startMealPhotoCapture() {
    installMealPhotoEntryCapture();
    mealPhotoCapture.idempotencyKey = `web-meal-photo:${crypto.randomUUID()}`;
    mealPhotoCapture.submitting = false;
    const cameraButton =
        mealPhotoCapture.entryControl?.querySelector(
            '[data-capture-action="camera"]',
        ) ?? null;
    if (!cameraButton) {
        void openMealPhotoDialog({ autoOpenCamera: false });
        return;
    }
    // No dialog, route render, or animation frame may intervene: this
    // click is the Log by photo tap's own capture invocation.
    cameraButton.click();
}

function openMealPhotoProcessingDialog() {
    openDialog(
        "Log by photo",
        `<div class="meal-photo-capture">
            <p class="tiny meal-photo-status" id="meal-photo-status" role="status"></p>
        </div>`,
    );
}

async function openMealPhotoDialog({ autoOpenCamera = true } = {}) {
    mealPhotoCapture.idempotencyKey = `web-meal-photo:${crypto.randomUUID()}`;
    mealPhotoCapture.submitting = false;
    // Photo-flow audit (2026-11-12): camera-first means the tap on
    // "Log by photo" IS the camera action — no pre-capture form. The
    // dialog carries only the capture control, its status line, and
    // the manual fallback; the moment a photo lands, the estimate
    // runs (confirm-before-save still gates the actual logging, on
    // the review). Meal type is no longer asked here: it defaults
    // from the local time of day and stays editable on the review.
    openDialog(
        "Log by photo",
        `<div class="meal-photo-capture">
            <p class="meal-photo-lede">Photos are processed transiently — never kept. Up to 3 photos of the same meal; different angles count once.</p>
            <div class="field">${photoCaptureMarkup({ inputId: "meal-photo-file", label: "Meal photo", multiple: true })}</div>
            <p class="tiny meal-photo-status" id="meal-photo-status" role="alert"></p>
            <div class="auth-actions">
                <button class="button button-secondary" type="button" data-action="meal-photo-manual">Log manually instead</button>
                <button class="button button-quiet" type="button" data-action="close-dialog">Done</button>
            </div>
        </div>`,
    );
    const control = document.querySelector(
        ".meal-photo-capture [data-photo-capture]",
    );
    if (!control) return;
    control.addEventListener("photo-capture:change", () => {
        void submitMealPhoto();
    });
    // This sheet is a fallback (a cancelled direct capture, or the
    // return after removing a draft's last photo), not the Log by
    // photo entry — that entry invokes its pre-mounted capture
    // control directly. Only a caller that explicitly asks for an
    // auto-open gets the next-frame camera click; a fallback sheet
    // stays put so the user can choose the library or finish.
    if (!autoOpenCamera) return;
    requestAnimationFrame(() => {
        if (!control.isConnected) return;
        control.querySelector('[data-capture-action="camera"]')?.click();
    });
}

async function submitMealPhoto(sourceFiles = null) {
    // One estimate in flight per capture; a control can deliver
    // repeatedly (camera restore, a re-pick) and a second submission
    // would double-post the same photos.
    if (mealPhotoCapture.submitting) return;
    const fromEntry = Array.isArray(sourceFiles);
    const input = document.getElementById(
        fromEntry ? "meal-photo-entry-file" : "meal-photo-file",
    );
    const selected = [...(sourceFiles ?? input?.files ?? [])];
    if (!selected.length) {
        if (!fromEntry) {
            const status = document.getElementById("meal-photo-status");
            if (status)
                status.textContent = "Take or choose a meal photo first.";
        }
        return;
    }
    if (selected.length > 3) {
        if (!fromEntry) {
            const status = document.getElementById("meal-photo-status");
            if (status) status.textContent = "Up to 3 photos per meal.";
        }
        return;
    }
    // The camera has already returned when the entry control calls
    // this — only now may a surface paint, and it carries progress
    // rather than the pre-capture form.
    if (fromEntry) openMealPhotoProcessingDialog();
    const status = document.getElementById("meal-photo-status");
    const say = (message) => {
        if (status) status.textContent = message;
    };
    // Clear the input so picking the SAME photo again later still
    // fires a change event (a held value would silently swallow it).
    if (input) input.value = "";
    if (!mealPhotoCapture.idempotencyKey) {
        mealPhotoCapture.idempotencyKey = `web-meal-photo:${crypto.randomUUID()}`;
    }
    mealPhotoCapture.submitting = true;
    try {
        // Photo-flow P7: shrink the frame client-side before upload —
        // the vision pass needs none of a phone camera's megapixels, and
        // every megabyte is upload time on a mobile connection. The
        // per-photo prepare pipeline is unchanged for multi-photo
        // (2026-11-12): each frame is downscaled and EXIF-stripped on
        // its own, exactly as the single-photo flow always did.
        say(selected.length > 1 ? "Preparing photos…" : "Preparing photo…");
        // Time the on-device prepare so the split between client prep
        // and server work is visible in the [meal_photo] receive log —
        // Nov 11's ~10 s perceived lag was nearly all this step while
        // the server answered in 276 ms. Reported as client_prepare_ms;
        // the server only ever logs it, never acts on it.
        const prepareStartedAt = Date.now();
        const preparedFiles = await Promise.all(
            selected.map((file) => downscaleImageFile(file)),
        );
        if (preparedFiles.some((prepared) => prepared.size > 8 * 1024 * 1024)) {
            return say(
                "One photo is over the 8 MB limit — choose a smaller one.",
            );
        }
        const clientPrepareMs = Math.max(0, Date.now() - prepareStartedAt);
        const form = new FormData();
        for (const prepared of preparedFiles) form.append("file", prepared);
        form.append("client_prepare_ms", String(clientPrepareMs));
        // Photo-flow audit (2026-11-12): the slot follows the local
        // time of day in the user's timezone (an evening photo is
        // dinner, not the old hard-coded lunch); the review's Meal
        // details select remains the place to change it.
        form.append(
            "meal_type",
            defaultMealType(new Date(), state.bootstrap?.profile?.timezone),
        );
        // Photo-flow P6: a photo is taken when it is taken — stamp NOW,
        // not a synthetic date slot; the server defaults to now as well.
        form.append("logged_at", new Date().toISOString());
        if (mealPhotoCapture.idempotencyKey) {
            form.append("idempotency_key", mealPhotoCapture.idempotencyKey);
        }
        // Photo-flow P7: real staged progress instead of one static
        // line — the wait stays, the silence goes.
        say("Sending photo…");
        const stageTimers = [
            setTimeout(() => say("Identifying foods and portions…"), 2500),
            setTimeout(() => say("Looking up nutrition…"), 6500),
            setTimeout(
                () =>
                    say(
                        "Still working — this photo is taking a little longer than usual.",
                    ),
                12000,
            ),
        ];
        try {
            const result = await api("/api/app/meal-photo", {
                method: "POST",
                body: form,
            });
            // Multi-photo session (2026-11-12): the prepared files
            // stay with this session's review so a photo can be
            // removed (or another added) before confirming.
            mealPhotoCapture.session = {
                draftId: result.draft.id,
                files: preparedFiles,
            };
            await openMealDraft(result.draft.id, {
                initialDraft: result.draft,
            });
        } finally {
            for (const timer of stageTimers) clearTimeout(timer);
        }
    } catch (error) {
        say(error.message || "The photo estimate failed. Nothing was logged.");
    } finally {
        mealPhotoCapture.submitting = false;
    }
}

async function reestimateDraftPhotos(files) {
    const draft = mealDraftReview.draft;
    const session = mealPhotoCapture.session;
    if (!draft || !session || session.draftId !== draft.id) return;
    mealDraftReview.photoBusy = true;
    renderMealDraftReview(draft);
    const form = new FormData();
    for (const file of files) form.append("file", file);
    form.append("meal_type", draft.meal_type);
    form.append("logged_at", draft.logged_at);
    form.append("client_prepare_ms", "0");
    try {
        const result = await api("/api/app/meal-photo", {
            method: "POST",
            body: form,
        });
        mealPhotoCapture.session = { draftId: result.draft.id, files };
        await api(
            `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/cancel`,
            {
                method: "POST",
                body: JSON.stringify({
                    expected_version: draft.version,
                    confirm: true,
                }),
                keepPrevious: true,
            },
        ).catch(() => {
            // The replacement already exists; a lingering superseded
            // draft is a Today-list nuisance, never a wrong log.
        });
        mealDraftReview.photoBusy = false;
        renderMealDraftReview(result.draft);
        toast("Draft updated from your photos.");
    } catch (error) {
        mealDraftReview.photoBusy = false;
        renderMealDraftReview(mealDraftReview.draft);
        toast(
            error.message || "The photo estimate failed. Draft unchanged.",
            "error",
        );
    }
}

/** Prepare and add photos picked in the review's own capture control. */
async function addDraftPhotos(rawFiles) {
    const session = mealPhotoCapture.session;
    if (!session) return;
    const room = 3 - session.files.length;
    if (room <= 0) {
        toast("Up to 3 photos per meal.", "error");
        return;
    }
    const prepared = await Promise.all(
        rawFiles.slice(0, room).map((file) => downscaleImageFile(file)),
    );
    if (rawFiles.length > room) {
        toast("Up to 3 photos per meal — extra photos were left off.");
    }
    await reestimateDraftPhotos([...session.files, ...prepared]);
}

// The review's Add-another-photo control reports through the shared
// capture event; every other control on the page ignores this
// listener (their flows read files at submit time, as before).
document.addEventListener("photo-capture:change", (event) => {
    const control = event.detail?.control;
    if (!control?.querySelector?.("#meal-draft-photo-file")) return;
    const files = event.detail?.files ?? [];
    if (files.length) void addDraftPhotos(files);
});
function foodTitle(food) {
    return [food.brand, food.name].filter(Boolean).join(" — ") || "Food";
}

function foodPortion(food, portionId) {
    const portions = food?.portions || [];
    if (!portions.length) return null;
    const hasCalories = (portion) =>
        portion?.nutrients?.calories != null &&
        Number.isFinite(Number(portion.nutrients.calories));
    const requested = portionId
        ? portions.find((portion) => portion.id === portionId)
        : null;
    if (requested && hasCalories(requested)) return requested;
    const nonHeadline = portions.find(
        (portion) =>
            hasCalories(portion) &&
            !/guideline amount|quantity not specified/i.test(
                portion.label || "",
            ),
    );
    return (
        nonHeadline || portions.find(hasCalories) || requested || portions[0]
    );
}

// Custom portion scaling (W2 logging math Finding 2): a custom
// gram weight rescales the selected portion's nutrients by
// customGramWeight / portion.gram_weight — or, when the portion
// carries no gram weight of its own, the food's per-100g panel by
// customGramWeight / 100. Mirrors the server's candidateMealItem
// rule exactly so the composer preview matches what gets saved.
// `nutrients` is the per-unit scaled panel (rounded like the
// server); `baseNutrients` + `factor` let callers apply quantity in
// the same single step the server uses.
function composerCustomPortionNutrients(food, portionId, customGramWeight) {
    const portion = foodPortion(food, portionId);
    const base = portion?.nutrients || {};
    const grams = Number(customGramWeight);
    if (!Number.isFinite(grams) || grams <= 0) {
        return { portion, nutrients: base, factor: 1, baseNutrients: base };
    }
    const portionGrams = Number(portion?.gram_weight);
    if (Number.isFinite(portionGrams) && portionGrams > 0) {
        const ratio = grams / portionGrams;
        const scaled = {};
        for (const [key, value] of Object.entries(base)) {
            if (value != null && Number.isFinite(Number(value))) {
                scaled[key] = Math.round(Number(value) * ratio * 100) / 100;
            }
        }
        return {
            portion,
            nutrients: scaled,
            factor: ratio,
            baseNutrients: base,
        };
    }
    const per100 = food?.nutrients_per_100g;
    if (
        per100 &&
        per100.calories != null &&
        Number.isFinite(Number(per100.calories))
    ) {
        const ratio = grams / 100;
        const scaled = {};
        for (const [key, value] of Object.entries(per100)) {
            if (value != null && Number.isFinite(Number(value))) {
                scaled[key] = Math.round(Number(value) * ratio * 100) / 100;
            }
        }
        return {
            portion,
            nutrients: scaled,
            factor: ratio,
            baseNutrients: per100,
        };
    }
    return { portion, nutrients: base, factor: 1, baseNutrients: base };
}

function foodMacroLine(food, portionId, item = null) {
    const portion = foodPortion(food, portionId);
    if (!portion) return "No declared portion";
    if (item?.customPortion) {
        const resolved = composerCustomPortionNutrients(
            food,
            portionId,
            item.customGramWeight,
        );
        const nutrients = resolved.nutrients || {};
        const customGrams = Number(item.customGramWeight);
        const label =
            item.portionLabel ||
            (Number.isFinite(customGrams) && customGrams > 0
                ? `${number(customGrams, 1)} g`
                : portion.label);
        return `${escapeHtml(label)} · ${number(nutrients.calories)} kcal · P ${number(nutrients.protein_g, 1)}g · C ${number(nutrients.carbs_g, 1)}g · F ${number(nutrients.fat_g, 1)}g`;
    }
    const nutrients = portion.nutrients || {};
    return `${escapeHtml(portion.label)} · ${number(nutrients.calories)} kcal · P ${number(nutrients.protein_g, 1)}g · C ${number(nutrients.carbs_g, 1)}g · F ${number(nutrients.fat_g, 1)}g`;
}
/**
 * Portion picker helpers (search ranking + portion picker slice).
 * The server serializes portions natural-first (cup before fl oz,
 * per-100 g last, guideline / quantity-not-specified rows never
 * headlined), so the client renders them in the order received and
 * only adds the gram weight each option label is missing.
 */
function portionOptionLabelJs(portion) {
    if (portion.gram_weight == null) return portion.label;
    if (/\d+(?:\.\d+)?\s*g\b/i.test(portion.label)) return portion.label;
    return `${portion.label} · ${number(portion.gram_weight, 1)} g`;
}

function draftPortionField(item) {
    const portions = item.portions || [];
    if (!portions.length) {
        return `<label class="field"><span>Portion</span><input data-draft-field="portion_label" value="${escapeHtml(item.portion_label || "")}" placeholder="1 bowl, 1 slice…" /></label>`;
    }
    const selectedId = item.source_snapshot?.selected_portion_id;
    const options = portions
        .map(
            (portion) =>
                `<option value="${escapeHtml(portion.id)}" ${portion.id === selectedId ? "selected" : ""}>${escapeHtml(portionOptionLabelJs(portion))}</option>`,
        )
        .join("");
    return `<label class="field"><span>Portion</span><select data-draft-field="portion_id">${options}<option value="__custom__">Custom portion…</option></select></label><label class="field"><span>Portion label</span><input data-draft-field="portion_label" value="${escapeHtml(item.portion_label || "")}" placeholder="1 bowl, 1 slice…" /></label>`;
}

function applyDraftPortionToEditor(select) {
    const root = select.closest("[data-draft-item-index]");
    if (!root) return;
    const index = Number(root.dataset.draftItemIndex);
    const item = mealDraftReview.draft?.items?.[index];
    const portion = (item?.portions || []).find(
        (entry) => entry.id === select.value,
    );
    if (!portion) {
        updateDraftTotalsLive();
        return;
    }
    const quantity =
        draftNumber(
            root.querySelector('[data-draft-field="quantity"]')?.value,
        ) ?? 1;
    const setField = (name, value) => {
        const element = root.querySelector(`[data-draft-field="${name}"]`);
        if (element) {
            element.value = value ?? "";
            // Portion-driven writes are authoritative: any earlier
            // hand-edit / live-rescale markers for the field lapse.
            delete element.dataset.draftEdited;
            delete element.dataset.draftAutoValue;
        }
    };
    setField("portion_label", portion.label);
    if (portion.gram_weight != null) {
        setField(
            "gram_weight",
            Math.round(portion.gram_weight * quantity * 100) / 100,
        );
    }
    for (const key of draftNutrientFields) {
        const value = portion.nutrients?.[key];
        setField(
            key,
            value == null ? "" : Math.round(value * quantity * 100) / 100,
        );
    }
    updateDraftTotalsLive();
}

// Live companion to the draftItemPayloadFromDom rescale: when the
// quantity of a portion-picker-less (or custom-portion) draft item
// changes, rewrite its nutrient/gram inputs from the ORIGINAL totals
// so the editor shows the same numbers the save will store. Fields
// the user hand-edited (draftEdited) are never overwritten; written
// fields carry draftAutoValue so the payload builder can tell a
// live-rescaled value from a hand edit.
function applyDraftQuantityToEditor(input) {
    const root = input?.closest?.("[data-draft-item-index]");
    if (!root) return;
    const index = Number(root.dataset.draftItemIndex);
    const original = mealDraftReview.draft?.items?.[index];
    if (!original) return;
    const portionSelect = root.querySelector('[data-draft-field="portion_id"]');
    if (portionSelect && portionSelect.value !== "__custom__") {
        applyDraftPortionToEditor(portionSelect);
        return;
    }
    const nextQuantity = draftNumber(input.value);
    if (nextQuantity == null || nextQuantity <= 0) return;
    const baseQuantity = draftBaseQuantity(original);
    const setAuto = (name, baseValue) => {
        if (baseValue == null || !Number.isFinite(Number(baseValue))) return;
        const element = root.querySelector(`[data-draft-field="${name}"]`);
        if (!element || element.dataset.draftEdited) return;
        const rescaled = scaleDraftValue(
            Number(baseValue),
            baseQuantity,
            nextQuantity,
        );
        element.value = rescaled;
        element.dataset.draftAutoValue = String(rescaled);
    };
    for (const key of draftNutrientFields) {
        setAuto(key, original.nutrients?.[key]);
    }
    setAuto("gram_weight", original.gram_weight);
    updateDraftTotalsLive();
}

document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches('[data-composer-field="portion_id"]')) {
        // Re-render so the macro line follows the chosen portion (and
        // the Custom portion… escape can reveal its free-text fields).
        syncMealComposerFromDom();
        renderMealComposerItems();
        return;
    }
    if (target.matches('#meal-form select[name="meal_type"]')) {
        mealComposer.mealTypeTouched = true;
        persistMealComposerState();
        syncMealComposerClearButton();
        // Usuals are per meal slot: refetch for the newly chosen slot.
        void loadMealUsuals();
    }
    if (
        target.closest?.("#meal-form") &&
        (target.matches('input[name="from_pantry"]') ||
            target.matches('textarea[name="notes"]') ||
            target.matches("[data-composer-field]"))
    ) {
        syncMealComposerFromDom();
        persistMealComposerState();
        syncMealComposerClearButton();
    }
    if (target.matches('[data-draft-field="portion_id"]')) {
        applyDraftPortionToEditor(target);
    }
    if (target.matches('[data-draft-field="quantity"]')) {
        applyDraftQuantityToEditor(target);
    }
    if (target.matches("[data-recipe-plan-toggle]")) {
        // Consolidated create: checking "Also add to plan" reveals
        // the plan fields and swaps the submit to the compose path;
        // unchecking disables them again so they neither validate
        // nor submit.
        syncRecipePlanSection(target.closest("form"));
    }
});

// Composer survival (W1c, audit/area6-sync-auth.md Findings 4 & 5):
// Persist the in-progress manual meal composer (items, quantities,
// portions, notes, meal type, pantry toggle) in localStorage so an OS
// app kill, browser/tab close, full-page navigation, or mid-task 401
// session expiry never eats the user's meal. Matches server meal
// drafts' 24-hour TTL and clears immediately on successful log,
// explicit discard, or sign-out.
const MEAL_COMPOSER_DRAFT_KEY = "munch.meal-composer-draft";
const MEAL_COMPOSER_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MEAL_DRAFT_REVIEW_EDITS_KEY = "munch.meal-draft-review-edits";
const VALID_MEAL_TYPES = new Set(["breakfast", "lunch", "dinner", "snack"]);

function normalizeComposerDraftItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const quantity = Number(raw.quantity);
    const safeQuantity =
        Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
    if (raw.kind === "food") {
        if (!raw.food || typeof raw.food !== "object") return null;
        return {
            kind: "food",
            food: raw.food,
            candidateId: raw.candidateId ?? raw.food.candidate_id,
            savedFoodId: raw.savedFoodId,
            portionId: raw.portionId ?? raw.food.portions?.[0]?.id,
            quantity: safeQuantity,
            customPortion: Boolean(raw.customPortion),
            portionLabel:
                typeof raw.portionLabel === "string" ? raw.portionLabel : "",
            customGramWeight:
                raw.customGramWeight == null
                    ? ""
                    : String(raw.customGramWeight),
        };
    }
    if (raw.kind === "recent" || raw.kind === "manual") {
        return {
            kind: raw.kind,
            name: typeof raw.name === "string" ? raw.name : "",
            quantity: safeQuantity,
            portionLabel:
                typeof raw.portionLabel === "string" ? raw.portionLabel : "",
            nutrients:
                raw.nutrients && typeof raw.nutrients === "object"
                    ? raw.nutrients
                    : {},
            sourceType:
                typeof raw.sourceType === "string"
                    ? raw.sourceType
                    : raw.kind === "recent"
                      ? "past_meal"
                      : "user_supplied",
            provider: raw.provider,
            providerFoodId: raw.providerFoodId,
            fromUsuals: Boolean(raw.fromUsuals),
            sourceSnapshot: raw.sourceSnapshot,
        };
    }
    return null;
}

function hasMealComposerDraftContent(draft) {
    if (!draft || typeof draft !== "object") return false;
    return Boolean(
        (Array.isArray(draft.items) && draft.items.length > 0) ||
        (typeof draft.notes === "string" && draft.notes.trim().length > 0) ||
        draft.fromPantry === true ||
        draft.mealTypeTouched === true,
    );
}

function readMealComposerDraft(now = Date.now()) {
    try {
        const raw = localStorage.getItem(MEAL_COMPOSER_DRAFT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") {
            localStorage.removeItem(MEAL_COMPOSER_DRAFT_KEY);
            return null;
        }
        if (
            typeof parsed.savedAt === "number" &&
            (parsed.savedAt > now + 60_000 ||
                now - parsed.savedAt > MEAL_COMPOSER_DRAFT_TTL_MS)
        ) {
            localStorage.removeItem(MEAL_COMPOSER_DRAFT_KEY);
            return null;
        }
        const items = Array.isArray(parsed.items)
            ? parsed.items.map(normalizeComposerDraftItem).filter(Boolean)
            : [];
        const mealType = VALID_MEAL_TYPES.has(parsed.mealType)
            ? parsed.mealType
            : null;
        const notes = typeof parsed.notes === "string" ? parsed.notes : "";
        const fromPantry = parsed.fromPantry === true;
        const mealTypeTouched = parsed.mealTypeTouched === true;
        const idempotencyKey =
            typeof parsed.idempotencyKey === "string" &&
            parsed.idempotencyKey.trim()
                ? parsed.idempotencyKey
                : null;
        const draft = {
            version: 1,
            items,
            mealType,
            mealTypeTouched,
            notes,
            fromPantry,
            idempotencyKey,
            reopenAfterAuth: parsed.reopenAfterAuth === true,
            savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : now,
        };
        if (!hasMealComposerDraftContent(draft)) return null;
        return draft;
    } catch {
        return null;
    }
}

function writeMealComposerDraft(draft) {
    try {
        if (!hasMealComposerDraftContent(draft)) {
            localStorage.removeItem(MEAL_COMPOSER_DRAFT_KEY);
            return false;
        }
        localStorage.setItem(
            MEAL_COMPOSER_DRAFT_KEY,
            JSON.stringify({
                version: 1,
                items: draft.items,
                mealType: VALID_MEAL_TYPES.has(draft.mealType)
                    ? draft.mealType
                    : null,
                mealTypeTouched: Boolean(draft.mealTypeTouched),
                notes: typeof draft.notes === "string" ? draft.notes : "",
                fromPantry: Boolean(draft.fromPantry),
                idempotencyKey:
                    typeof draft.idempotencyKey === "string" &&
                    draft.idempotencyKey.trim()
                        ? draft.idempotencyKey
                        : null,
                reopenAfterAuth: Boolean(draft.reopenAfterAuth),
                savedAt:
                    typeof draft.savedAt === "number"
                        ? draft.savedAt
                        : Date.now(),
            }),
        );
        return true;
    } catch {
        return false;
    }
}

function clearMealComposerDraft() {
    try {
        localStorage.removeItem(MEAL_COMPOSER_DRAFT_KEY);
    } catch {
        // Storage unavailable.
    }
}

function syncMealComposerClearButton() {
    const button = document.getElementById("meal-composer-clear");
    if (!button) return;
    const form = document.getElementById("meal-form");
    const notes = form?.querySelector('textarea[name="notes"]')?.value || "";
    const fromPantry = Boolean(
        form?.querySelector('input[name="from_pantry"]')?.checked,
    );
    button.hidden = !hasMealComposerDraftContent({
        items: mealComposer.items,
        notes,
        fromPantry,
        mealTypeTouched: mealComposer.mealTypeTouched,
    });
}

function persistMealComposerState({ reopenAfterAuth = false } = {}) {
    const form = document.getElementById("meal-form");
    if (!form) return false;
    syncMealComposerFromDom();
    const mealType =
        form.querySelector('select[name="meal_type"]')?.value || null;
    const notes = form.querySelector('textarea[name="notes"]')?.value || "";
    const fromPantry = Boolean(
        form.querySelector('input[name="from_pantry"]')?.checked,
    );
    const existing = readMealComposerDraft();
    return writeMealComposerDraft({
        items: mealComposer.items,
        mealType,
        mealTypeTouched: mealComposer.mealTypeTouched,
        notes,
        fromPantry,
        idempotencyKey: mealComposer.idempotencyKey,
        reopenAfterAuth: reopenAfterAuth || Boolean(existing?.reopenAfterAuth),
        savedAt: Date.now(),
    });
}

function readMealDraftReviewEdits(draftId = null, now = Date.now()) {
    try {
        const raw = localStorage.getItem(MEAL_DRAFT_REVIEW_EDITS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            typeof parsed !== "object" ||
            typeof parsed.draftId !== "string" ||
            !parsed.draftId
        ) {
            localStorage.removeItem(MEAL_DRAFT_REVIEW_EDITS_KEY);
            return null;
        }
        if (
            typeof parsed.savedAt === "number" &&
            (parsed.savedAt > now + 60_000 ||
                now - parsed.savedAt > MEAL_COMPOSER_DRAFT_TTL_MS)
        ) {
            localStorage.removeItem(MEAL_DRAFT_REVIEW_EDITS_KEY);
            return null;
        }
        if (draftId && parsed.draftId !== draftId) return null;
        return {
            version: 1,
            draftId: parsed.draftId,
            items: new Map(Array.isArray(parsed.items) ? parsed.items : []),
            pending: new Map(
                Array.isArray(parsed.pending) ? parsed.pending : [],
            ),
            details:
                parsed.details && typeof parsed.details === "object"
                    ? parsed.details
                    : {},
            dirtyItems: Array.isArray(parsed.dirtyItems)
                ? parsed.dirtyItems
                : [],
            detailsDirty: parsed.detailsDirty === true,
            pendingManual: Array.isArray(parsed.pendingManual)
                ? parsed.pendingManual
                : [],
            addText: typeof parsed.addText === "string" ? parsed.addText : "",
            reopenAfterAuth: parsed.reopenAfterAuth === true,
            savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : now,
        };
    } catch {
        return null;
    }
}

function writeMealDraftReviewEdits(record) {
    try {
        if (!record?.draftId) {
            localStorage.removeItem(MEAL_DRAFT_REVIEW_EDITS_KEY);
            return false;
        }
        localStorage.setItem(
            MEAL_DRAFT_REVIEW_EDITS_KEY,
            JSON.stringify({
                version: 1,
                draftId: record.draftId,
                items:
                    record.items instanceof Map
                        ? [...record.items.entries()]
                        : Array.isArray(record.items)
                          ? record.items
                          : [],
                pending:
                    record.pending instanceof Map
                        ? [...record.pending.entries()]
                        : Array.isArray(record.pending)
                          ? record.pending
                          : [],
                details: record.details || {},
                dirtyItems: Array.isArray(record.dirtyItems)
                    ? record.dirtyItems
                    : [],
                detailsDirty: Boolean(record.detailsDirty),
                pendingManual: Array.isArray(record.pendingManual)
                    ? record.pendingManual
                    : [],
                addText:
                    typeof record.addText === "string" ? record.addText : "",
                reopenAfterAuth: Boolean(record.reopenAfterAuth),
                savedAt:
                    typeof record.savedAt === "number"
                        ? record.savedAt
                        : Date.now(),
            }),
        );
        return true;
    } catch {
        return false;
    }
}

function clearMealDraftReviewEdits(draftId = null) {
    try {
        if (draftId) {
            const existing = readMealDraftReviewEdits();
            if (existing && existing.draftId !== draftId) return;
        }
        localStorage.removeItem(MEAL_DRAFT_REVIEW_EDITS_KEY);
    } catch {
        // Storage unavailable.
    }
}

function persistMealDraftReviewEdits({ reopenAfterAuth = false } = {}) {
    const draft = mealDraftReview.draft;
    const root = document.getElementById("meal-draft-review");
    if (!draft?.id || !root) return false;
    const snapshot = captureDraftUnsavedEdits();
    const addText =
        document.getElementById("meal-draft-add-text-input")?.value || "";
    const hasEdits =
        draftHasUnsavedChanges() ||
        mealDraftReview.pendingManual.length > 0 ||
        addText.trim().length > 0;
    if (!hasEdits && !reopenAfterAuth) return false;
    const existing = readMealDraftReviewEdits(draft.id);
    return writeMealDraftReviewEdits({
        draftId: draft.id,
        items: snapshot?.items ?? new Map(),
        pending: snapshot?.pending ?? new Map(),
        details: snapshot?.details ?? {},
        dirtyItems: [...mealDraftReview.dirtyItems],
        detailsDirty: mealDraftReview.detailsDirty,
        pendingManual: mealDraftReview.pendingManual,
        addText,
        reopenAfterAuth: reopenAfterAuth || Boolean(existing?.reopenAfterAuth),
        savedAt: Date.now(),
    });
}

function showDialogAuthExpiredNotice(
    container,
    message = SESSION_EXPIRED_PRESERVED_MESSAGE,
) {
    if (!container) return;
    let notice = container.querySelector('[data-testid="auth-expired-notice"]');
    if (!notice) {
        notice = document.createElement("div");
        notice.className = "meal-draft-question";
        notice.dataset.testid = "auth-expired-notice";
        notice.setAttribute("role", "alert");
        container.prepend(notice);
    }
    notice.innerHTML = `<p class="meal-draft-action-note">${escapeHtml(message)}</p><div class="auth-actions"><button class="button button-primary button-small" type="button" data-action="reauth-continue">Sign in to continue</button></div>`;
}

function handleBeforeAuthenticationRequired() {
    const mealForm = document.getElementById("meal-form");
    if (mealForm && dialog.open) {
        const saved = persistMealComposerState({ reopenAfterAuth: true });
        if (saved) {
            showDialogAuthExpiredNotice(mealForm);
            return { defer: true };
        }
    }
    const draftReview = document.getElementById("meal-draft-review");
    if (draftReview && dialog.open && mealDraftReview.draft) {
        persistMealDraftReviewEdits({ reopenAfterAuth: true });
        showDialogAuthExpiredNotice(draftReview);
        return { defer: true };
    }
    return false;
}

async function maybeRestoreAfterAuth() {
    if (state.postAuthRestoreChecked || dialog.open) return;
    state.postAuthRestoreChecked = true;
    const composerDraft = readMealComposerDraft();
    if (composerDraft?.reopenAfterAuth) {
        writeMealComposerDraft({ ...composerDraft, reopenAfterAuth: false });
        openMealComposer();
        return;
    }
    const draftEdits = readMealDraftReviewEdits();
    if (draftEdits?.reopenAfterAuth && draftEdits.draftId) {
        writeMealDraftReviewEdits({ ...draftEdits, reopenAfterAuth: false });
        try {
            await openMealDraft(draftEdits.draftId);
        } catch {
            clearMealDraftReviewEdits();
        }
    }
}

function syncMealComposerFromDom() {
    const root = document.getElementById("meal-selected-items");
    if (!root) return;
    root.querySelectorAll("[data-composer-index]").forEach((row) => {
        const index = Number(row.dataset.composerIndex);
        const item = mealComposer.items[index];
        if (!item) return;
        const field = (name) =>
            row.querySelector(`[data-composer-field="${name}"]`);
        const quantity = Number(field("quantity")?.value || 1);
        item.quantity =
            Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
        if (item.kind === "food") {
            const portionValue = field("portion_id")?.value;
            if (portionValue === "__custom__") {
                item.customPortion = true;
                item.portionLabel =
                    field("portion_label")?.value || item.portionLabel || "";
                item.customGramWeight = field("gram_weight")?.value || "";
            } else {
                item.customPortion = false;
                if (portionValue) item.portionId = portionValue;
            }
        } else {
            item.name = field("name")?.value || item.name || "";
            item.portionLabel = field("portion_label")?.value || "";
            item.nutrients = Object.fromEntries(
                [
                    "calories",
                    "protein_g",
                    "carbs_g",
                    "fat_g",
                    "fiber_g",
                    "sugar_g",
                    "alcohol_g",
                    "sodium_mg",
                ].map((key) => [
                    key,
                    field(key)?.value === "" || field(key)?.value == null
                        ? undefined
                        : Number(field(key).value),
                ]),
            );
        }
    });
}

function renderMealComposerItems() {
    const root = document.getElementById("meal-selected-items");
    if (!root) return;
    if (mealComposer.items.length === 0) {
        root.innerHTML = `<div class="empty-state"><div><strong>No foods selected yet.</strong><p>Search for a food, choose a recent item, or add a manual food.</p></div></div>`;
        updateMealComposerStrip();
        persistMealComposerState();
        syncMealComposerClearButton();
        return;
    }
    // Newest first (approved 2026-11-21): the most recently added
    // food sits at the top of the list, right under the controls.
    // The items array itself stays in add order — data-composer-index
    // and data-index keep addressing the array, so DOM sync, the C4
    // focus landing, the payload order, and draft persistence are
    // all untouched; only the rendered order flips.
    root.innerHTML = mealComposer.items
        .map((item, index) => ({ item, index }))
        .reverse()
        .map(({ item, index }) => {
            if (item.kind === "food") {
                const portions = item.food.portions || [];
                return `<article class="meal-composer-item" data-composer-index="${index}"><div class="meal-composer-item-head"><div><strong>${escapeHtml(foodTitle(item.food))}</strong><small>${sourceBadge(item.savedFoodId ? "saved_food" : item.food.provider)} ${confidenceBadge(item.food.confidence)}</small></div><button class="button button-quiet button-small" type="button" data-action="remove-meal-item" data-index="${index}">Remove</button></div><div class="meal-composer-grid"><label class="field"><span>Portion</span><select data-composer-field="portion_id">${portions.map((portion) => `<option value="${escapeHtml(portion.id)}" ${!item.customPortion && portion.id === item.portionId ? "selected" : ""}>${escapeHtml(portionOptionLabelJs(portion))}</option>`).join("")}<option value="__custom__" ${item.customPortion ? "selected" : ""}>Custom portion…</option></select></label><label class="field"><span>Quantity</span><input data-composer-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity || 1)}" /></label>${item.customPortion ? `<label class="field"><span>Custom portion</span><input data-composer-field="portion_label" value="${escapeHtml(item.portionLabel || "")}" placeholder="e.g. 1 large glass" /></label><label class="field"><span>Gram weight</span><input data-composer-field="gram_weight" type="number" min="0.01" step="0.1" value="${escapeHtml(item.customGramWeight || "")}" /></label>` : ""}</div><small class="meal-composer-macros">${foodMacroLine(item.food, item.portionId, item)}</small></article>`;
            }
            const nutrients = item.nutrients || {};
            return `<article class="meal-composer-item" data-composer-index="${index}"><div class="meal-composer-item-head"><div><strong>${item.kind === "recent" ? escapeHtml(item.name) : "Manual food"}</strong><small>${sourceBadge(item.sourceType || "user_supplied")} ${item.kind === "recent" ? (item.fromUsuals ? "From your usuals" : "From recent meal history") : "Enter the nutrition used"}</small></div><button class="button button-quiet button-small" type="button" data-action="remove-meal-item" data-index="${index}">Remove</button></div><div class="meal-composer-grid"><label class="field"><span>Name</span><input data-composer-field="name" value="${escapeHtml(item.name || "")}" required /></label><label class="field"><span>Portion</span><input data-composer-field="portion_label" value="${escapeHtml(item.portionLabel || "")}" placeholder="1 bowl, 1 slice…" /></label><label class="field"><span>Quantity</span><input data-composer-field="quantity" type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity || 1)}" /></label></div><div class="meal-composer-nutrients">${["calories", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g", "sodium_mg"].map((key) => `<label class="field"><span>${escapeHtml(key.replaceAll("_g", " (g)").replace("sodium_mg", "sodium (mg)"))}</span><input data-composer-field="${key}" type="number" min="0" step="0.1" value="${escapeHtml(nutrients[key] ?? "")}" /></label>`).join("")}</div></article>`;
        })
        .join("");
    updateMealComposerStrip();
    persistMealComposerState();
    syncMealComposerClearButton();
}

// Composer wave C6 (approved 2026-11-11): the strip pinned at the
// top of the composer carries the meal's running totals, with the
// meal's contribution delta against the day in gold. The math
// mirrors the submit path exactly — a food item contributes its
// selected portion's nutrients × quantity (for a custom portion,
// the gram weight scales the selected portion's nutrients by
// customGramWeight / portion.gram_weight, identically to the
// server), a recent/manual item its stored nutrients × quantity.
function mealComposerItemMacros(item) {
    const quantity = item.quantity || 1;
    if (item.kind === "food") {
        const resolved = item.customPortion
            ? composerCustomPortionNutrients(
                  item.food,
                  item.portionId,
                  item.customGramWeight,
              )
            : {
                  nutrients:
                      foodPortion(item.food, item.portionId)?.nutrients || {},
                  factor: 1,
                  baseNutrients:
                      foodPortion(item.food, item.portionId)?.nutrients || {},
              };
        const base = resolved.baseNutrients || resolved.nutrients || {};
        const totalFactor = (resolved.factor ?? 1) * quantity;
        return {
            calories:
                Math.round((base.calories || 0) * totalFactor * 100) / 100,
            protein_g:
                Math.round((base.protein_g || 0) * totalFactor * 100) / 100,
            carbs_g: Math.round((base.carbs_g || 0) * totalFactor * 100) / 100,
            fat_g: Math.round((base.fat_g || 0) * totalFactor * 100) / 100,
        };
    }
    const nutrients = item.nutrients || {};
    return {
        calories: (nutrients.calories || 0) * quantity,
        protein_g: (nutrients.protein_g || 0) * quantity,
        carbs_g: (nutrients.carbs_g || 0) * quantity,
        fat_g: (nutrients.fat_g || 0) * quantity,
    };
}

function mealComposerTotals() {
    const totals = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    for (const item of mealComposer.items) {
        const macros = mealComposerItemMacros(item);
        for (const key of Object.keys(totals)) totals[key] += macros[key];
    }
    return totals;
}

// The day the strip delta is measured against: the single-day Today
// stash, only while the composer is composing for that same view
// (range mode and other routes leave the delta as the meal's own
// contribution, which is always true).
function mealComposerDayTotals() {
    if (state.route !== "today" || state.todayRange) return null;
    return state.todayDayData?.totals || null;
}

function updateMealComposerStrip() {
    const countEl = document.getElementById("meal-composer-count");
    if (countEl) countEl.textContent = String(mealComposer.items.length);
    const totalsEl = document.getElementById("meal-composer-totals");
    if (!totalsEl) return;
    const totals = mealComposerTotals();
    totalsEl.textContent = `${number(totals.calories)} kcal · P ${number(totals.protein_g, 1)} g · C ${number(totals.carbs_g, 1)} g · F ${number(totals.fat_g, 1)} g`;
    const deltaEl = document.getElementById("meal-composer-delta");
    if (!deltaEl) return;
    const day = mealComposerDayTotals();
    deltaEl.textContent =
        day && day.calories != null
            ? `Day ${number(day.calories)} → ${number(day.calories + totals.calories)} kcal`
            : `+${number(totals.calories)} kcal`;
    // An open breakdown panel re-renders with the strip so its
    // per-item numbers never go stale mid-edit.
    const panel = document.getElementById("meal-composer-breakdown");
    if (panel && !panel.hidden) panel.innerHTML = composerBreakdownHtml();
}

// Tapping the strip expands the breakdown inline under it — the
// F2 decomposition pattern (a totals card with a decomposition is
// a toggle), never a dialog swap: the composer underneath must
// survive the peek. Contents re-render on every strip update while
// the panel is open, so the numbers never go stale mid-edit.
function composerBreakdownHtml() {
    const totals = mealComposerTotals();
    const format = (macros) =>
        `${number(macros.calories)} kcal · P ${number(macros.protein_g, 1)} g · C ${number(macros.carbs_g, 1)} g · F ${number(macros.fat_g, 1)} g`;
    const rows = mealComposer.items
        .map((item) => {
            const name =
                item.kind === "food"
                    ? foodTitle(item.food)
                    : item.name || "Manual food";
            const portion =
                item.kind === "food"
                    ? item.customPortion
                        ? item.portionLabel || "Custom portion"
                        : foodPortion(item.food, item.portionId)?.label || ""
                    : item.portionLabel || "";
            const detail =
                `${number(item.quantity || 1, 2)} × ${portion}`.trim();
            return `<div class="macro-sheet-item"><span class="macro-sheet-item-name">${escapeHtml(name)}<span class="macro-sheet-item-portion">${escapeHtml(detail)}</span></span><span class="macro-sheet-item-value">${format(mealComposerItemMacros(item))}</span></div>`;
        })
        .join("");
    const day = mealComposerDayTotals();
    const dayLine =
        day && day.calories != null
            ? `<p class="macro-sheet-total">Day so far <b>${number(day.calories)} kcal</b> → <b>${number(day.calories + totals.calories)} kcal</b> with this meal</p>`
            : "";
    return `${dayLine}${rows || `<p class="tiny">No foods selected yet.</p>`}<div class="macro-sheet-foot"><span>Meal total</span><b>${format(totals)}</b></div>`;
}

function toggleComposerBreakdown() {
    syncMealComposerFromDom();
    const panel = document.getElementById("meal-composer-breakdown");
    const strip = document.querySelector(".meal-composer-strip");
    if (!panel) return;
    const opening = panel.hidden;
    panel.hidden = !opening;
    if (opening) panel.innerHTML = composerBreakdownHtml();
    strip?.setAttribute("aria-expanded", String(opening));
}

// Composer wave C4 (approved 2026-11-11): picking a search result
// lands the user IN that food's quantity/unit editor — the new item
// card scrolls into view and its quantity field takes focus.
function focusMealComposerItem(index) {
    const row = document.querySelector(
        `#meal-selected-items [data-composer-index="${index}"]`,
    );
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    const field =
        row.querySelector('[data-composer-field="quantity"]') ||
        row.querySelector('[data-composer-field="name"]');
    field?.focus({ preventScroll: true });
}

// Composer wave C3 (approved 2026-11-11): a result row lists every
// portion/unit the food can be logged in, not only the headline.
// The headline portion still carries the row's kcal figure (search-
// units brief item 2); the full set rides the sub-line in received
// (natural-first) order. Candidates carry the server's portions
// list; saved foods carry the full food object.
function portionsListLine(portions) {
    return (portions || [])
        .map((portion) => portion.label)
        .filter(Boolean)
        .join(" · ");
}

// Recents arrive with the logged quantity and PER-QUANTITY nutrients
// (the Usuals contract). Consumers that display or store line totals
// scale by recentQuantity; consumers on a per-quantity endpoint (the
// meal composer) prefill the quantity and keep nutrients as-is.
function recentQuantity(recent) {
    const value = Number(recent?.quantity);
    return Number.isFinite(value) && value > 0 ? value : 1;
}

function scaleRecentNutrients(nutrients, factor) {
    const scaled = {};
    for (const [key, value] of Object.entries(nutrients || {})) {
        if (typeof value === "number" && Number.isFinite(value)) {
            scaled[key] = Math.round(value * factor * 100) / 100;
        }
    }
    return scaled;
}

function recentPortionSummary(recent) {
    const qty = recentQuantity(recent);
    if (qty === 1) return recent.portionLabel || "Portion not recorded";
    return recent.portionLabel
        ? `${number(qty, 2)} × ${recent.portionLabel}`
        : `Quantity ${number(qty, 2)}`;
}

function renderMealSearchResults(data) {
    const root = document.getElementById("meal-food-results");
    if (!root) return;
    mealComposer.options.clear();
    const sections = [];
    if (data.candidates?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Verified foods</h4>${data.candidates
                .map((candidate, index) => {
                    const key = `candidate:${index}`;
                    mealComposer.options.set(key, {
                        kind: "candidate",
                        candidateId: candidate.candidate_id,
                    });
                    const portion = candidate.default_portion;
                    const portionsLine =
                        portionsListLine(candidate.portions) ||
                        portion?.label ||
                        "Details available after selection";
                    return `<button class="meal-search-result" type="button" data-action="select-meal-option" data-key="${key}"><span><strong>${escapeHtml([candidate.brand, candidate.name].filter(Boolean).join(" — ") || candidate.name)}</strong><small>${sourceBadge(candidate.provider)} ${escapeHtml(portionsLine)}</small></span><span>${portion?.calories == null ? "" : `${number(portion.calories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.savedFoods?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Saved foods</h4>${data.savedFoods
                .map((saved, index) => {
                    const key = `saved:${index}`;
                    mealComposer.options.set(key, {
                        kind: "food",
                        food: saved.food,
                        savedFoodId: saved.id,
                        defaultPortionId: saved.defaultPortionId,
                    });
                    const portionsLine =
                        portionsListLine(saved.food.portions) ||
                        saved.food.name ||
                        "Saved food";
                    return `<button class="meal-search-result" type="button" data-action="select-meal-option" data-key="${key}"><span><strong>${escapeHtml(saved.label)}</strong><small>${sourceBadge(saved.food.provider)} ${escapeHtml(portionsLine)}</small></span><span>${number(foodPortion(saved.food, saved.defaultPortionId)?.nutrients?.calories)} kcal</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.recentMealItems?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Recent foods</h4>${data.recentMealItems
                .map((recent, index) => {
                    const key = `recent:${index}`;
                    mealComposer.options.set(key, { kind: "recent", recent });
                    const qty = recentQuantity(recent);
                    const totalCalories =
                        recent.nutrients?.calories == null
                            ? null
                            : Math.round(
                                  recent.nutrients.calories * qty * 100,
                              ) / 100;
                    return `<button class="meal-search-result" type="button" data-action="select-meal-option" data-key="${key}"><span><strong>${escapeHtml(recent.name)}</strong><small>${sourceBadge("past_meal")} ${escapeHtml(recentPortionSummary(recent))}</small></span><span>${totalCalories == null ? "" : `${number(totalCalories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    root.innerHTML =
        sections.join("") ||
        `<p class="tiny">No matches yet. Try a food name or add a manual food.</p>`;
}

async function searchMealFoods(query) {
    const root = document.getElementById("meal-food-results");
    if (!root) return;
    const { seq, controller } = beginSurfaceSearch(mealComposer);
    root.innerHTML = `<p class="tiny">Searching verified foods and personal history…</p>`;
    try {
        const data = await api(
            `/api/app/food-search?query=${encodeURIComponent(query)}&limit=10`,
            { keepPrevious: true, signal: controller.signal },
        );
        if (
            !isCurrentSurfaceSearch(
                mealComposer,
                seq,
                "meal-food-search",
                query,
            )
        ) {
            return;
        }
        renderMealSearchResults(data);
    } catch (error) {
        if (error?.name === "AbortError" || seq !== mealComposer.searchSeq)
            return;
        root.innerHTML = `<p class="tiny">${escapeHtml(error.message || "Food search failed")}</p>`;
    }
}

function normalizedComposerText(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
}

function composerNutrientsEqual(a, b) {
    const keys = [
        "calories",
        "protein_g",
        "carbs_g",
        "fat_g",
        "fiber_g",
        "sugar_g",
        "alcohol_g",
        "sodium_mg",
    ];
    for (const key of keys) {
        const av = a?.[key];
        const bv = b?.[key];
        const aEmpty = av === undefined || av === null || av === "";
        const bEmpty = bv === undefined || bv === null || bv === "";
        if (aEmpty && bEmpty) continue;
        if (aEmpty !== bEmpty) return false;
        if (Number(av) !== Number(bv)) return false;
    }
    return true;
}

function findComposerDuplicate(nextItem, items = mealComposer.items) {
    if (!nextItem) return -1;
    if (nextItem.kind === "food") {
        if (nextItem.customPortion) return -1;
        if (!nextItem.candidateId && !nextItem.savedFoodId) return -1;
        const nextPortionId =
            nextItem.portionId ||
            foodPortion(nextItem.food, nextItem.portionId)?.id ||
            null;
        return items.findIndex((existing) => {
            if (existing.kind !== "food" || existing.customPortion) {
                return false;
            }
            const existingPortionId =
                existing.portionId ||
                foodPortion(existing.food, existing.portionId)?.id ||
                null;
            return (
                (existing.candidateId || null) ===
                    (nextItem.candidateId || null) &&
                (existing.savedFoodId || null) ===
                    (nextItem.savedFoodId || null) &&
                existingPortionId === nextPortionId
            );
        });
    }
    if (nextItem.kind === "recent") {
        const nextName = normalizedComposerText(nextItem.name);
        if (!nextName) return -1;
        const nextPortion = normalizedComposerText(nextItem.portionLabel);
        return items.findIndex((existing) => {
            if (existing.kind !== "recent") return false;
            if (normalizedComposerText(existing.name) !== nextName) {
                return false;
            }
            if (normalizedComposerText(existing.portionLabel) !== nextPortion) {
                return false;
            }
            if (
                (existing.provider || null) !== (nextItem.provider || null) ||
                (existing.providerFoodId || null) !==
                    (nextItem.providerFoodId || null)
            ) {
                return false;
            }
            if (
                existing.sourceSnapshot?.item_id &&
                nextItem.sourceSnapshot?.item_id &&
                existing.sourceSnapshot.item_id !==
                    nextItem.sourceSnapshot.item_id
            ) {
                return false;
            }
            if (
                existing.sourceSnapshot?.usual_key &&
                nextItem.sourceSnapshot?.usual_key &&
                existing.sourceSnapshot.usual_key !==
                    nextItem.sourceSnapshot.usual_key
            ) {
                return false;
            }
            return composerNutrientsEqual(
                existing.nutrients,
                nextItem.nutrients,
            );
        });
    }
    if (nextItem.kind === "manual") {
        const nextName = normalizedComposerText(nextItem.name);
        if (!nextName) return -1;
        const hasNutrition = Object.values(nextItem.nutrients || {}).some(
            (value) => value !== undefined && value !== null && value !== "",
        );
        if (!hasNutrition) return -1;
        const nextPortion = normalizedComposerText(nextItem.portionLabel);
        return items.findIndex(
            (existing) =>
                existing.kind === "manual" &&
                normalizedComposerText(existing.name) === nextName &&
                normalizedComposerText(existing.portionLabel) === nextPortion &&
                composerNutrientsEqual(existing.nutrients, nextItem.nutrients),
        );
    }
    return -1;
}

function mergeMealComposerItem(items, nextItem) {
    const existingIndex = findComposerDuplicate(nextItem, items);
    if (existingIndex >= 0) {
        const existing = items[existingIndex];
        const currentQty =
            Number.isFinite(Number(existing.quantity)) &&
            Number(existing.quantity) > 0
                ? Number(existing.quantity)
                : 1;
        const addedQty =
            Number.isFinite(Number(nextItem.quantity)) &&
            Number(nextItem.quantity) > 0
                ? Number(nextItem.quantity)
                : 1;
        existing.quantity = Math.round((currentQty + addedQty) * 100) / 100;
        return existingIndex;
    }
    items.push(nextItem);
    return items.length - 1;
}

function addMealComposerItem(nextItem) {
    return mergeMealComposerItem(mealComposer.items, nextItem);
}

async function selectMealOption(key) {
    syncMealComposerFromDom();
    const option = mealComposer.options.get(key);
    if (!option) return;
    let nextItem;
    if (option.kind === "candidate") {
        const data = await api(
            `/api/app/food-details?candidate_id=${encodeURIComponent(option.candidateId)}`,
            { keepPrevious: true },
        );
        if (!data.food) throw new Error("Food details are no longer available");
        syncMealComposerFromDom();
        nextItem = {
            kind: "food",
            food: data.food,
            candidateId: data.food.candidate_id,
            portionId: foodPortion(data.food)?.id,
            quantity: 1,
        };
    } else if (option.kind === "food") {
        nextItem = {
            kind: "food",
            food: option.food,
            candidateId: option.food.candidate_id,
            savedFoodId: option.savedFoodId,
            portionId: foodPortion(option.food, option.defaultPortionId)?.id,
            quantity: 1,
        };
    } else {
        nextItem = {
            kind: "recent",
            name: option.recent.name,
            quantity: recentQuantity(option.recent),
            portionLabel: option.recent.portionLabel || "",
            nutrients: { ...(option.recent.nutrients || {}) },
            sourceType: "past_meal",
            provider: option.recent.provider,
            providerFoodId: option.recent.providerFoodId,
            sourceSnapshot: {
                resolution_layer: "personal_history",
                meal_id: option.recent.mealId,
                item_id: option.recent.itemId,
            },
        };
    }
    const index = addMealComposerItem(nextItem);
    renderMealComposerItems();
    focusMealComposerItem(index);
}

// "Your usuals": the server ranks the user's own habitual foods for
// the composer's meal slot and the viewed date's day class (see
// /api/app/usuals). Cold start — or any fetch failure — renders
// nothing: the section stays hidden until history earns it.
function renderMealUsuals(data) {
    const root = document.getElementById("meal-usuals");
    if (!root) return;
    mealComposer.usuals.clear();
    mealComposer.yesterday = data?.sameAsYesterday ?? null;
    const usuals = data?.usuals ?? [];
    if (usuals.length === 0 && !mealComposer.yesterday) {
        root.innerHTML = "";
        root.hidden = true;
        return;
    }
    const yesterdayButton = mealComposer.yesterday
        ? `<button class="button button-secondary button-small" type="button" data-action="add-yesterday-meal">Same as yesterday</button>`
        : "";
    const rows = usuals
        .map((usual, index) => {
            const key = `usual:${index}`;
            mealComposer.usuals.set(key, usual);
            const portion = usual.portionLabel
                ? `${number(usual.quantity, 2)} × ${usual.portionLabel}`
                : `Quantity ${number(usual.quantity, 2)}`;
            const calories =
                usual.nutrients?.calories == null
                    ? null
                    : Math.round(usual.nutrients.calories * usual.quantity);
            return `<button class="meal-search-result" type="button" data-action="select-meal-usual" data-key="${key}"><span><strong>${escapeHtml(usual.name)}</strong><small>${sourceBadge("past_meal")} ${escapeHtml(portion)} · logged ${number(usual.logCount)} times</small></span><span>${calories == null ? "" : `${number(calories)} kcal`}</span></button>`;
        })
        .join("");
    root.innerHTML = `<div class="meal-search-section"><div class="meal-usuals-head"><h4>Your usuals</h4>${yesterdayButton}</div>${rows}</div>`;
    root.hidden = false;
}

async function loadMealUsuals() {
    const root = document.getElementById("meal-usuals");
    if (!root) return;
    const slot =
        document.querySelector('#meal-form select[name="meal_type"]')?.value ||
        "lunch";
    try {
        const data = await api(
            `/api/app/usuals?date=${encodeURIComponent(state.date)}&meal_type=${encodeURIComponent(slot)}`,
            { keepPrevious: true },
        );
        // A slower response for a previous slot must not overwrite
        // the usuals of the slot now selected.
        const currentSlot =
            document.querySelector('#meal-form select[name="meal_type"]')
                ?.value || "lunch";
        if (!document.getElementById("meal-usuals")) return;
        if (data.mealType && data.mealType !== currentSlot) return;
        renderMealUsuals(data);
    } catch {
        // Usuals are an assistive surface: on failure the row simply
        // does not appear, like a cold start.
        renderMealUsuals(null);
    }
}

function usualComposerItem(entry, resolutionLayer, extraSnapshot = {}) {
    return {
        kind: "recent",
        name: entry.name,
        quantity: entry.quantity || 1,
        portionLabel: entry.portionLabel || "",
        nutrients: { ...(entry.nutrients || {}) },
        sourceType: "past_meal",
        provider: entry.provider,
        providerFoodId: entry.providerFoodId,
        fromUsuals: true,
        sourceSnapshot: {
            resolution_layer: resolutionLayer,
            ...extraSnapshot,
        },
    };
}

function selectMealUsual(key) {
    syncMealComposerFromDom();
    const usual = mealComposer.usuals.get(key);
    if (!usual) return;
    const index = addMealComposerItem(
        usualComposerItem(usual, "usuals", { usual_key: usual.key }),
    );
    renderMealComposerItems();
    focusMealComposerItem(index);
}

function addYesterdayMeal() {
    syncMealComposerFromDom();
    const yesterday = mealComposer.yesterday;
    if (!yesterday?.items?.length) return;
    let firstTarget = -1;
    for (const entry of yesterday.items) {
        const index = addMealComposerItem(
            usualComposerItem(entry, "usuals_same_as_yesterday", {
                meal_id: yesterday.mealId,
            }),
        );
        if (firstTarget < 0) firstTarget = index;
    }
    renderMealComposerItems();
    if (firstTarget >= 0) focusMealComposerItem(firstTarget);
}

// Composer wave C2 (approved 2026-11-11): the typed barcode field
// and Look up button are gone — the search row's scanner icon runs
// the packaged app's Capacitor scanner (the Pantry page's path,
// bridged as window.MunchScan by the mobile runtime) and feeds the
// scanned code into the same barcode lookup. On the plain web there
// is no scanner bridge; the icon explains that instead of failing
// silently.
async function scanMealBarcode() {
    const scan = window.MunchScan?.scanBarcode;
    if (typeof scan !== "function") {
        toast("Barcode scanning is available in the Munch app.", "error");
        return;
    }
    try {
        const result = await scan();
        const barcode = String(result?.ScanResult || "").trim();
        if (!barcode) return;
        await lookupMealBarcodeValue(barcode);
    } catch (error) {
        const message = String(
            error?.message || error || "Barcode scan failed.",
        );
        if (/cancel/i.test(message)) return;
        toast(message, "error");
    }
}

async function lookupMealBarcodeValue(barcode) {
    const root = document.getElementById("meal-food-results");
    if (!root || !barcode) return;
    const { seq, controller } = beginSurfaceSearch(mealComposer);
    root.innerHTML = `<p class="tiny">Looking up the package barcode…</p>`;
    const data = await api(
        `/api/app/food-barcode?barcode=${encodeURIComponent(barcode)}`,
        { keepPrevious: true, signal: controller.signal },
    );
    if (seq !== mealComposer.searchSeq) return;
    renderMealSearchResults({
        ...data,
        savedFoods: [],
        recentMealItems: [],
    });
}

function openMealComposer() {
    const restored = readMealComposerDraft();
    mealComposer.items = restored?.items ?? [];
    mealComposer.mealTypeTouched = Boolean(restored?.mealTypeTouched);
    // The composer session's idempotency key restores with the draft
    // so a submit retried after an app kill or a 401 reload still
    // deduplicates against the first attempt.
    mealComposer.idempotencyKey =
        restored?.idempotencyKey || createIdempotencyKey();
    mealComposer.options.clear();
    mealComposer.usuals.clear();
    mealComposer.yesterday = null;
    const initialMealType =
        restored?.mealType ||
        defaultMealType(new Date(), state.bootstrap?.profile?.timezone);
    const initialNotes = restored?.notes || "";
    // Cross-work §4: single foods — the logged amount is the used
    // amount, so "From my pantry" is a checkbox only, no extra
    // field. Present only while the Pantry module is on.
    const pantryField = featureFlags().pantry
        ? `<label class="checkbox-row"><input type="checkbox" name="from_pantry"${restored?.fromPantry ? " checked" : ""} /> From my pantry</label>`
        : "";
    // Composer wave C1–C6 (approved 2026-11-11, built 2026-11-13):
    // the macro strip pins the top, Find foods leads, added foods
    // sit below it, one slim search row with a scanner icon replaces
    // the typed barcode field + Look up button, and there is no Meal
    // name field (meal type is the category; naming happens through
    // Save as recipe). Tightening pass (2026-11-21): the meal-type
    // select and the pantry checkbox move up directly under the
    // totals strip, and Log food rides in a sticky bottom bar.
    openDialog(
        "Add meal",
        `<button class="meal-composer-strip" type="button" data-action="open-composer-breakdown" aria-label="Meal totals — view breakdown" aria-expanded="false" aria-controls="meal-composer-breakdown"><span class="meal-composer-strip-totals" id="meal-composer-totals">0 kcal · P 0 g · C 0 g · F 0 g</span><span class="meal-composer-strip-delta" id="meal-composer-delta"></span></button><div id="meal-composer-breakdown" class="meal-composer-breakdown" hidden></div><div class="sheet-tabs" role="tablist"><button class="sheet-tab is-active" type="button" role="tab" aria-selected="true" data-action="composer-tab" data-tab="find">Find foods</button><button class="sheet-tab" type="button" role="tab" aria-selected="false" data-action="composer-tab" data-tab="selected">Selected <span class="sheet-tab-count" id="meal-composer-count">${mealComposer.items.length}</span></button></div><form id="meal-form" class="auth-form spacer-top"><input type="hidden" name="logged_at" value="${escapeHtml(`${state.date}T12:00:00.000Z`)}" /><label class="field"><span>Meal type</span><select name="meal_type">${mealTypeOptionsHtml(
            initialMealType,
        )}</select></label>${pantryField}<section class="meal-composer-search" data-composer-pane="find"><div class="panel-title"><h3>Find foods</h3><span>Verified, saved, and recent</span></div><div id="meal-usuals" class="meal-usuals" hidden></div><div class="meal-composer-search-row meal-composer-search-row-slim"><input class="input" id="meal-food-search" type="search" placeholder="Search oats, yogurt, chicken…" autocomplete="off" /><button class="button button-secondary meal-scan-button" type="button" data-action="scan-food-barcode" aria-label="Scan barcode" title="Scan barcode"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7.5 8v8M11 8v8M14 8v8M17 8v8"/></svg></button></div><div id="meal-food-results" class="meal-food-results"></div></section><section data-composer-pane="selected" hidden><div class="panel-title"><h3>Selected foods</h3><div class="auth-actions"><button class="button button-quiet button-small" type="button" data-action="clear-meal-composer" id="meal-composer-clear"${restored ? "" : " hidden"}>Clear draft</button><button class="button button-secondary button-small" type="button" data-action="add-manual-food">Add manual food</button></div></div><div id="meal-selected-items" class="meal-selected-items"></div><label class="field spacer-top"><span>Notes</span><textarea name="notes" rows="2" maxlength="4000" placeholder="Optional">${escapeHtml(initialNotes)}</textarea></label></section><div class="composer-sticky-bar"><button class="button button-primary" type="submit">Log food</button></div></form>`,
        "",
        `<button class="header-util" type="button" data-action="start-meal-draft">Start draft</button>`,
    );
    renderMealComposerItems();
    // globalThis form (not window.clearTimeout): this function is
    // lifted into a window-less VM sandbox by
    // public/composer-survival.test.ts; in the browser the two are
    // the same call.
    globalThis.clearTimeout?.(mealComposer.searchTimer);
    searchMealFoods("");
    void loadMealUsuals();
}

function openMealDraftComposer() {
    openDialog(
        "Start meal draft",
        `<form id="meal-draft-create-form" class="auth-form"><p class="tiny">Create a reviewable draft when the meal needs clarification or a nutrition check before it is logged.</p><input type="hidden" name="source_mode" value="text" /><input type="hidden" name="logged_at" value="${escapeHtml(`${state.date}T12:00:00.000Z`)}" /><label class="field"><span>What are you logging?</span><input name="description" maxlength="2000" placeholder="Chicken burrito, restaurant dinner…" required /></label><label class="field"><span>Meal type</span><select name="meal_type">${mealTypeOptionsHtml(
            defaultMealType(new Date(), state.bootstrap?.profile?.timezone),
        )}</select></label><label class="field"><span>Notes or context</span><textarea name="notes" rows="3" maxlength="4000" placeholder="Optional details, uncertainty, or corrections"></textarea></label><button class="button button-primary" type="submit">Start reviewable draft</button></form>`,
    );
}

// =====================================================================
// Unified Meal Sheet (2026-11-29 UX & Anti-Scroll Architecture)
// Replaces both the read-only openMealDetails and the legacy
// app-patches.js showMealEditor mega-form. Zero open inputs by default:
// tapping an item expands only that item's editor; meal metadata sits
// behind an inline Edit info toggle; Add/Replace food opens on demand.
// =====================================================================
const MEAL_SHEET_PRIMARY_NUTRIENTS = [
    ["calories", "Calories"],
    ["protein_g", "Protein (g)"],
    ["carbs_g", "Carbs (g)"],
    ["fat_g", "Fat (g)"],
];

const MEAL_SHEET_EXTRA_NUTRIENTS = [
    ["fiber_g", "Fiber (g)"],
    ["sugar_g", "Sugar (g)"],
    ["sodium_mg", "Sodium (mg)"],
    ["alcohol_g", "Alcohol (g)"],
];

const MEAL_SHEET_ALL_NUTRIENTS = [
    ...MEAL_SHEET_PRIMARY_NUTRIENTS,
    ...MEAL_SHEET_EXTRA_NUTRIENTS,
];

const mealSheet = {
    mealId: null,
    meal: null,
    expandedItemId: null,
    editingMeta: false,
    pickerMode: null, // null | "add" | "replace"
    pickerTab: "search", // "search" | "manual"
    replaceItemId: null,
    replaceItemName: "",
    options: new Map(),
    searchTimer: null,
    searchSeq: 0,
    searchController: null,
};

function mealSheetDateTimeValue(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (part) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function mealSheetSourceLabel(item) {
    if (item.sourceType === "usda") return "USDA FoodData Central";
    if (item.sourceType === "open_food_facts") return "Open Food Facts";
    if (item.sourceType === "published_restaurant")
        return "Published restaurant";
    if (item.sourceType === "saved_food") return "Saved food";
    if (item.sourceType === "past_meal") return "Recent meal";
    if (item.sourceType === "model_estimate") return "Photo estimate";
    if (
        item.sourceType === "user_supplied" &&
        item.sourceSnapshot?.resolution_layer === "external_web"
    ) {
        return item.provider
            ? `External web · ${item.provider.replaceAll("_", " ")}`
            : "External web";
    }
    if (item.sourceType === "user_supplied") return "Manual entry";
    return item.provider || item.sourceType || "Source recorded";
}

function mealSheetNutrientInput(name, label, value) {
    const serialized = value == null ? "" : String(value);
    return `<label class="field"><span>${escapeHtml(label)}</span><input name="${escapeHtml(name)}" data-sheet-nutrient="${escapeHtml(name)}" type="number" min="0" step="0.1" value="${escapeHtml(serialized)}" data-original="${escapeHtml(serialized)}" data-base="${escapeHtml(serialized)}" /></label>`;
}

function mealSheetItemDrawerMarkup(meal, item) {
    const n = item.nutrients || {};
    const confidence = confidenceLabel(item.confidence);
    const sourceLine = `${mealSheetSourceLabel(item)}${confidence ? ` · ${confidence}` : ""}`;
    const primaryInputs = MEAL_SHEET_PRIMARY_NUTRIENTS.map(([key, label]) =>
        mealSheetNutrientInput(key, label, n[key]),
    ).join("");
    const extraInputs = MEAL_SHEET_EXTRA_NUTRIENTS.map(([key, label]) =>
        mealSheetNutrientInput(key, label, n[key]),
    ).join("");
    const baseQty =
        item.quantity != null && Number(item.quantity) > 0
            ? String(item.quantity)
            : "";
    return `<form class="item-edit-drawer" data-meal-sheet-item-form data-meal-id="${escapeHtml(meal.id)}" data-item-id="${escapeHtml(item.id)}" data-base-quantity="${escapeHtml(baseQty)}"><div class="item-edit-grid-2"><label class="field" style="grid-column:1/-1"><span>Food name</span><input name="name" value="${escapeHtml(item.name)}" data-original="${escapeHtml(item.name)}" required /></label><label class="field"><span>Quantity</span><input name="quantity" data-meal-sheet-qty type="number" min="0.01" step="0.01" value="${escapeHtml(item.quantity ?? "")}" placeholder="1" /></label><label class="field"><span>Portion</span><input name="portion_label" value="${escapeHtml(item.portionLabel ?? "")}" placeholder="e.g. 1 cup" /></label></div><div class="item-edit-grid-4">${primaryInputs}</div><details class="item-edit-more"><summary>More nutrients &amp; source</summary><div class="item-edit-grid-2 spacer-top">${extraInputs}</div><p class="tiny spacer-top">${escapeHtml(sourceLine)}${item.sourceUrl ? ` · <a class="text-link" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">Source →</a>` : ""}</p>${item.assumptions?.length ? `<p class="tiny">${escapeHtml(item.assumptions.join("; "))}</p>` : ""}</details><div class="item-edit-actions"><button class="button button-primary button-small" type="submit">Save item</button><button class="button button-secondary button-small" type="button" data-action="meal-sheet-open-replace" data-item-id="${escapeHtml(item.id)}" data-item-name="${escapeHtml(item.name)}">Replace</button>${meal.items.length > 1 ? `<button class="button button-quiet button-small item-remove-trigger" type="button" data-action="meal-sheet-remove-item" data-meal-id="${escapeHtml(meal.id)}" data-item-id="${escapeHtml(item.id)}" data-item-name="${escapeHtml(item.name)}">Remove</button>` : ""}</div></form>`;
}

function mealSheetItemRowMarkup(meal, item) {
    const isOpen = mealSheet.expandedItemId === item.id;
    const n = item.nutrients || {};
    const portionText = [
        item.quantity != null ? `${number(item.quantity, 2)}×` : "",
        item.portionLabel || "Portion not recorded",
    ]
        .filter(Boolean)
        .join(" ");
    const macros = [
        n.protein_g != null ? `P ${number(n.protein_g, 1)}g` : "",
        n.carbs_g != null ? `C ${number(n.carbs_g, 1)}g` : "",
        n.fat_g != null ? `F ${number(n.fat_g, 1)}g` : "",
    ]
        .filter(Boolean)
        .join(" · ");
    return `<div class="item-accordion-entry${isOpen ? " is-open" : ""}" data-meal-sheet-item="${escapeHtml(item.id)}"><button class="item-row-toggle" type="button" data-action="meal-sheet-toggle-item" data-item-id="${escapeHtml(item.id)}" aria-expanded="${isOpen ? "true" : "false"}"><span class="item-row-main"><span class="item-row-title">${escapeHtml(item.name)}</span><span class="item-row-sub">${escapeHtml(portionText)} · ${escapeHtml(mealSheetSourceLabel(item))}</span></span><span class="item-row-right"><span><span class="item-row-kcal">${n.calories == null ? "—" : `${number(n.calories)} kcal`}</span>${macros ? `<span class="item-row-macros">${macros}</span>` : ""}</span><span class="item-row-chev" aria-hidden="true">›</span></span></button>${isOpen ? mealSheetItemDrawerMarkup(meal, item) : ""}</div>`;
}

function mealSheetMetaDrawerMarkup(meal) {
    const type = ["breakfast", "lunch", "dinner", "snack"].includes(
        meal.mealType,
    )
        ? meal.mealType
        : "snack";
    return `<form id="edit-meal-form" class="auth-form meal-sheet-meta-drawer" data-id="${escapeHtml(meal.id)}"><label class="field"><span>Description</span><input name="description" value="${escapeHtml(meal.description || "")}" required /></label><div class="item-edit-grid-2"><label class="field"><span>Meal type</span><select name="meal_type">${["breakfast", "lunch", "dinner", "snack"].map((value) => `<option value="${value}" ${value === type ? "selected" : ""}>${value[0].toUpperCase() + value.slice(1)}</option>`).join("")}</select></label><label class="field"><span>Logged at</span><input name="logged_at" type="datetime-local" value="${escapeHtml(mealSheetDateTimeValue(meal.loggedAt))}" required /></label></div><label class="field"><span>Notes</span><textarea name="notes" rows="2" maxlength="4000" placeholder="Optional">${escapeHtml(meal.notes || "")}</textarea></label><div class="item-edit-actions"><button class="button button-primary button-small" type="submit">Save info</button><button class="button button-quiet button-small" type="button" data-action="meal-sheet-toggle-meta">Cancel</button></div></form>`;
}

function mealSheetPickerMarkup(meal) {
    const replacing = mealSheet.pickerMode === "replace";
    const tab = replacing ? "search" : mealSheet.pickerTab;
    const primaryManual = MEAL_SHEET_PRIMARY_NUTRIENTS.map(
        ([key, label]) =>
            `<label class="field"><span>${escapeHtml(label)}</span><input name="${escapeHtml(key)}" type="number" min="0" step="0.1" /></label>`,
    ).join("");
    const extraManual = MEAL_SHEET_EXTRA_NUTRIENTS.map(
        ([key, label]) =>
            `<label class="field"><span>${escapeHtml(label)}</span><input name="${escapeHtml(key)}" type="number" min="0" step="0.1" /></label>`,
    ).join("");
    const searchPane = `<form class="meal-composer-search-row" data-meal-sheet-search-form><input class="input" name="query" id="meal-sheet-food-search" type="search" placeholder="Search oats, yogurt, chicken…" autocomplete="off" /><button class="button button-secondary button-small" type="submit">Search</button></form><div id="meal-sheet-food-results" class="meal-food-results"><p class="tiny">Loading personal and verified foods…</p></div>`;
    const manualPane = `<form class="auth-form" data-meal-sheet-manual-form data-meal-id="${escapeHtml(meal.id)}"><div class="item-edit-grid-2"><label class="field" style="grid-column:1/-1"><span>Food name</span><input name="name" required /></label><label class="field"><span>Quantity</span><input name="quantity" type="number" min="0.01" step="0.01" value="1" /></label><label class="field"><span>Portion</span><input name="portion_label" placeholder="e.g. 1 cup" /></label></div><div class="item-edit-grid-4">${primaryManual}</div><details class="item-edit-more"><summary>More nutrients &amp; notes</summary><div class="item-edit-grid-2 spacer-top">${extraManual}<label class="field"><span>Source</span><select name="source_type"><option value="user_supplied">Label / manual</option><option value="model_estimate">Estimate</option></select></label><label class="field"><span>Note</span><input name="assumption" placeholder="Optional" /></label></div></details><button class="button button-primary" type="submit">Add food</button></form>`;
    return `<div class="meal-sheet-picker-bar"><button class="button button-quiet button-small" type="button" data-action="meal-sheet-close-picker">← Back to meal</button><span class="meal-sheet-picker-target">${replacing ? `Replacing ${escapeHtml(mealSheet.replaceItemName)}` : "Add to meal"}</span></div>${tab === "manual" ? manualPane : searchPane}`;
}

function renderMealSheet() {
    const meal = mealSheet.meal;
    if (!meal) return;
    const title = mealDisplayName(meal);
    const typeLabel = meal.mealType
        ? meal.mealType[0].toUpperCase() + meal.mealType.slice(1)
        : "Snack";
    const subtitle = `${escapeHtml(formatTime(meal.loggedAt))} · ${escapeHtml(typeLabel)}${meal.notes ? ` · ${escapeHtml(meal.notes)}` : ""}`;

    if (mealSheet.pickerMode) {
        const replacing = mealSheet.pickerMode === "replace";
        const tabs = replacing
            ? ""
            : `<div class="sheet-tabs" role="tablist"><button class="sheet-tab${mealSheet.pickerTab === "search" ? " is-active" : ""}" type="button" role="tab" aria-selected="${mealSheet.pickerTab === "search"}" data-action="meal-sheet-picker-tab" data-tab="search">Search foods</button><button class="sheet-tab${mealSheet.pickerTab === "manual" ? " is-active" : ""}" type="button" role="tab" aria-selected="${mealSheet.pickerTab === "manual"}" data-action="meal-sheet-picker-tab" data-tab="manual">Manual entry</button></div>`;
        openSheet({
            title: replacing ? "Replace food" : "Add food",
            subtitle: escapeHtml(title),
            tabs,
            body: mealSheetPickerMarkup(meal),
            cardClass: "meal-sheet-card",
        });
        if (replacing || mealSheet.pickerTab === "search") {
            void searchMealSheetFoods("");
        }
        return;
    }

    const items = meal.items || [];
    const itemsHtml = items.length
        ? `<div class="item-accordion-list">${items.map((item) => mealSheetItemRowMarkup(meal, item)).join("")}</div>`
        : `<div class="empty-state"><div><h3>Legacy aggregate meal</h3><p>Item-level details were not recorded for this meal.</p></div></div>`;
    const strip = `<div class="meal-sheet-strip"><span class="meal-sheet-strip-kcal">${number(meal.calories)} kcal</span><span class="meal-sheet-strip-macros">P ${number(meal.proteinG, 1)}g · C ${number(meal.carbsG, 1)}g · F ${number(meal.fatG, 1)}g</span></div>`;
    const metaBar = `<div class="meal-sheet-meta-bar"><span>${items.length ? `${items.length} food${items.length === 1 ? "" : "s"} · tap any row to edit` : "Summary entry"}</span><div class="meal-sheet-meta-actions"><button class="button button-quiet button-small" type="button" data-action="duplicate-meal" data-id="${escapeHtml(meal.id)}">Duplicate</button><button class="button button-quiet button-small" type="button" data-action="delete-meal" data-id="${escapeHtml(meal.id)}">Delete</button></div></div>`;
    const metaDrawer = mealSheet.editingMeta
        ? mealSheetMetaDrawerMarkup(meal)
        : "";
    const headerActions = `<button class="header-util" type="button" data-action="meal-sheet-toggle-meta">${mealSheet.editingMeta ? "Hide info" : "Edit info"}</button>`;
    const footer = `${items.length ? `<button class="button button-secondary button-small" type="button" data-action="meal-sheet-open-add">+ Add food</button>` : ""}<button class="button button-primary button-small" type="button" data-action="close-dialog">Done</button>`;

    openSheet({
        title,
        subtitle,
        headerActions,
        body: `${strip}${metaDrawer}${metaBar}${itemsHtml}`,
        footer,
        cardClass: "meal-sheet-card",
    });
}

async function openMealSheet(
    id,
    { expandedItemId = null, editingMeta = false, preserveState = false } = {},
) {
    const data = await api(`/api/app/meals/${encodeURIComponent(id)}`, {
        keepPrevious: true,
    });
    const meal = data.meal;
    mealDescriptionsById.set(
        String(meal.id),
        meal.description || "Untitled meal",
    );
    mealTypesById.set(String(meal.id), meal.mealType || "snack");
    mealSheet.mealId = meal.id;
    mealSheet.meal = meal;
    if (!preserveState) {
        mealSheet.expandedItemId = expandedItemId;
        mealSheet.editingMeta = editingMeta;
        mealSheet.pickerMode = null;
        mealSheet.pickerTab = "search";
        mealSheet.replaceItemId = null;
        mealSheet.replaceItemName = "";
    } else if (
        mealSheet.expandedItemId &&
        !(meal.items || []).some((item) => item.id === mealSheet.expandedItemId)
    ) {
        mealSheet.expandedItemId = null;
    }
    mealSheet.options.clear();
    renderMealSheet();
}

function renderMealSheetFoodResults(data) {
    const root = document.getElementById("meal-sheet-food-results");
    if (!root) return;
    mealSheet.options.clear();
    const sections = [];
    if (data.candidates?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Verified foods</h4>${data.candidates
                .map((candidate, index) => {
                    const key = `candidate:${index}`;
                    mealSheet.options.set(key, {
                        kind: "candidate",
                        candidateId: candidate.candidate_id,
                        portionId: candidate.default_portion?.id,
                    });
                    return `<button class="meal-search-result" type="button" data-action="meal-sheet-pick-food" data-key="${escapeHtml(key)}"><span><strong>${escapeHtml([candidate.brand, candidate.name].filter(Boolean).join(" — ") || candidate.name)}</strong><small>${escapeHtml(candidate.provider || "Verified food")} · ${escapeHtml(candidate.default_portion?.label || "Default portion")}</small></span><span>${candidate.default_portion?.calories == null ? "" : `${number(candidate.default_portion.calories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.savedFoods?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Saved foods</h4>${data.savedFoods
                .map((saved, index) => {
                    const key = `saved:${index}`;
                    const portion =
                        saved.food?.portions?.find(
                            (item) => item.id === saved.defaultPortionId,
                        ) || saved.food?.portions?.[0];
                    mealSheet.options.set(key, {
                        kind: "saved",
                        savedFoodId: saved.id,
                        portionId: saved.defaultPortionId || portion?.id,
                    });
                    return `<button class="meal-search-result" type="button" data-action="meal-sheet-pick-food" data-key="${escapeHtml(key)}"><span><strong>${escapeHtml(saved.label)}</strong><small>Saved food · ${escapeHtml(saved.food?.name || "Food snapshot")}</small></span><span>${portion?.nutrients?.calories == null ? "" : `${number(portion.nutrients.calories)} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    if (data.recentMealItems?.length) {
        sections.push(
            `<div class="meal-search-section"><h4>Recent foods</h4>${data.recentMealItems
                .map((recent, index) => {
                    const key = `recent:${index}`;
                    mealSheet.options.set(key, {
                        kind: "recent",
                        recent,
                    });
                    return `<button class="meal-search-result" type="button" data-action="meal-sheet-pick-food" data-key="${escapeHtml(key)}"><span><strong>${escapeHtml(recent.name)}</strong><small>Recent meal · ${escapeHtml(recentPortionSummary(recent))}</small></span><span>${recent.nutrients?.calories == null ? "" : `${number(recent.nutrients.calories * recentQuantity(recent))} kcal`}</span></button>`;
                })
                .join("")}</div>`,
        );
    }
    root.innerHTML =
        sections.join("") ||
        `<p class="tiny">No foods found. Try another search or switch to Manual entry.</p>`;
}

async function searchMealSheetFoods(query) {
    const root = document.getElementById("meal-sheet-food-results");
    if (!root) return;
    mealSheet.searchController?.abort();
    const controller = new AbortController();
    mealSheet.searchController = controller;
    const seq = ++mealSheet.searchSeq;
    root.innerHTML = `<p class="tiny">Searching foods…</p>`;
    try {
        const data = await api(
            `/api/app/food-search?query=${encodeURIComponent(query)}&limit=8`,
            { keepPrevious: true, signal: controller.signal },
        );
        if (seq !== mealSheet.searchSeq) return;
        const input = document.getElementById("meal-sheet-food-search");
        if (input && input.value.trim() !== String(query ?? "").trim()) return;
        renderMealSheetFoodResults(data);
    } catch (error) {
        if (error?.name === "AbortError" || seq !== mealSheet.searchSeq) return;
        root.innerHTML = `<p class="tiny">${escapeHtml(error.message || "Food search failed")}</p>`;
    }
}

function mealSheetFoodOptionBody(option, replacing) {
    if (option.kind === "candidate") {
        return {
            candidate_id: option.candidateId,
            portion_id: option.portionId,
            quantity: 1,
            ...(replacing ? { replace_item: true } : {}),
        };
    }
    if (option.kind === "saved") {
        return {
            saved_food_id: option.savedFoodId,
            portion_id: option.portionId,
            quantity: 1,
            ...(replacing ? { replace_item: true } : {}),
        };
    }
    const recent = option.recent;
    const quantity = recentQuantity(recent);
    return {
        name: recent.name,
        quantity,
        portion_label: recent.portionLabel || undefined,
        nutrients: replacing
            ? recent.nutrients
            : scaleRecentNutrients(recent.nutrients, quantity),
        source_type: "past_meal",
        provider: recent.provider || undefined,
        provider_food_id: recent.providerFoodId || undefined,
        source_snapshot: {
            resolution_layer: "personal_history",
            meal_id: recent.mealId,
            item_id: recent.itemId,
        },
        ...(replacing ? { replace_item: true } : {}),
    };
}

async function applyMealSheetFoodOption(key) {
    const option = mealSheet.options.get(key);
    const mealId = mealSheet.mealId;
    if (!option || !mealId) return;
    const replacing =
        mealSheet.pickerMode === "replace" && Boolean(mealSheet.replaceItemId);
    const path = replacing
        ? `/api/app/meals/${encodeURIComponent(mealId)}/items/${encodeURIComponent(mealSheet.replaceItemId)}`
        : `/api/app/meals/${encodeURIComponent(mealId)}/items`;
    await api(path, {
        method: replacing ? "PATCH" : "POST",
        body: JSON.stringify(mealSheetFoodOptionBody(option, replacing)),
        keepPrevious: true,
    });
    toast(
        replacing
            ? "Food replaced and totals recalculated."
            : "Food added and totals recalculated.",
    );
    await openMealSheet(mealId);
    await renderRoute();
}

function rescaleMealSheetItemForm(form, rawQty) {
    const baseQty = Number(form?.dataset?.baseQuantity);
    const nextQty = Number(rawQty);
    if (
        !Number.isFinite(baseQty) ||
        baseQty <= 0 ||
        !Number.isFinite(nextQty) ||
        nextQty <= 0
    ) {
        return;
    }
    const factor = nextQty / baseQty;
    form.querySelectorAll("[data-sheet-nutrient]").forEach((input) => {
        if (input.dataset.userEdited === "true") return;
        const base = Number(input.dataset.base);
        if (!Number.isFinite(base) || input.dataset.base === "") return;
        const scaled =
            Math.round(base * factor * 10) / 10;
        input.value = String(scaled);
    });
}

async function editMeal(id) {
    await openMealSheet(id, { editingMeta: false });
}

async function openMealDetails(id) {
    await openMealSheet(id);
}

async function openMealDuplicate(id) {
    const data = await api(`/api/app/meals/${encodeURIComponent(id)}`, {
        keepPrevious: true,
    });
    const meal = data.meal;
    const timezone = state.bootstrap?.profile?.timezone || "UTC";
    const today = dateInTimezone(timezone);
    const tomorrow = shiftDate(today, 1);
    const type = meal.mealType || "snack";
    const typeOptions = ["breakfast", "lunch", "dinner", "snack"]
        .map(
            (option) =>
                `<option value="${option}" ${option === type ? "selected" : ""}>${option[0].toUpperCase() + option.slice(1)}</option>`,
        )
        .join("");
    const itemCount = (meal.items || []).length;
    openDialog(
        "Duplicate meal",
        `<form id="duplicate-meal-form" class="auth-form" data-id="${escapeHtml(id)}" data-idempotency-key="${escapeHtml(createIdempotencyKey())}"><p class="tiny">${escapeHtml(meal.description || "Meal")} · ${escapeHtml(type)}${itemCount ? ` · ${itemCount} food${itemCount === 1 ? "" : "s"}, copied exactly as logged` : ""}.</p><label class="field"><span>Duplicate to</span><input name="target_date" type="date" value="${escapeHtml(tomorrow)}" required /></label><div class="auth-actions duplicate-day-choices"><button class="button button-secondary button-small" type="button" data-action="duplicate-day-choice" data-date="${escapeHtml(today)}">Today</button><button class="button button-secondary button-small is-selected" type="button" data-action="duplicate-day-choice" data-date="${escapeHtml(tomorrow)}">Tomorrow</button></div><label class="field"><span>Meal type</span><select name="meal_type">${typeOptions}</select></label><button class="button button-primary" type="submit">Duplicate meal</button></form>`,
    );
}

function findWaterEntry(id) {
    return state.waterEntries.find((entry) => entry.id === id) || null;
}

function findWeightEntry(id) {
    return state.weightEntries.find((entry) => entry.id === id) || null;
}

function openWaterEditor(id) {
    const entry = findWaterEntry(id);
    if (!entry) throw new Error("Water entry is no longer visible");
    const amount = entry.amount_ml ?? entry.amountMl;
    const loggedAt = entry.logged_at ?? entry.loggedAt;
    openDialog(
        "Edit water",
        `<form id="edit-water-form" class="auth-form" data-id="${escapeHtml(id)}"><label class="field"><span>Amount (milliliters)</span><input name="amount_ml" type="number" min="1" max="20000" value="${escapeHtml(amount)}" required /></label><label class="field"><span>Notes</span><textarea name="notes" rows="2" maxlength="4000" placeholder="Optional">${escapeHtml(entry.notes || "")}</textarea></label><p class="tiny">Logged ${escapeHtml(formatTime(loggedAt))}${entry.loggedOn ? ` · ${escapeHtml(formatDate(entry.loggedOn, { year: true }))}` : ""}.</p><button class="button button-primary" type="submit">Save water</button></form>`,
    );
}

function openWeightEditor(id) {
    const entry = findWeightEntry(id);
    if (!entry) throw new Error("Weight entry is no longer visible");
    const fallbackUnit = displayWeightUnit(
        state.bootstrap?.profile?.preferred_weight_unit,
    );
    const unit = entry.unit || fallbackUnit;
    const value =
        entry.value ??
        (entry.weight_g == null ? null : weightFromGrams(entry.weight_g, unit));
    const loggedAt = entry.logged_at ?? entry.loggedAt;
    openDialog(
        "Edit weight",
        `<form id="edit-weight-form" class="auth-form" data-id="${escapeHtml(id)}"><label class="field"><span>Weight</span><input name="weight" type="number" min="1" step="0.1" value="${escapeHtml(value)}" required /></label><label class="field"><span>Unit</span><select name="unit" required><option value="lb" ${unit === "lb" ? "selected" : ""}>lb</option><option value="kg" ${unit === "kg" ? "selected" : ""}>kg</option></select></label><label class="field"><span>Notes</span><textarea name="notes" rows="2" maxlength="4000" placeholder="Optional">${escapeHtml(entry.notes || "")}</textarea></label><p class="tiny">Logged ${escapeHtml(formatTime(loggedAt))}${entry.loggedOn ? ` · ${escapeHtml(formatDate(entry.loggedOn, { year: true }))}` : ""}.</p><button class="button button-primary" type="submit">Save weight</button></form>`,
    );
}

/**
 * Visible working state for an async action (photo-draft audit,
 * 2026-11-12): a click the user cannot SEE working reads as a dead
 * button — disable the control, swap its label for the work in
 * progress, and restore both when the work settles. The restore is
 * written for the failure path: on success most callers re-render,
 * which replaces the button wholesale.
 */
function setButtonBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) {
        if (button.dataset.busyLabel === undefined) {
            button.dataset.busyLabel = button.textContent ?? "";
        }
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        if (busyLabel) button.textContent = busyLabel;
    } else {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        if (button.dataset.busyLabel !== undefined) {
            button.textContent = button.dataset.busyLabel;
            delete button.dataset.busyLabel;
        }
    }
}

/**
 * The add-text section's standing status line — the result state
 * that stays on screen after the work finishes (the toast alone is
 * transient). Creates the line when the render did not include one
 * (no message yet), so the WORKING state is visible from the first
 * click, not only after the answer comes back.
 */
/**
 * Ask to remove a draft item (inline confirmation, never a native
 * dialog). Shared by the editor's Remove button and the row's
 * swipe-left gesture on the simplified review.
 */
function requestRemoveDraftItem(index, anchor) {
    const draft = mealDraftReview.draft;
    if (!draft || !anchor) return;
    const record = draft.items[index];
    if (!record) return;
    showInlineConfirm(anchor, {
        note: `Remove ${record.name} from this draft?`,
        confirmLabel: "Yes, remove item",
        confirmAction: "confirm-remove-draft-item",
        confirmAttrs: { index: String(index) },
        dismissLabel: "Keep item",
        destructive: true,
    });
}

// Swipe-left on a review row removes the item (owner-approved
// simplified review, 2026-11-12): the gesture arms only on the row's
// toggle head — never inside the expanded editor's fields — and
// lands on the same inline confirmation as the Remove button.
let draftSwipeArm = null;
document.addEventListener(
    "touchstart",
    (event) => {
        const toggle = event.target.closest?.(".meal-draft-item-toggle");
        draftSwipeArm = toggle
            ? {
                  item: toggle.closest("[data-draft-item-index]"),
                  startX: event.touches[0].clientX,
                  startY: event.touches[0].clientY ?? 0,
              }
            : null;
    },
    { passive: true },
);
document.addEventListener(
    "touchend",
    (event) => {
        if (!draftSwipeArm?.item) return;
        const { item, startX, startY } = draftSwipeArm;
        draftSwipeArm = null;
        if (
            draftSwipeRemoves(
                startX,
                event.changedTouches[0].clientX,
                startY,
                event.changedTouches[0].clientY ?? 0,
            )
        ) {
            requestRemoveDraftItem(Number(item.dataset.draftItemIndex), item);
        }
    },
    { passive: true },
);

/**
 * Ask to remove a composer item (inline confirmation, never a native
 * dialog). The card head's swipe-left gesture lands here; the card's
 * Remove button keeps its direct-remove behavior.
 */
function requestRemoveMealItem(index, anchor) {
    const item = mealComposer.items[index];
    if (!item || !anchor) return;
    const name =
        item.kind === "food"
            ? foodTitle(item.food)
            : item.name || "Manual food";
    showInlineConfirm(anchor, {
        note: `Remove ${name} from this meal?`,
        confirmLabel: "Yes, remove item",
        confirmAction: "confirm-remove-meal-item",
        confirmAttrs: { index: String(index) },
        dismissLabel: "Keep item",
        destructive: true,
    });
}

// Swipe-left on a composer card removes the item (approved
// 2026-11-21): the same gesture as the draft review above — it arms
// only on the card's head, never across the Portion/Quantity fields
// below it, and lands on the same inline confirmation.
let composerSwipeArm = null;
document.addEventListener(
    "touchstart",
    (event) => {
        const head = event.target.closest?.(".meal-composer-item-head");
        composerSwipeArm = head
            ? {
                  card: head.closest("[data-composer-index]"),
                  startX: event.touches[0].clientX,
                  startY: event.touches[0].clientY ?? 0,
              }
            : null;
    },
    { passive: true },
);
document.addEventListener(
    "touchend",
    (event) => {
        if (!composerSwipeArm?.card) return;
        const { card, startX, startY } = composerSwipeArm;
        composerSwipeArm = null;
        if (
            draftSwipeRemoves(
                startX,
                event.changedTouches[0].clientX,
                startY,
                event.changedTouches[0].clientY ?? 0,
            )
        ) {
            requestRemoveMealItem(Number(card.dataset.composerIndex), card);
        }
    },
    { passive: true },
);

// Per-item swipe in meal details (owner-approved 2026-11-22): a
// horizontal drag on an item card reveals the Edit / Remove tray
// behind its right edge; releasing past the draft swipe's intent
// threshold snaps it open at 152px, anything shorter springs back.
// Vertical scrolling is untouched — the tray arms only on a clearly
// horizontal drag. Tapping the card, swiping it back, or opening
// another card closes the tray.
const MEAL_ITEM_TRAY_WIDTH = 152;
let mealItemSwipe = null;
let mealItemSwipeSettledAt = 0;

function closeMealItemSwipe(card) {
    if (!card?.dataset.swipeOpen) return;
    delete card.dataset.swipeOpen;
    card.classList.add("swipe-snapping");
    card.style.transform = "";
    setTimeout(() => card.classList.remove("swipe-snapping"), 200);
}

document.addEventListener(
    "touchstart",
    (event) => {
        if (event.target.closest?.(".swipe-tray")) {
            mealItemSwipe = null;
            return;
        }
        const card = event.target.closest?.(".meal-detail-item-card");
        if (card)
            document
                .querySelectorAll?.(".meal-detail-item-card[data-swipe-open]")
                ?.forEach((other) => {
                    if (other !== card) closeMealItemSwipe(other);
                });
        mealItemSwipe = card
            ? {
                  card,
                  startX: event.touches[0].clientX,
                  startY: event.touches[0].clientY ?? 0,
                  base: card.dataset.swipeOpen ? -MEAL_ITEM_TRAY_WIDTH : 0,
                  offset: null,
                  moved: false,
              }
            : null;
    },
    { passive: true },
);
document.addEventListener(
    "touchmove",
    (event) => {
        if (!mealItemSwipe) return;
        const dx = event.touches[0].clientX - mealItemSwipe.startX;
        const dy = (event.touches[0].clientY ?? 0) - mealItemSwipe.startY;
        if (
            !mealItemSwipe.moved &&
            Math.abs(dx) > 10 &&
            Math.abs(dx) > Math.abs(dy) * 1.5
        )
            mealItemSwipe.moved = true;
        if (!mealItemSwipe.moved) return;
        mealItemSwipe.card.classList.remove("swipe-snapping");
        mealItemSwipe.offset = Math.max(
            -MEAL_ITEM_TRAY_WIDTH,
            Math.min(0, mealItemSwipe.base + dx),
        );
        mealItemSwipe.card.style.transform = `translateX(${mealItemSwipe.offset}px)`;
    },
    { passive: true },
);
document.addEventListener(
    "touchend",
    () => {
        if (!mealItemSwipe) return;
        const { card, base, offset, moved } = mealItemSwipe;
        mealItemSwipe = null;
        // The synthetic click that follows a real drag must not read
        // as a tap-to-close on the tray it just opened.
        if (moved) mealItemSwipeSettledAt = Date.now();
        const finalOffset = offset ?? base;
        card.classList.add("swipe-snapping");
        if (finalOffset <= -64) {
            card.style.transform = `translateX(${-MEAL_ITEM_TRAY_WIDTH}px)`;
            card.dataset.swipeOpen = "true";
        } else {
            card.style.transform = "";
            delete card.dataset.swipeOpen;
        }
        setTimeout(() => card.classList.remove("swipe-snapping"), 200);
    },
    { passive: true },
);
// A tap anywhere that is not a tray action closes an open tray.
document.addEventListener("click", (event) => {
    if (Date.now() - mealItemSwipeSettledAt < 350) return;
    if (event.target.closest?.("button")) return;
    document
        .querySelectorAll?.(".meal-detail-item-card[data-swipe-open]")
        ?.forEach((card) => closeMealItemSwipe(card));
});

async function handleAction(button) {
    const action = button.dataset.action;
    if (!action) return;
    if (await handleAccountAction(button, accountContext())) return;
    if (action === "close-dialog") {
        closeAppDialog();
        return;
    }
    if (action === "link-prompt-dismiss") {
        await api("/api/app/sign-in-methods/link-prompt/dismiss", {
            method: "POST",
            body: "{}",
            keepPrevious: true,
        }).catch(() => {});
        // Packaged app: the on-device record is the pending prompt —
        // clearing it is what makes "Not now" final there (web: no-op,
        // the dismiss above cleared the cookie).
        await clearPendingNativeLinkPrompt();
        closeAppDialog();
        return;
    }
    if (action === "link-prompt-confirm") {
        const provider = button.dataset.provider || "";
        const label = button.dataset.providerLabel || provider;
        button.disabled = true;
        try {
            // Packaged app: link in place with a fresh native ID token
            // (the Amendment I link's native path) — a web consent
            // redirect cannot complete against its bearer session.
            // Web: nativeProviderIdToken() is null, unchanged flow.
            const idToken = await nativeProviderIdToken(provider);
            const result = await api(
                `/api/app/sign-in-methods/${encodeURIComponent(provider)}/link`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        callbackURL: "/app",
                        errorCallbackURL: "/app",
                        ...(idToken ? { idToken } : {}),
                    }),
                    keepPrevious: true,
                },
            );
            // The prompt is answered either way; clear it so it does not
            // re-offer after the provider round-trip returns here.
            await api("/api/app/sign-in-methods/link-prompt/dismiss", {
                method: "POST",
                body: "{}",
                keepPrevious: true,
            }).catch(() => {});
            await clearPendingNativeLinkPrompt();
            if (result?.url) {
                // Web link: hand off to the provider's consent screen.
                location.href = result.url;
                return;
            }
            closeAppDialog();
            toast(`${label} linked to this account.`);
            return;
        } catch (error) {
            toast(
                error instanceof Error
                    ? error.message
                    : `Linking ${label} failed.`,
                "error",
            );
            return;
        } finally {
            button.disabled = false;
        }
    }
    if (action === "shortfall-open") {
        openShortfallDialog();
        return;
    }
    if (action === "shortfall-add") {
        const item = state.shortfall?.items?.[Number(button.dataset.index)];
        if (item && !item.added && !item.on_list) {
            await addShortfallItems([item]);
            openShortfallDialog();
        }
        return;
    }
    if (action === "shortfall-add-all") {
        // Add all scopes to the rows that still need adding — rows
        // already on the list are handled and stay out.
        const pending = (state.shortfall?.items || []).filter(
            (item) => !item.added && !item.on_list,
        );
        if (pending.length) {
            await addShortfallItems(pending);
            openShortfallDialog();
        }
        return;
    }
    if (action === "toggle-metric-detail") {
        // UX fix wave F2: expand/collapse the totals card's inline
        // decomposition. Pure disclosure — no fetch, no navigation.
        const card = button.closest(".summary-card");
        const panel = card?.querySelector(".metric-detail");
        if (!panel) return;
        const expanded = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", String(!expanded));
        panel.hidden = expanded;
        card.classList.toggle("is-expanded", !expanded);
        return;
    }
    if (action === "chat-new") return startNewChat();
    if (action === "chat-retry") {
        chatState.loaded = false;
        chatState.premium = null;
        return renderChat();
    }
    if (action === "chat-starter") {
        const input = document.getElementById("chat-input");
        if (input) {
            input.value = button.dataset.prompt || "";
            input.focus();
        }
        return;
    }
    if (action === "guided-planner") return openGuidedPlanner();
    if (action === "guidance-preferences") {
        if (dialog.open) closeAppDialog();
        return navigate("/app/goals?tab=preferences");
    }
    if (action === "guidance-preferences-confirm") {
        const form = document.querySelector("#guidance-preferences-form");
        if (!form) return;
        button.disabled = true;
        await saveGuidancePreferences(form);
        return;
    }
    if (action === "confirm-goal-change") {
        // S6 slice 9: this button lives on Settings → Nutrition
        // targets, so its native confirm() follows the same inline
        // pattern as the rest of the Settings surface (slice 1's
        // pattern via showInlineConfirm). The preview panel above is
        // the review; this inline row is the final say — nothing is
        // committed until "Yes, save targets".
        if (!state.goalPreview) return;
        showInlineConfirm(button, {
            note: "Save these exact target changes?",
            confirmLabel: "Yes, save targets",
            confirmAction: "confirm-goal-change-submit",
            dismissLabel: "Keep reviewing",
        });
        return;
    }
    if (action === "confirm-goal-change-submit") {
        const preview = state.goalPreview;
        if (!preview) return;
        button.disabled = true;
        await api("/api/app/guidance/goals/commit", {
            method: "POST",
            body: JSON.stringify({
                proposal_id: preview.id,
                expected_revision: Number(preview.expected_revision),
                idempotency_key: crypto.randomUUID(),
                confirm: true,
            }),
            keepPrevious: true,
        });
        state.goalPreview = null;
        toast("Nutrition targets saved and added to goal history.");
        return renderRoute();
    }
    if (action === "guided-ai-create") {
        const form = document.querySelector("#guided-plan-form");
        if (!form) throw new Error("Plan form is no longer available.");
        const savedItems = selectedGuidedSavedItems(form);
        const slots = [...form.querySelectorAll(".guided-plan-row")]
            .filter(
                (row) => !row.querySelector('[name="recipe_choice"]')?.value,
            )
            .map((row) => ({
                date: row.dataset.guidedDate,
                meal_slot: row.querySelector('[name="meal_slot"]')?.value,
                servings: Number(
                    row.querySelector('[name="servings"]')?.value || 1,
                ),
            }));
        if (!slots.length) {
            toast(
                "Choose at least one empty day for AI recipe proposals.",
                "error",
            );
            return;
        }
        const proposal = await api("/api/app/planning/propose", {
            method: "POST",
            body: JSON.stringify({
                start_date: form.dataset.start,
                end_date: form.dataset.end,
                timezone: state.bootstrap?.profile?.timezone || "UTC",
                scope:
                    form.elements.scope?.value ||
                    state.guided.scope ||
                    "personal",
                ...(form.elements.scope?.value === "household"
                    ? {
                          household_id:
                              state.bootstrap?.household?.householdId ||
                              state.bootstrap?.household?.id,
                      }
                    : {}),
                meal_slots: slots,
                request: form.elements.request?.value || "",
            }),
            keepPrevious: true,
        });
        if (proposal.status !== "proposed") {
            toast(
                proposal.message ||
                    "AI recipe suggestions are unavailable. Continue manually.",
                "error",
            );
            return;
        }
        const candidateItems = [...savedItems, ...proposal.items];
        return createGuidedDraftFromForm(
            form,
            savedItems.length ? "mixed" : "generated_only",
            candidateItems,
        );
    }
    if (action === "dismiss-plan-inline-confirm") {
        dismissInlineConfirm(button);
        return;
    }
    if (action === "guided-draft-commit") {
        if (!state.guided.draft) return;
        showPlanDraftInlineConfirm("commit");
        return;
    }
    if (action === "guided-draft-commit-confirm") {
        const draft = state.guided.draft;
        if (!draft) return;
        button.disabled = true;
        const result = await api(
            `/api/app/planning/drafts/${encodeURIComponent(draft.id)}/commit`,
            {
                method: "POST",
                body: JSON.stringify({
                    expected_version: draft.version,
                    confirm: true,
                }),
                keepPrevious: true,
            },
        );
        toast("Meal plan scheduled. Grocery review is a separate step.");
        return renderGuidedDraftReview(result.draft);
    }
    if (action === "guided-draft-cancel") {
        if (!state.guided.draft) return;
        showPlanDraftInlineConfirm("cancel");
        return;
    }
    if (action === "guided-draft-cancel-confirm") {
        const draft = state.guided.draft;
        if (!draft) return;
        button.disabled = true;
        await api(`/api/app/planning/drafts/${encodeURIComponent(draft.id)}`, {
            method: "DELETE",
            body: JSON.stringify({
                expected_version: draft.version,
                confirm: true,
            }),
            keepPrevious: true,
        });
        closeAppDialog();
        state.guided.draft = null;
        toast("Plan draft cancelled.");
        return;
    }
    if (action === "guided-draft-confirm-dismiss") {
        dismissPlanDraftInlineConfirm();
        return;
    }
    if (action === "guided-groceries") return previewGuidedGroceries();
    if (action === "guided-grocery-commit") {
        const draft = state.guided.draft;
        const preview = state.guided.groceries;
        if (!draft || !preview)
            throw new Error("Review grocery suggestions first.");
        const selected = [
            ...document.querySelectorAll("[data-guided-grocery-index]:checked"),
        ].map((input) => Number(input.dataset.guidedGroceryIndex));
        if (!selected.length) {
            toast("Select at least one grocery item.", "error");
            return;
        }
        showInlineConfirm(button, {
            note: `Add ${selected.length} selected item${selected.length === 1 ? "" : "s"} to the grocery list?`,
            confirmLabel: "Yes, add groceries",
            confirmAction: "guided-grocery-commit-confirm",
            dismissLabel: "Keep reviewing",
        });
        return;
    }
    if (action === "guided-grocery-commit-confirm") {
        const draft = state.guided.draft;
        const preview = state.guided.groceries;
        if (!draft || !preview)
            throw new Error("Review grocery suggestions first.");
        const selected = [
            ...document.querySelectorAll("[data-guided-grocery-index]:checked"),
        ].map((input) => Number(input.dataset.guidedGroceryIndex));
        if (!selected.length) {
            toast("Select at least one grocery item.", "error");
            return;
        }
        button.disabled = true;
        const result = await api(
            `/api/app/planning/drafts/${encodeURIComponent(draft.id)}/groceries/commit`,
            {
                method: "POST",
                body: JSON.stringify({
                    selected_indices: selected,
                    confirm: true,
                    idempotency_key: crypto.randomUUID(),
                }),
                keepPrevious: true,
            },
        );
        closeAppDialog();
        toast(
            `${number(result.addedCount)} grocery item${result.addedCount === 1 ? "" : "s"} added.`,
        );
        state.guided.groceries = null;
        return;
    }
    if (action === "meal-swap") return previewMealSwap(button);
    if (action === "meal-swap-apply") {
        showInlineConfirm(button, {
            note: "Apply this saved-recipe swap to the planned meal?",
            confirmLabel: "Yes, apply swap",
            confirmAction: "meal-swap-apply-confirm",
            confirmAttrs: {
                mealId: button.dataset.mealId,
                version: button.dataset.version,
                recipeId: button.dataset.recipeId,
                revisionId: button.dataset.revisionId,
            },
            dismissLabel: "Keep current recipe",
        });
        return;
    }
    if (action === "meal-swap-apply-confirm") {
        button.disabled = true;
        const result = await api(
            `/api/app/planning/${encodeURIComponent(button.dataset.mealId)}/swap`,
            {
                method: "POST",
                body: JSON.stringify({
                    recipe_id: button.dataset.recipeId,
                    recipe_revision_id: button.dataset.revisionId,
                    expected_version: Number(button.dataset.version),
                    confirm: true,
                    idempotency_key: crypto.randomUUID(),
                }),
                keepPrevious: true,
            },
        );
        state.guided.latestSwap = {
            changeId: result.change.id,
            version: result.planned_meal.version,
        };
        toast("Planned recipe swapped.");
        openDialog(
            "Recipe swapped",
            `<p>The planned meal was updated. You can undo this swap if it has not changed again.</p><button class="button button-secondary" type="button" data-action="meal-swap-undo">Undo swap</button>`,
        );
        return;
    }
    if (action === "meal-swap-undo") {
        if (!state.guided.latestSwap) return;
        showInlineConfirm(button, {
            note: "Restore the previous recipe?",
            confirmLabel: "Yes, restore it",
            confirmAction: "meal-swap-undo-confirm",
            dismissLabel: "Keep the swap",
        });
        return;
    }
    if (action === "meal-swap-undo-confirm") {
        const swap = state.guided.latestSwap;
        if (!swap) return;
        button.disabled = true;
        await api(
            `/api/app/planning/swaps/${encodeURIComponent(swap.changeId)}/undo`,
            {
                method: "POST",
                body: JSON.stringify({
                    expected_version: swap.version,
                    confirm: true,
                    idempotency_key: crypto.randomUUID(),
                }),
                keepPrevious: true,
            },
        );
        state.guided.latestSwap = null;
        closeAppDialog();
        toast("Previous recipe restored.");
        return renderPlan();
    }
    if (action === "manage-saved-foods") {
        await openSavedFoodsManager();
        return;
    }
    if (action === "select-saved-food-candidate") {
        await openSavedFoodCandidate(button.dataset.key);
        return;
    }
    if (action === "delete-saved-food") {
        // UX fix wave F4: inline confirmation instead of the native
        // window.confirm() (same pattern and rationale as delete-meal
        // below). The first click only asks; nothing is sent yet.
        showInlineConfirm(button, {
            note: "Remove this saved food? Existing meal history will be preserved.",
            confirmLabel: "Yes, remove food",
            confirmAction: "confirm-delete-saved-food",
            confirmAttrs: { id: button.dataset.id },
            dismissLabel: "Keep food",
            destructive: true,
        });
        return;
    }
    if (action === "confirm-delete-saved-food") {
        button.disabled = true;
        const result = await api(
            `/api/app/foods/${encodeURIComponent(button.dataset.id)}`,
            {
                method: "DELETE",
                body: "{}",
                keepPrevious: true,
            },
        );
        toast(
            result.deleted
                ? "Saved food removed."
                : "Saved food was already removed.",
        );
        await openSavedFoodsManager();
        return;
    }
    if (action === "open-import") {
        openWebMealImport();
        return;
    }
    if (action === "restart-web-import") {
        openWebMealImport();
        return;
    }
    if (action === "web-import-map-back") {
        if (webMealImport.table) {
            openDialog("Map meal history", webImportMappingView());
        }
        return;
    }
    if (action === "web-import-commit") {
        await runWebMealImport();
        return;
    }
    if (action === "close-import-report") {
        closeAppDialog();
        await renderRoute();
        return;
    }
    if (action === "refresh") return renderRoute();
    if (action === "plan-jump-today") {
        document
            .querySelector("[data-plan-today]")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
    }
    if (action === "date-prev") state.date = shiftDate(state.date, -1);
    if (action === "date-next") state.date = shiftDate(state.date, 1);
    if (action === "date-week-prev") state.date = shiftDate(state.date, -7);
    if (action === "date-week-next") state.date = shiftDate(state.date, 7);
    if (action === "date-today")
        state.date = dateInTimezone(state.bootstrap.profile?.timezone || "UTC");
    if (
        [
            "date-prev",
            "date-next",
            "date-week-prev",
            "date-week-next",
            "date-today",
        ].includes(action)
    ) {
        // Stepping to a single day anywhere leaves range mode.
        state.todayRange = null;
        state.rangeSelection = emptyRangeSelection();
        return renderRoute();
    }
    // Today navigation (brief items 1–3, 5): the calendar is Today's
    // only day-stepping UI; picking a day re-renders Today on it via
    // the same state.date plumbing the removed buttons used.
    if (action === "open-calendar") return openCalendar();
    if (action === "calendar-prev-month")
        return openCalendar(shiftMonth(calendarView.month, -1));
    if (action === "calendar-next-month")
        return openCalendar(shiftMonth(calendarView.month, 1));
    if (action === "calendar-range-mode") {
        // The header Range toggle: off (no range, not picking) enters
        // picking (a plain tap keeps its single-day meaning until
        // then); pressed while a committed range is shown enters
        // re-picking of a fresh span; pressed again while picking
        // cancels back to the committed state.
        if (calendarView.picking) {
            calendarView.picking = false;
            state.rangeSelection = {
                anchor: null,
                range: state.todayRange ? { ...state.todayRange } : null,
            };
            paintCalendar();
            return;
        }
        calendarView.picking = true;
        state.rangeSelection = emptyRangeSelection();
        paintCalendar();
        return;
    }
    if (
        action === "toggle-range-day" ||
        action === "toggle-range-week" ||
        action === "toggle-range-month"
    ) {
        // Range breakdown disclosure (rendering frames 3/6): a day,
        // week, or month row expands its detail in place; a second
        // tap collapses it. Pure disclosure — no fetch, no nav.
        const panel = document.getElementById(
            button.getAttribute("aria-controls"),
        );
        if (!panel) return;
        const expanded = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", String(!expanded));
        panel.hidden = expanded;
        const chevron = button.querySelector(".range-day-chev");
        if (chevron) chevron.textContent = expanded ? "›" : "▾";
        return;
    }
    if (action === "calendar-range-cancel") {
        calendarView.picking = false;
        state.rangeSelection = {
            anchor: null,
            range: state.todayRange ? { ...state.todayRange } : null,
        };
        paintCalendar();
        return;
    }
    if (action === "calendar-day") {
        if (!calendarView.picking) {
            // The established contract: a tap lands Today on that
            // day (and leaves range mode, if any).
            state.todayRange = null;
            state.rangeSelection = emptyRangeSelection();
            state.date = button.dataset.date;
            if (dialog.open) closeAppDialog();
            return renderRoute();
        }
        // Range picking (range-selection.js state machine): a first
        // tap anchors; a later tap commits the range; the same day
        // again exits to that single day; an earlier day restarts
        // the anchor.
        const { selection, outcome } = applyRangeTap(
            state.rangeSelection,
            button.dataset.date,
        );
        state.rangeSelection = selection;
        if (outcome === "anchor" || outcome === "restart") {
            paintCalendar();
            return;
        }
        calendarView.picking = false;
        if (dialog.open) closeAppDialog();
        if (outcome === "single") {
            state.todayRange = null;
            state.date = button.dataset.date;
        } else {
            state.todayRange = selection.range;
            state.date = selection.range.start;
        }
        return renderRoute();
    }
    if (action === "calendar-clear-range") {
        state.todayRange = null;
        state.rangeSelection = emptyRangeSelection();
        if (dialog.open) closeAppDialog();
        state.date = dateInTimezone(
            state.bootstrap?.profile?.timezone || "UTC",
        );
        return renderRoute();
    }
    if (action === "open-range-breakdown")
        return openRangeMacroBreakdown(button.dataset.macro);
    if (action === "calendar-history") {
        if (dialog.open) closeAppDialog();
        return navigate("/app/log");
    }
    if (action === "open-macro-breakdown")
        return openMacroBreakdown(button.dataset.macro);
    if (action === "open-planned-breakdown")
        return openPlannedMacroBreakdown(button.dataset.macro);
    if (action === "open-plan-view") return navigate("/app/plan");
    if (action === "toggle-micros") {
        const panel = document.getElementById("today-micros");
        if (!panel) return;
        const open = panel.hidden;
        panel.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
        const chevron = button.querySelector(".macro-expand-chev");
        if (chevron) chevron.textContent = open ? "▴" : "▾";
        return;
    }
    if (action === "add-meal") return openMealComposer();
    if (action === "start-meal-draft") return openMealDraftComposer();
    if (action === "log-by-photo") return startMealPhotoCapture();
    if (action === "meal-photo-manual") return openMealComposer();
    if (action === "new-cook") return openCookCreate();
    if (action === "add-cook-dish") {
        document
            .getElementById("cook-create-dishes")
            ?.insertAdjacentHTML("beforeend", cookDishFormMarkup());
        return;
    }
    if (action === "open-cook") {
        await openCook(button.dataset.id);
        return;
    }
    if (action === "edit-cook") {
        const detail = await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.id)}`,
        );
        openCookEdit(detail.cook);
        return;
    }
    if (action === "edit-cook-dish") {
        const detail = await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.cookId)}`,
        );
        const dish = detail.dishes.find(
            (item) => item.id === button.dataset.id,
        );
        if (!dish) throw new Error("Cook dish is no longer available");
        openCookDishEditor(dish, button.dataset.cookId, detail.cook.version);
        return;
    }
    if (action === "finish-cook") {
        // S6 slice 5: finishing follows slice 1's inline-confirmation
        // pattern (the pattern slice 4 applied to recipe archive) —
        // the first click swaps the action row in place to a themed
        // confirmation; only the confirm click posts the finish.
        const box = button.closest("[data-cook-actions]");
        if (!box) return;
        box.innerHTML = `<p class="cook-confirm-note" role="alert">Finish this cook? You can reopen it later.</p><button class="button button-primary" type="button" data-action="confirm-finish-cook" data-id="${escapeHtml(button.dataset.id)}">Yes, finish cook</button><button class="button button-secondary" type="button" data-action="dismiss-cook-confirm">Keep cooking</button>`;
        box.querySelector('[data-action="confirm-finish-cook"]')?.focus();
        return;
    }
    if (action === "confirm-finish-cook") {
        button.disabled = true;
        await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.id)}/finish`,
            {
                method: "POST",
                body: JSON.stringify({}),
                keepPrevious: true,
            },
        );
        toast("Cook finished.");
        if (dialog.open) await openCook(button.dataset.id);
        else await renderRoute();
        return;
    }
    if (action === "reopen-cook") {
        await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.id)}/reopen`,
            {
                method: "POST",
                body: JSON.stringify({}),
                keepPrevious: true,
            },
        );
        toast("Cook reopened.");
        if (dialog.open) await openCook(button.dataset.id);
        else await renderRoute();
        return;
    }
    if (action === "delete-cook") {
        // S6 slice 5: deleting is this surface's destructive action, so
        // it follows slice 1's inline-confirmation pattern instead of
        // the native window.confirm() — the native dialog silently
        // no-ops wherever it is dismissed or never answered (automated
        // browsers, WebViews without a JS-dialog handler). The first
        // click swaps the detail action row in place to a themed
        // confirmation; only the confirm click sends the DELETE.
        const box = button.closest("[data-cook-actions]");
        if (!box) return;
        box.innerHTML = `<p class="cook-confirm-note cook-delete-note" role="alert">Delete this cook, its timeline, results, and saved photos? This cannot be undone.</p><button class="button button-primary cook-delete-confirm" type="button" data-action="confirm-delete-cook" data-id="${escapeHtml(button.dataset.id)}">Yes, delete cook</button><button class="button button-secondary" type="button" data-action="dismiss-cook-confirm">Keep cook</button>`;
        box.querySelector('[data-action="confirm-delete-cook"]')?.focus();
        return;
    }
    if (action === "dismiss-cook-confirm") {
        // Restore the action row exactly as it was (both row shapes are
        // deterministic from the cook's id + status, carried on the
        // container); nothing was sent and any open form is untouched.
        const box = button.closest("[data-cook-actions]");
        if (!box) return;
        const cook = { id: box.dataset.id, status: box.dataset.status };
        box.innerHTML =
            box.dataset.context === "detail"
                ? cookDetailActionsMarkup(cook)
                : cookCardActionsMarkup(cook);
        box.querySelector("button")?.focus();
        return;
    }
    if (action === "confirm-delete-cook") {
        button.disabled = true;
        await api(`/api/app/cooks/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            body: "{}",
            keepPrevious: true,
        });
        toast("Cook deleted.");
        if (dialog.open) closeAppDialog();
        await renderRoute();
        return;
    }
    if (action === "clear-cook-search") {
        state.cookQuery = "";
        state.cookFilters = {
            dish: "",
            method: "",
            flavor: "",
            dateFrom: "",
            dateTo: "",
            status: "all",
        };
        await renderCooks();
        return;
    }
    if (action === "repeat-cook") {
        const result = await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.id)}/repeat`,
            {
                method: "POST",
                body: JSON.stringify({ idempotency_key: crypto.randomUUID() }),
                keepPrevious: true,
            },
        );
        toast("Fresh cook created from the prior attempt.");
        if (dialog.open && result.cook?.cook?.id)
            await openCook(result.cook.cook.id);
        else await renderRoute();
        return;
    }
    if (action === "open-cook-update-form") {
        const form = button.closest("form");
        const files = form?.querySelector("input.photo-capture-input")?.files;
        openCookUpdateForm(
            {
                id: button.dataset.id || form?.dataset.id || "",
                timezone:
                    form?.querySelector('input[name="timezone"]')?.value || "",
            },
            {
                message:
                    form?.querySelector('input[name="message"]')?.value || "",
                files: files ? [...files] : [],
            },
        );
        return;
    }
    if (action === "cook-recipe-draft") {
        await openCookRecipeDraft(button.dataset.id);
        return;
    }
    if (action === "set-preferred-cook") {
        await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.id)}/preferred`,
            {
                method: "POST",
                body: "{}",
                keepPrevious: true,
            },
        );
        toast("Preferred attempt updated.");
        await openCook(button.dataset.id);
        return;
    }
    if (action === "edit-cook-event") {
        const detail = await api(
            `/api/app/cooks/${encodeURIComponent(button.dataset.cookId)}`,
        );
        const eventRecord = detail.events.find(
            (event) => event.id === button.dataset.id,
        );
        if (!eventRecord) throw new Error("Cook event is no longer available");
        openCookEventEditor(eventRecord, button.dataset.cookId);
        return;
    }
    if (action === "compare-cooks") {
        const ids = [...document.querySelectorAll("[data-cook-select]:checked")]
            .map((input) => input.dataset.cookSelect)
            .filter(Boolean);
        if (ids.length < 2) {
            toast("Select at least two cooks to compare.", "error");
            return;
        }
        const data = await api(
            `/api/app/cooks/compare?ids=${encodeURIComponent(ids.join(","))}`,
            { keepPrevious: true },
        );
        openCookComparison(data.comparison);
        return;
    }
    if (action === "open-meal-draft") {
        await openMealDraft(button.dataset.id);
        return;
    }
    if (action === "select-draft-food-option") {
        setButtonBusy(button, true);
        try {
            await selectDraftFoodOption(button.dataset.key);
        } finally {
            setButtonBusy(button, false);
        }
        return;
    }
    if (action === "lookup-draft-food-barcode") {
        await lookupDraftFoodBarcode();
        return;
    }
    if (action === "add-draft-text") {
        const draft = mealDraftReview.draft;
        const input = document.getElementById("meal-draft-add-text-input");
        const text = input?.value?.trim();
        const statusLine = document.getElementById(
            "meal-draft-add-text-status",
        );
        if (!draft || !text) {
            // Said in place: a toast would be painted under the
            // modal dialog and never seen.
            mealDraftReview.addTextMessage = "Type what else you had first.";
            if (statusLine)
                statusLine.textContent = mealDraftReview.addTextMessage;
            input?.focus();
            return;
        }
        // Working state FIRST (photo-draft audit, 2026-11-12): the
        // click must visibly land before the request goes out. The
        // review re-renders in its re-analyzing state (status block
        // echoing the note, totals and items dimmed, controls inert —
        // the owner-approved frame), and the result message stays on
        // screen after. Previously the only signal was a silently
        // disabled button and a transient toast.
        mealDraftReview.addTextMessage = null;
        mealDraftReview.addTextBusy = text;
        renderMealDraftReview(draft);
        try {
            const result = await api(
                `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/add-text`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        expected_version: draft.version,
                        text,
                    }),
                    keepPrevious: true,
                },
            );
            mealDraftReview.addTextBusy = null;
            mealDraftReview.addTextMessage =
                result.add?.message || "Draft updated.";
            mealDraftReview.addTextWorking = false;
            renderMealDraftReview(result.draft);
            if (result.add?.status === "added") {
                toast("Added to the draft.");
            } else if (result.add?.status === "updated") {
                toast("Draft updated.");
            }
        } catch (error) {
            mealDraftReview.addTextBusy = null;
            renderMealDraftReview(mealDraftReview.draft);
            throw error;
        }
        return;
    }
    if (action === "remove-draft-photo") {
        // Multi-photo (2026-11-12): removing a photo re-estimates
        // from the rest; removing the LAST one cancels the draft
        // and returns to the capture sheet — there is no meal left
        // to review without a photo.
        const draft = mealDraftReview.draft;
        const session = mealPhotoCapture.session;
        if (!draft || !session || session.draftId !== draft.id) return;
        const remaining = session.files.filter(
            (_file, i) => i !== Number(button.dataset.index),
        );
        if (remaining.length) {
            await reestimateDraftPhotos(remaining);
        } else {
            await api(
                `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/cancel`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        expected_version: draft.version,
                        confirm: true,
                    }),
                    keepPrevious: true,
                },
            );
            mealPhotoCapture.session = null;
            closeAppDialog();
            toast("Draft cancelled — no photos left.");
            startMealPhotoCapture();
        }
        return;
    }
    if (action === "add-draft-manual") {
        const draft = mealDraftReview.draft;
        const expired =
            Boolean(draft?.expires_at) &&
            Number.isFinite(Date.parse(draft.expires_at)) &&
            Date.parse(draft.expires_at) <= Date.now();
        if (
            !draft ||
            expired ||
            !["open", "awaiting_answers", "awaiting_confirmation"].includes(
                draft.status,
            )
        ) {
            return;
        }
        mealDraftReview.pendingManual.push({
            name: "",
            quantity: 1,
            portion_label: "",
            nutrients: {},
        });
        renderMealDraftReview(draft);
        return;
    }
    if (action === "save-draft-manual") {
        const draft = mealDraftReview.draft;
        const expired =
            Boolean(draft?.expires_at) &&
            Number.isFinite(Date.parse(draft.expires_at)) &&
            Date.parse(draft.expires_at) <= Date.now();
        if (
            !draft ||
            expired ||
            !["open", "awaiting_answers", "awaiting_confirmation"].includes(
                draft.status,
            )
        ) {
            return;
        }
        const item = draftManualPayloadFromDom(Number(button.dataset.index));
        const result = await api(
            `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/items`,
            {
                method: "POST",
                body: JSON.stringify({
                    expected_version: draft.version,
                    item,
                }),
                keepPrevious: true,
            },
        );
        mealDraftReview.pendingManual = [];
        renderMealDraftReview(result.draft);
        toast("Manual food added to draft.");
        searchDraftFoods("");
        return;
    }
    if (action === "toggle-draft-item") {
        // Photo-flow P3: expand/collapse an item editor in place —
        // no re-render, so in-progress edits and scroll survive.
        const draft = mealDraftReview.draft;
        if (!draft) return;
        const index = Number(button.dataset.index);
        const record = draft.items[index];
        const key = draftItemKey(record, index);
        const editor = button.closest("[data-draft-item-index]");
        const fields = editor?.querySelector(".meal-draft-item-fields");
        const expanded = !mealDraftReview.expandedItems.has(key);
        if (expanded) mealDraftReview.expandedItems.add(key);
        else mealDraftReview.expandedItems.delete(key);
        if (fields) fields.hidden = !expanded;
        button.setAttribute("aria-expanded", String(expanded));
        const chevron = button.querySelector(".meal-draft-item-chevron");
        if (chevron) chevron.textContent = expanded ? "▾" : "▸";
        return;
    }
    if (action === "save-draft-all") {
        // Photo-flow P4: the ONE save action — dirty items and
        // details commit together, version-threaded.
        if (!mealDraftReview.draft) return;
        setButtonBusy(button, true, "Saving…");
        try {
            const saved = await saveDraftChanges();
            mealDraftReview.actionNote = null;
            mealDraftReview.suppressSnapshot = true;
            renderMealDraftReview(saved);
            toast("Draft saved.");
        } catch (error) {
            // Photo-flow audit (2026-11-12): a failed save used to
            // die into a toast the modal dialog paints over — the
            // user saw the button re-enable and nothing else. The
            // failure is now stated in the review, in place; no
            // re-render, so the edits stay exactly as typed.
            mealDraftReview.actionNote =
                error.message ||
                "Your changes couldn't be saved — the draft is unchanged. Try again.";
            showDraftActionNoteInPlace();
        } finally {
            // On failure nothing re-rendered, so the busy state is
            // what hands the button back (previously a failed save
            // left it disabled forever — a dead button).
            setButtonBusy(button, false);
            refreshDraftSaveBar();
        }
        return;
    }
    if (action === "remove-draft-item") {
        // UX fix wave F4: inline confirmation instead of the native
        // window.confirm() (same pattern and rationale as delete-meal
        // below). The first click only asks; nothing is sent yet.
        requestRemoveDraftItem(Number(button.dataset.index), button);
        return;
    }
    if (action === "confirm-remove-draft-item") {
        const draft = mealDraftReview.draft;
        if (!draft) return;
        const record = draft.items[Number(button.dataset.index)];
        if (!record) return;
        button.disabled = true;
        const result = await api(
            `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/items/${encodeURIComponent(record.id)}`,
            {
                method: "DELETE",
                body: JSON.stringify({ expected_version: draft.version }),
                keepPrevious: true,
            },
        );
        // The removed item's unsaved edits and expansion state go
        // with it (photo-flow P4 bookkeeping).
        const removedKey = draftItemKey(record, Number(button.dataset.index));
        mealDraftReview.dirtyItems.delete(removedKey);
        mealDraftReview.expandedItems.delete(removedKey);
        renderMealDraftReview(result.draft);
        toast("Draft item removed.");
        return;
    }
    if (action === "answer-meal-draft-question") {
        const draft = mealDraftReview.draft;
        const question = button.closest("[data-draft-question-id]");
        const answer = question?.querySelector(
            "[data-draft-question-answer]",
        )?.value;
        if (!draft || !answer?.trim()) {
            mealDraftReview.actionNote = "Enter an answer or correction first.";
            showDraftActionNoteInPlace();
            return;
        }
        setButtonBusy(button, true, "Saving…");
        try {
            const result = await api(
                `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/questions/${encodeURIComponent(button.dataset.questionId)}/answer`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        expected_version: draft.version,
                        answer,
                    }),
                    keepPrevious: true,
                },
            );
            mealDraftReview.actionNote = null;
            renderMealDraftReview(result.draft);
            toast("Draft question answered.");
        } catch (error) {
            // Photo-flow audit (2026-11-12): answer failures are
            // exactly what stranded Michael's draft on 2026-11-12 —
            // the 400s surfaced only as toasts under the modal. The
            // error now lands in the review itself, in place, with
            // the typed answer untouched; the busy state hands the
            // button back in the finally below.
            mealDraftReview.actionNote =
                error.message ||
                "That answer couldn't be saved — the question is still open. Try again.";
            showDraftActionNoteInPlace();
        } finally {
            setButtonBusy(button, false);
        }
        return;
    }
    if (action === "confirm-meal-draft") {
        if (!mealDraftReview.draft) return;
        // Saving state (owner-approved frame 3): the primary stays
        // full-strength, carrying a spinner and "Logging…" while the
        // request is out; the original label returns on failure.
        const originalLabel = button.innerHTML;
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        button.innerHTML = `<span class="meal-draft-spinner meal-draft-spinner-wht" aria-hidden="true"></span>Logging…`;
        try {
            // Photo-flow P4: confirming is also a save — unsaved edits
            // commit first, so the logged meal is the one on screen,
            // never the stale server copy.
            if (draftHasUnsavedChanges()) {
                await saveDraftChanges();
            }
            const draft = mealDraftReview.draft;
            const hasOpenQuestions = draft.questions.some(
                (question) => question.status === "open",
            );
            // Simplified review (2026-11-12): there is no Questions
            // section and no assumptions checkbox anymore — confirming
            // accepts the non-blocking questions exactly as shown
            // (that acceptance is what this click means), while a
            // genuinely blocking question (an item with no nutrition)
            // still refuses server-side with its actionable message.
            // (Before the audit fix, the handler demanded a checkbox
            // even when this button was clicked — the click returned
            // after a toast and NO request was sent, which reads
            // exactly like "save doesn't save".)
            const result = await api(
                `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/confirm`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        expected_version: draft.version,
                        confirmed: true,
                        accept_remaining_assumptions: hasOpenQuestions,
                    }),
                    keepPrevious: true,
                },
            );
            mealDraftReview.actionNote = null;
            mealPhotoCapture.session = null;
            clearMealDraftReviewEdits(draft.id);
            closeAppDialog();
            toast("Meal confirmed and logged.");
            await renderRoute();
            return result;
        } catch (error) {
            if (error?.authDeferred) return;
            // Photo-flow audit (2026-11-12): any failure (save or
            // confirm) is stated in the review itself, in place —
            // a toast renders outside the modal dialog and is never
            // seen. The draft and everything typed stay on screen.
            mealDraftReview.actionNote =
                error.message ||
                "The meal couldn't be logged — your draft is unchanged. Try again.";
            showDraftActionNoteInPlace();
            return;
        } finally {
            button.innerHTML = originalLabel;
            button.disabled = false;
            button.removeAttribute("aria-busy");
        }
    }
    if (action === "cancel-meal-draft") {
        // S6 slice 1 defect fix: abandoning used to gate on the native
        // window.confirm() dialog. When that dialog is dismissed or
        // never answered — automated browsers do this by default, and
        // WebViews without a JS-dialog handler return no affirmative —
        // confirm() reads as "no" and the click became a silent no-op:
        // no request, no toast, draft still pending (the 2026-11-09
        // production check clicked Abandon twice and nothing happened,
        // while the in-page Close worked). The confirmation is now
        // in-dialog UI, so it behaves identically everywhere and is
        // covered by the packaged-bundle e2e regression test.
        const draft = mealDraftReview.draft;
        if (!draft) return;
        const actions = document.querySelector(".meal-draft-actions");
        if (!actions) return;
        actions.innerHTML = `<p class="meal-draft-abandon-note" role="alert">Abandon this meal draft? No meal will be logged.</p><button class="button button-primary meal-draft-abandon-confirm" type="button" data-action="confirm-cancel-meal-draft">Yes, abandon draft</button><button class="button button-secondary" type="button" data-action="dismiss-abandon-draft">Keep draft</button>`;
        actions
            .querySelector('[data-action="confirm-cancel-meal-draft"]')
            ?.focus();
        return;
    }
    if (action === "dismiss-abandon-draft") {
        const draft = mealDraftReview.draft;
        const actions = document.querySelector(".meal-draft-actions");
        if (!draft || !actions) return;
        actions.innerHTML = `<button class="button button-primary meal-draft-confirm" type="button" data-action="confirm-meal-draft">Confirm and log food</button><button class="button button-quiet" type="button" data-action="cancel-meal-draft">Abandon draft</button>`;
        actions.querySelector('[data-action="cancel-meal-draft"]')?.focus();
        return;
    }
    if (action === "confirm-cancel-meal-draft") {
        const draft = mealDraftReview.draft;
        if (!draft) return;
        button.disabled = true;
        await api(
            `/api/app/meal-drafts/${encodeURIComponent(draft.id)}/cancel`,
            {
                method: "POST",
                body: JSON.stringify({
                    expected_version: draft.version,
                    confirm: true,
                }),
                keepPrevious: true,
            },
        );
        mealPhotoCapture.session = null;
        clearMealDraftReviewEdits(draft.id);
        closeAppDialog();
        toast("Meal draft abandoned.");
        await renderRoute();
        return;
    }
    if (action === "select-meal-option") {
        await selectMealOption(button.dataset.key);
        return;
    }
    if (action === "select-meal-usual") {
        selectMealUsual(button.dataset.key);
        return;
    }
    if (action === "add-yesterday-meal") {
        addYesterdayMeal();
        return;
    }
    if (action === "remove-meal-item") {
        syncMealComposerFromDom();
        mealComposer.items.splice(Number(button.dataset.index), 1);
        renderMealComposerItems();
        return;
    }
    if (action === "confirm-remove-meal-item") {
        // The swipe's inline confirmation, confirmed: sync first so
        // the re-render keeps every other row's unsaved edits, then
        // remove exactly the item the confirmation named.
        syncMealComposerFromDom();
        mealComposer.items.splice(Number(button.dataset.index), 1);
        renderMealComposerItems();
        return;
    }
    if (action === "add-manual-food") {
        syncMealComposerFromDom();
        const index = addMealComposerItem({
            kind: "manual",
            name: "",
            quantity: 1,
            portionLabel: "",
            nutrients: {},
            sourceType: "user_supplied",
        });
        renderMealComposerItems();
        focusMealComposerItem(index);
        return;
    }
    if (action === "scan-food-barcode") {
        await scanMealBarcode();
        return;
    }
    if (action === "open-composer-breakdown") {
        toggleComposerBreakdown();
        return;
    }
    if (action === "clear-meal-composer") {
        mealComposer.items = [];
        mealComposer.mealTypeTouched = false;
        // Clearing the draft is an explicit fresh start: rotate the
        // session key so the next meal never deduplicates against it.
        mealComposer.idempotencyKey = createIdempotencyKey();
        clearMealComposerDraft();
        const form = document.getElementById("meal-form");
        if (form) {
            const notes = form.querySelector('textarea[name="notes"]');
            if (notes) notes.value = "";
            const pantry = form.querySelector('input[name="from_pantry"]');
            if (pantry) pantry.checked = false;
            const mealType = form.querySelector('select[name="meal_type"]');
            if (mealType) {
                mealType.value = defaultMealType(
                    new Date(),
                    state.bootstrap?.profile?.timezone,
                );
            }
            form.querySelector('[data-testid="auth-expired-notice"]')?.remove();
        }
        renderMealComposerItems();
        void loadMealUsuals();
        return;
    }
    if (action === "reauth-continue") {
        if (document.getElementById("meal-form") && dialog.open) {
            persistMealComposerState({ reopenAfterAuth: true });
        } else if (
            document.getElementById("meal-draft-review") &&
            dialog.open &&
            mealDraftReview.draft
        ) {
            persistMealDraftReviewEdits({ reopenAfterAuth: true });
        }
        await triggerAuthenticationRequired({ reason: "unauthorized" });
        return;
    }
    if (action === "edit-meal") return editMeal(button.dataset.id);
    if (action === "view-meal-details") {
        await openMealDetails(button.dataset.id);
        return;
    }
    if (action === "meal-history-range") {
        const days = Number(button.dataset.days);
        if (![1, 30, 90, 365].includes(days)) return;
        state.mealHistoryDays = days;
        return renderLog();
    }
    if (action === "clear-meal-search") {
        state.mealHistoryQuery = "";
        return renderLog();
    }
    if (action === "open-trends") return navigate("/app/trends");
    if (action === "trends-range") {
        const key = button.dataset.range;
        if (!TRENDS_RANGES.some((range) => range.key === key)) return;
        state.trendsRangeKey = key;
        return renderTrends();
    }
    if (action === "trends-edit-toggle") {
        state.trendsEditing = !state.trendsEditing;
        paintTrends();
        return;
    }
    if (action === "trends-remove") {
        const cards = trendsLayoutCards();
        cards.splice(Number(button.dataset.index), 1);
        return saveTrendsLayout(cards);
    }
    if (action === "trends-move") {
        const cards = trendsLayoutCards();
        const index = Number(button.dataset.index);
        const target = index + Number(button.dataset.dir);
        if (target < 0 || target >= cards.length) return;
        [cards[index], cards[target]] = [cards[target], cards[index]];
        return saveTrendsLayout(cards);
    }
    if (action === "trends-size") {
        const cards = trendsLayoutCards();
        const card = cards[Number(button.dataset.index)];
        if (!card) return;
        card.size = card.size === "full" ? "compact" : "full";
        return saveTrendsLayout(cards);
    }
    if (action === "trends-add" || action === "trends-catalog")
        return openTrendsCatalog();
    if (action === "trends-catalog-shape")
        return openTrendsCatalogData(button.dataset.shape);
    if (action === "trends-catalog-add") {
        const shape = button.dataset.shape;
        const dataKey = button.dataset.data;
        const entry = (state.trendsData?.catalog || []).find(
            (item) => item.shape === shape,
        );
        const point = entry?.data.find((item) => item.key === dataKey);
        if (!point) return;
        const cards = trendsLayoutCards();
        if (
            cards.some((card) => card.shape === shape && card.data === dataKey)
        ) {
            toast("That chart is already on your dashboard.");
            return;
        }
        cards.push({ shape, data: dataKey, size: point.defaultSize });
        closeAppDialog();
        return saveTrendsLayout(cards);
    }
    if (action === "trends-donut-mode") {
        state.trendsDonutModes.set(button.dataset.cardkey, button.dataset.mode);
        paintTrends();
        return;
    }
    if (action === "trends-drill-day")
        return openTrendsDaySheet(button.dataset.date, button.dataset.metric);
    if (action === "trends-drill-bucket")
        return openTrendsBucketSheet(
            button.dataset.cardkey,
            button.dataset.start,
        );
    if (action === "trends-drill-weekday")
        return openTrendsWeekdaySheet(
            button.dataset.cardkey,
            button.dataset.dow,
        );
    if (action === "trends-drill-segment")
        return openTrendsContributors(button.dataset.metric);
    if (action === "trends-open-day") {
        state.date = button.dataset.date;
        if (dialog.open) closeAppDialog();
        return navigate("/app");
    }
    if (action === "create-recipe") return openRecipeCreate();
    if (action === "import-recipe-url") return openRecipeImport();
    if (action === "import-recipe-photo") return openRecipePhotoImport();
    if (action === "submit-recipe-photo") return submitRecipePhoto();
    if (action === "compose-recipe") return openRecipeCompose();
    if (action === "add-recipe-ingredient") {
        syncRecipeComposerFromDom();
        recipeComposer.ingredients.push({
            name: "",
            quantity: 1,
            unit: "",
            preparation: "",
            optional: false,
            nutrients: {},
            sourceType: "user_supplied",
            sourceSnapshot: { entered_by_user: true },
        });
        renderRecipeIngredients();
        return;
    }
    if (action === "remove-recipe-ingredient") {
        syncRecipeComposerFromDom();
        recipeComposer.ingredients.splice(Number(button.dataset.index), 1);
        renderRecipeIngredients();
        return;
    }
    if (action === "add-recipe-grocery") {
        syncRecipeComposeGroceriesFromDom();
        recipeCompose.groceryItems.push({
            name: "",
            quantity: undefined,
            unit: "",
            note: "",
        });
        renderRecipeComposeGroceries();
        return;
    }
    if (action === "remove-recipe-grocery") {
        syncRecipeComposeGroceriesFromDom();
        recipeCompose.groceryItems.splice(Number(button.dataset.index), 1);
        renderRecipeComposeGroceries();
        return;
    }
    if (action === "select-recipe-food-option") {
        await selectRecipeFoodOption(button.dataset.key);
        return;
    }
    if (action === "view-recipe") return openRecipe(button.dataset.id);
    if (action === "log-recipe")
        return openRecipeLog(button.dataset.id, button.dataset.revision, {
            fromPantryDefault: button.dataset.fromPantry === "1",
        });
    if (action === "log-as-planned")
        return openPlannedLog({
            planned_meal_id: button.dataset.plannedMealId,
            recipe_id: button.dataset.recipeId,
            recipe_revision_id: button.dataset.revisionId,
            recipe_name: button.dataset.name,
            servings: Number(button.dataset.servings) || 1,
            meal_slot: button.dataset.slot || null,
        });
    if (action === "planned-prompt-skip") {
        skipPlannedPrompt(button.dataset.id);
        await renderRoute();
        return;
    }
    if (action === "log-cook-dish")
        return openRecipeLog(button.dataset.id, button.dataset.revision, {
            fromPantryDefault: button.dataset.fromPantry === "1",
        });
    if (action === "plan-recipe") return openRecipePlan(button.dataset.id);
    if (action === "recipe-groceries")
        return openRecipeGroceries(
            button.dataset.id,
            button.dataset.name,
            button.dataset.servings,
        );
    if (action === "start-recipe-cook") {
        // Brief R2: create the cook session on the existing cooks
        // machinery, then open it — the cook view leads with cook mode.
        button.disabled = true;
        try {
            const data = await api(
                `/api/app/recipes/${encodeURIComponent(button.dataset.id)}/start-cook`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        timezone: state.bootstrap?.profile?.timezone || "UTC",
                        idempotency_key: crypto.randomUUID(),
                    }),
                    keepPrevious: true,
                },
            );
            await openCook(data.cook_id);
        } catch (error) {
            button.disabled = false;
            toast(error.message || "Couldn't start the cook.", "error");
        }
        return;
    }
    if (action === "calculate-recipe-nutrition") {
        // Brief R1: the explicit heal action. On success the detail
        // re-renders on the new revision (per-serving values, sources,
        // and any still-unresolved ingredients flagged).
        button.disabled = true;
        try {
            const result = await calculateRecipeNutrition(button.dataset.id);
            toast(recipeHealSummary(result));
            await openRecipe(button.dataset.id);
        } catch (error) {
            button.disabled = false;
            toast(error.message || "Couldn't calculate nutrition.", "error");
        }
        return;
    }
    if (action === "edit-recipe-detail") {
        // D2 header utility: switch the open sheet to edit-in-place
        // (with the brief R1 heal attempt first when unresolved).
        await enterRecipeDetailEdit();
        return;
    }
    if (action === "toggle-recipe-micros") {
        // The recipe panel's own expand (Today's is id-scoped to
        // #today-micros); same grammar, recipe scope.
        const panel = button.parentElement?.querySelector(".macro-micros");
        if (!panel) return;
        const open = panel.hidden;
        panel.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
        const chevron = button.querySelector(".macro-expand-chev");
        if (chevron) chevron.textContent = open ? "▴" : "▾";
        return;
    }
    if (action === "cancel-recipe-detail-edit") {
        // Discard the edit state: re-seed from the loaded record and
        // return the sheet to its read rendering.
        const recipe = recipeDetailRecipe;
        if (!recipe) return;
        recipeComposer.ingredients = recipe.ingredients.map(
            recipeIngredientFromRecord,
        );
        recipeComposer.options.clear();
        renderRecipeDetail(recipe, false);
        return;
    }
    if (action === "add-recipe-detail-ingredient") {
        syncRecipeDetailEditFromDom();
        recipeComposer.ingredients.push({
            name: "",
            quantity: 1,
            unit: "",
            preparation: "",
            optional: false,
            nutrients: {},
            sourceType: "user_supplied",
            sourceSnapshot: { entered_by_user: true },
        });
        renderRecipeDetailEditLists();
        return;
    }
    if (action === "remove-recipe-detail-ingredient") {
        syncRecipeDetailEditFromDom();
        recipeComposer.ingredients.splice(Number(button.dataset.index), 1);
        renderRecipeDetailEditLists();
        return;
    }
    if (action === "add-recipe-detail-step") {
        syncRecipeDetailEditFromDom();
        recipeDetailSteps.push("");
        renderRecipeDetailEditLists();
        return;
    }
    if (action === "remove-recipe-detail-step") {
        syncRecipeDetailEditFromDom();
        recipeDetailSteps.splice(Number(button.dataset.index), 1);
        renderRecipeDetailEditLists();
        return;
    }
    if (action === "archive-recipe") {
        // S6 slice 4: archiving is this surface's destructive action, so
        // it follows slice 1's inline-confirmation pattern instead of
        // the native window.confirm() — the native dialog silently
        // no-ops wherever it is dismissed or never answered (automated
        // browsers, WebViews without a JS-dialog handler). The first
        // click swaps the detail action row in place to a themed
        // confirmation; only the confirm click sends the DELETE.
        // D2: Archive itself rides in the sheet header now — the
        // confirmation still replaces the (top) action row.
        const actions = dialog.querySelector(".recipe-detail-actions");
        if (!actions) return;
        actions.innerHTML = `<p class="recipe-archive-note" role="alert">Archive this recipe? Historical meal logs will be preserved.</p><button class="button button-primary recipe-archive-confirm" type="button" data-action="confirm-archive-recipe" data-id="${escapeHtml(button.dataset.id)}" data-version="${escapeHtml(button.dataset.version)}">Yes, archive recipe</button><button class="button button-secondary" type="button" data-action="dismiss-archive-recipe" data-id="${escapeHtml(button.dataset.id)}" data-version="${escapeHtml(button.dataset.version)}" data-revision="${escapeHtml(button.dataset.revision || "")}">Keep recipe</button>`;
        actions
            .querySelector('[data-action="confirm-archive-recipe"]')
            ?.focus();
        return;
    }
    if (action === "dismiss-archive-recipe") {
        // Restore the detail action row exactly as it was rendered
        // (openRecipe keeps the markup — it depends on the recipe's
        // flags and nutrition state, not just its ids); nothing was
        // sent and any open edit form is untouched.
        const actions = button.closest(".recipe-detail-actions");
        if (!actions) return;
        actions.innerHTML = recipeDetailActionsHtml;
        // D2: the Archive utility lives in the sheet header, not in
        // the row being restored.
        dialog.querySelector('[data-action="archive-recipe"]')?.focus();
        return;
    }
    if (action === "confirm-archive-recipe") {
        button.disabled = true;
        await api(`/api/app/recipes/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            body: JSON.stringify({
                expected_version: Number(button.dataset.version),
            }),
            keepPrevious: true,
        });
        if (dialog.open) closeAppDialog();
        toast("Recipe archived.");
        return renderRoute();
    }
    if (action === "duplicate-meal") {
        await openMealDuplicate(button.dataset.id);
        return;
    }
    if (action === "duplicate-day-choice") {
        // Quick-pick day buttons in the duplicate dialog: they set the
        // date field (the field stays the source of truth — a picked
        // date can still be edited) and carry the selected state.
        const form = button.closest("form");
        const input = form?.querySelector('[name="target_date"]');
        if (input) input.value = button.dataset.date;
        form?.querySelectorAll('[data-action="duplicate-day-choice"]').forEach(
            (peer) => peer.classList.toggle("is-selected", peer === button),
        );
        return;
    }
    if (action === "delete-meal") {
        // UX fix wave F4: the inline-confirmation pattern (slice 1's
        // pattern via showInlineConfirm) instead of the native
        // window.confirm() — the native dialog silently no-ops
        // wherever it is dismissed or never answered (automated
        // browsers, WebViews without a JS-dialog handler), which in
        // the installed app read as a dead Delete button. The meal
        // name comes from render-time data (findMeal), not the DOM.
        showInlineConfirm(button, {
            note: `Permanently delete ${findMeal(button.dataset.id)}?`,
            confirmLabel: "Yes, delete meal",
            confirmAction: "confirm-delete-meal",
            confirmAttrs: { id: button.dataset.id },
            dismissLabel: "Keep meal",
            destructive: true,
        });
        return;
    }
    if (action === "toggle-item-assumptions") {
        // Owner ruling (2026-11-22): the source chip toggles the item's
        // assumptions inline; they are never printed by default.
        const row = button.closest(".food-row");
        const region = row?.querySelector(".item-assumptions");
        const expanded = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", String(!expanded));
        const caret = button.querySelector(".chip-caret");
        if (caret) caret.textContent = expanded ? "▸" : "▾";
        if (region) region.hidden = expanded;
        return;
    }
    if (action === "remove-meal-item-detail") {
        // Removing one food from the details dialog confirms inline
        // (never a native dialog — the WebView silent-no-op class).
        // The button lives in the card's swipe tray (owner-approved
        // 2026-11-22): close the tray and take the confirmation
        // inside the card itself.
        const card = button
            .closest(".swipe-wrap")
            ?.querySelector(".meal-detail-item-card");
        if (!card) return;
        closeMealItemSwipe(card);
        showCardInlineConfirm(card, {
            note: "Remove this food from the meal?",
            confirmLabel: "Yes, remove food",
            confirmAction: "confirm-remove-meal-item-detail",
            confirmAttrs: {
                mealId: button.dataset.mealId,
                itemId: button.dataset.itemId,
            },
            dismissLabel: "Keep food",
            destructive: true,
        });
        return;
    }
    if (action === "confirm-remove-meal-item-detail") {
        const { mealId, itemId } = button.dataset;
        await api(
            `/api/app/meals/${encodeURIComponent(mealId)}/items/${encodeURIComponent(itemId)}`,
            { method: "DELETE" },
        );
        toast("Food removed from the meal.");
        await openMealDetails(mealId);
        await renderRoute();
        return;
    }
    if (action === "confirm-delete-meal") {
        button.disabled = true;
        await api(`/api/app/meals/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            keepPrevious: true,
        });
        if (dialog.open) closeAppDialog();
        toast("Meal deleted.");
        return renderRoute();
    }
    if (action === "meal-sheet-toggle-item") {
        const itemId = button.dataset.itemId || null;
        mealSheet.expandedItemId =
            mealSheet.expandedItemId === itemId ? null : itemId;
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-toggle-meta") {
        mealSheet.editingMeta = !mealSheet.editingMeta;
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-open-add") {
        mealSheet.pickerMode = "add";
        mealSheet.pickerTab = "search";
        mealSheet.replaceItemId = null;
        mealSheet.replaceItemName = "";
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-open-replace") {
        mealSheet.pickerMode = "replace";
        mealSheet.pickerTab = "search";
        mealSheet.replaceItemId = button.dataset.itemId || null;
        mealSheet.replaceItemName = button.dataset.itemName || "";
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-close-picker") {
        mealSheet.searchController?.abort();
        mealSheet.searchSeq += 1;
        mealSheet.pickerMode = null;
        mealSheet.replaceItemId = null;
        mealSheet.replaceItemName = "";
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-picker-tab") {
        mealSheet.pickerTab =
            button.dataset.tab === "manual" ? "manual" : "search";
        renderMealSheet();
        return;
    }
    if (action === "meal-sheet-pick-food") {
        await applyMealSheetFoodOption(button.dataset.key || "");
        return;
    }
    if (action === "meal-sheet-remove-item") {
        showInlineConfirm(button, {
            note: `Remove ${button.dataset.itemName || "this food"} from this meal?`,
            confirmLabel: "Yes, remove food",
            confirmAction: "confirm-meal-sheet-remove-item",
            confirmAttrs: {
                mealId: button.dataset.mealId || "",
                itemId: button.dataset.itemId || "",
            },
            dismissLabel: "Keep food",
            destructive: true,
        });
        return;
    }
    if (action === "confirm-meal-sheet-remove-item") {
        const { mealId, itemId } = button.dataset;
        button.disabled = true;
        await api(
            `/api/app/meals/${encodeURIComponent(mealId)}/items/${encodeURIComponent(itemId)}`,
            { method: "DELETE", keepPrevious: true },
        );
        toast("Food removed and meal totals recalculated.");
        await openMealSheet(mealId);
        await renderRoute();
        return;
    }
    if (action === "cook-tab") {
        const tab = button.dataset.tab || "timeline";
        dialog.querySelectorAll('[data-action="cook-tab"]').forEach((peer) => {
            const active = peer.dataset.tab === tab;
            peer.classList.toggle("is-active", active);
            peer.setAttribute("aria-selected", String(active));
        });
        dialog.querySelectorAll("[data-cook-pane]").forEach((pane) => {
            pane.hidden = pane.dataset.cookPane !== tab;
        });
        return;
    }
    if (action === "composer-tab") {
        const tab = button.dataset.tab || "find";
        dialog
            .querySelectorAll('[data-action="composer-tab"]')
            .forEach((peer) => {
                const active = peer.dataset.tab === tab;
                peer.classList.toggle("is-active", active);
                peer.setAttribute("aria-selected", String(active));
            });
        dialog.querySelectorAll("[data-composer-pane]").forEach((pane) => {
            pane.hidden = pane.dataset.composerPane !== tab;
        });
        return;
    }
    if (action === "edit-water") {
        openWaterEditor(button.dataset.id);
        return;
    }
    if (action === "delete-water" || action === "delete-weight") {
        // S6 slice 7: deleting a water/weight entry is the Insights
        // surface's destructive action (the same rows also render on
        // Today), so it follows slice 1's inline-confirmation pattern
        // instead of the native window.confirm() — the native dialog
        // silently no-ops wherever it is dismissed or never answered
        // (automated browsers, WebViews without a JS-dialog handler).
        // The first click swaps the row's action group in place to a
        // themed confirmation; only the confirm click sends the DELETE.
        const kind = action === "delete-water" ? "water" : "weight";
        const row = button.closest(".food-row");
        const actions = button.closest(".auth-actions");
        if (!row || !actions || actions.dataset.confirmPending) return;
        actions.dataset.confirmPending = "true";
        actions.style.display = "none";
        // The confirmation is a full-width box directly under the row
        // (the Groceries pattern): inside the row's narrow action
        // column it squeezed and overlapped the entry text — caught
        // by this slice's first capture pass.
        const box = document.createElement("div");
        box.className = "vital-inline-confirm";
        box.innerHTML = `<p class="vital-confirm-note" role="alert">Permanently delete this ${kind} entry?</p><button class="button button-primary vital-confirm-danger" type="button" data-action="confirm-delete-${kind}" data-id="${escapeHtml(button.dataset.id)}">Yes, delete entry</button><button class="button button-secondary" type="button" data-action="dismiss-delete-vital">Keep entry</button>`;
        row.after(box);
        box.querySelector(`[data-action="confirm-delete-${kind}"]`)?.focus();
        return;
    }
    if (action === "dismiss-delete-vital") {
        // Remove the confirmation box and restore the row's action
        // group exactly (it was only hidden); nothing was sent.
        const box = button.closest(".vital-inline-confirm");
        const row = box?.previousElementSibling;
        const actions = row?.querySelector(".auth-actions");
        if (actions) {
            delete actions.dataset.confirmPending;
            actions.style.display = "";
            actions.querySelector('[data-action^="delete-"]')?.focus();
        }
        box?.remove();
        return;
    }
    if (action === "confirm-delete-water") {
        button.disabled = true;
        await api(`/api/app/water/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            keepPrevious: true,
        });
        if (dialog.open) closeAppDialog();
        toast("Water entry deleted.");
        return renderRoute();
    }
    if (action === "confirm-delete-weight") {
        button.disabled = true;
        await api(`/api/app/weight/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            keepPrevious: true,
        });
        if (dialog.open) closeAppDialog();
        toast("Weight entry deleted.");
        return renderRoute();
    }
    if (action === "outlier-remove-entry") {
        // C1: the ONLY destructive path out of the soft prompt, and
        // only on this explicit tap — the prompt itself never removes.
        button.disabled = true;
        const kind = button.dataset.kind === "weight" ? "weight" : "water";
        await api(`/api/app/${kind}/${encodeURIComponent(button.dataset.id)}`, {
            method: "DELETE",
            keepPrevious: true,
        });
        if (dialog.open) closeAppDialog();
        toast(
            kind === "water" ? "Water entry removed." : "Weight entry removed.",
        );
        return renderRoute();
    }
    if (action === "edit-weight") {
        openWeightEditor(button.dataset.id);
        return;
    }
    if (action === "water-preset") {
        // One tap logs the whole bottle (see waterBottlePresets):
        // post the chip's converted ml, close, refresh, and confirm
        // with the action toast — Undo deletes the entry just made.
        // The chip owns one idempotency key: a failed POST re-enables
        // the chip and the retry reuses the key, so the server
        // deduplicates instead of logging the bottle twice.
        button.disabled = true;
        const amountMl = Number(button.dataset.ml);
        const idempotencyKey = (button.dataset.idempotencyKey ||=
            createIdempotencyKey());
        let result;
        try {
            result = await api("/api/app/water", {
                method: "POST",
                body: JSON.stringify({
                    amount_ml: amountMl,
                    idempotency_key: idempotencyKey,
                }),
                keepPrevious: true,
            });
        } catch (error) {
            button.disabled = false;
            throw error;
        }
        if (dialog.open) closeAppDialog();
        await renderRoute();
        const entryId = result?.entry?.id;
        toastAction(
            `Water added — ${button.dataset.ozLabel} oz (${number(amountMl)} ml).`,
            "Undo",
            async () => {
                if (!entryId) return;
                try {
                    await api(`/api/app/water/${encodeURIComponent(entryId)}`, {
                        method: "DELETE",
                        keepPrevious: true,
                    });
                    toast("Water entry deleted.");
                } catch (error) {
                    toast(error.message || "Undo failed", "error");
                }
                await renderRoute();
            },
        );
        return;
    }
    if (action === "add-water") {
        openDialog("Add water", addWaterDialogMarkup());
        const waterForm = document.getElementById("water-form");
        if (waterForm) {
            waterForm.dataset.idempotencyKey = createIdempotencyKey();
        }
        return;
    }
    if (action === "add-weight") {
        const preferredWeightUnit = savedWeightUnit(
            state.bootstrap.profile?.preferred_weight_unit,
        );
        openDialog(
            "Add weight",
            `<form id="weight-form" class="auth-form" data-idempotency-key="${escapeHtml(createIdempotencyKey())}"><label class="field"><span>Weight</span><input name="weight" type="number" min="1" step="0.1" required /></label><label class="field"><span>Unit</span><select name="unit" required><option value="" disabled ${preferredWeightUnit ? "" : "selected"}>Select unit</option><option value="lb" ${preferredWeightUnit === "lb" ? "selected" : ""}>lb</option><option value="kg" ${preferredWeightUnit === "kg" ? "selected" : ""}>kg</option></select></label><label class="field"><span>Notes</span><input name="notes" placeholder="Optional" /></label><button class="button button-primary" type="submit">Add weight</button></form>`,
        );
        return;
    }
    if (action === "billing-checkout") {
        const data = await api("/billing/checkout", {
            method: "POST",
            body: JSON.stringify({ returnTo: "/app/settings/billing" }),
            keepPrevious: true,
        });
        location.href = data.url;
        return;
    }
    if (action === "billing-portal") {
        const data = await api("/billing/portal", {
            method: "POST",
            body: "{}",
            keepPrevious: true,
        });
        location.href = data.url;
        return;
    }
    if (action === "logout") {
        mealComposer.idempotencyKey = null;
        clearMealComposerDraft();
        clearMealDraftReviewEdits();
        await api("/account/logout", {
            method: "POST",
            body: "{}",
            keepPrevious: true,
        });
        location.href = "/";
        return;
    }
    if (action === "add-grocery") {
        return openGroceryAdd(button.dataset.scope);
    }
    if (action === "edit-grocery") {
        const list = document.querySelector(
            `[data-grocery-scope="${CSS.escape(button.dataset.scope)}"]`,
        );
        const item = list?.querySelector(
            `[data-grocery-item-id="${CSS.escape(button.dataset.id)}"]`,
        );
        if (!item) throw new Error("Grocery item is no longer visible");
        openGroceryEdit(
            {
                grocery_item_id: button.dataset.id,
                version: Number(button.dataset.version),
                name: item.querySelector(".grocery-item-main strong")
                    ?.textContent,
                quantity:
                    item.dataset.quantity === ""
                        ? null
                        : Number(item.dataset.quantity),
                unit: item.dataset.unit || null,
                note: item.dataset.note || null,
            },
            button.dataset.scope,
        );
        return;
    }
    if (action === "remove-grocery") {
        // S6 slice 6: removing an item follows slice 1's inline
        // confirmation pattern instead of the native window.confirm()
        // (see showGroceryInlineConfirm). The first click only asks,
        // in place after the item's row; nothing is sent yet.
        const row = button.closest(".grocery-item-row");
        const name =
            row?.querySelector(".grocery-item-main strong")?.textContent ||
            "this item";
        showGroceryInlineConfirm(button, row, {
            note: `Remove ${name} from the list?`,
            confirmLabel: "Yes, remove item",
            confirmAction: "confirm-remove-grocery",
            confirmAttrs: {
                id: button.dataset.id,
                version: button.dataset.version,
                scope: button.dataset.scope,
            },
            dismissLabel: "Keep item",
        });
        return;
    }
    if (action === "dismiss-grocery-confirm") {
        dismissGroceryInlineConfirm(button);
        return;
    }
    if (action === "confirm-remove-grocery") {
        button.disabled = true;
        await api(
            `/api/app/groceries/items/${encodeURIComponent(button.dataset.id)}`,
            {
                method: "DELETE",
                body: JSON.stringify({
                    scope: button.dataset.scope,
                    expected_version: Number(button.dataset.version),
                }),
                keepPrevious: true,
            },
        );
        toast("Grocery item removed.");
        return renderRoute();
    }
    if (action === "pantry-ran-out") {
        // "Already have it": one tap settles it — the Pantry item is
        // marked finished through the Pantry page's own reconcile
        // call (consume_all), so it leaves the Pantry, and the item
        // stays on this list. Flags for that Pantry item come off in
        // place; no re-render and no second question.
        button.disabled = true;
        const pantryItemId = button.dataset.pantryItemId;
        await api("/api/app/pantry/reconcile", {
            method: "POST",
            body: JSON.stringify({
                scope: button.dataset.scope,
                source_type: "correction",
                idempotency_key: `web-grocery-ran-out:${crypto.randomUUID()}`,
                operations: [
                    { action: "consume_all", inventory_item_id: pantryItemId },
                ],
            }),
            keepPrevious: true,
        });
        const prompt = button.closest(".grocery-pantry-prompt");
        const view = prompt?.closest(".groceries-view") ?? document;
        for (const badge of view.querySelectorAll(
            `.pantry-flag[data-pantry-item-id="${CSS.escape(pantryItemId)}"]`,
        )) {
            badge.remove();
        }
        prompt?.remove();
        return;
    }
    if (action === "pantry-still-have") {
        // The Pantry stands as-is and the flag stays on the item as
        // information; the prompt itself is done for this session.
        button.closest(".grocery-pantry-prompt")?.remove();
        return;
    }
    if (action === "toggle-grocery-by-name") {
        // UX fix wave F11: tapping the item's name toggles purchase
        // exactly like its checkbox — routed through the checkbox's
        // own click so there is one toggle path. A disabled checkbox
        // (read-only list) makes this a no-op.
        const input = button
            .closest(".grocery-item-row")
            ?.querySelector(".grocery-check-input");
        if (input && !input.disabled) input.click();
        return;
    }
    if (action === "toggle-grocery-purchased") {
        const purchased = Boolean(button.checked);
        let result;
        try {
            result = await api(
                `/api/app/groceries/items/${encodeURIComponent(button.dataset.id)}/purchased`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        scope: button.dataset.scope,
                        purchased,
                        expected_version: Number(button.dataset.version),
                    }),
                    keepPrevious: true,
                },
            );
        } catch (error) {
            button.checked = !purchased;
            throw error;
        }
        toast(purchased ? "Marked purchased." : "Restored to the list.");
        // Grocery fix G1: sync the row, counts and Clear-purchased in
        // place — no renderRoute(), so the list never flickers or
        // loses its scroll position mid-shop.
        syncGroceryPurchasedInPlace(button, result?.grocery_item, purchased);
        return;
    }
    if (action === "clear-purchased") {
        // S6 slice 6: clearing purchased items is this surface's other
        // destructive flow — same inline pattern as remove (above).
        // The confirmation row takes its place under the list title;
        // only the confirm click posts the clear.
        const section = button.closest(".grocery-list");
        const title = section?.querySelector(".panel-title");
        const count = Number(button.dataset.count || 0);
        showGroceryInlineConfirm(button, title, {
            note: `Remove all ${count} purchased item${count === 1 ? "" : "s"} from this list?`,
            confirmLabel: "Yes, clear purchased",
            confirmAction: "confirm-clear-purchased",
            confirmAttrs: { scope: button.dataset.scope },
            dismissLabel: "Keep purchased",
        });
        return;
    }
    if (action === "confirm-clear-purchased") {
        button.disabled = true;
        const result = await api("/api/app/groceries/clear-purchased", {
            method: "POST",
            body: JSON.stringify({ scope: button.dataset.scope }),
            keepPrevious: true,
        });
        toast(
            `${number(result.clearedCount)} purchased item${result.clearedCount === 1 ? "" : "s"} cleared.`,
        );
        return renderRoute();
    }
    if (action === "shopping-mode") {
        // Grocery fix G2: the mode is a session-level preference —
        // flipping it records the choice, and the re-render swaps the
        // button to its Exit label plus the caption that says what
        // the mode does (renderRoute reapplies the chrome class).
        state.shoppingMode = !state.shoppingMode;
        writeShoppingModePreference(state.shoppingMode);
        return renderRoute();
    }
}

document.addEventListener("click", async (event) => {
    const link = event.target.closest("a[href^='/app']");
    if (
        link &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        link.target !== "_blank"
    ) {
        event.preventDefault();
        // Cross-work slice 5: the shortfall dot on the Groceries tab
        // opens the rundown instead of navigating (authority §9 — the
        // indicator itself is the tap target).
        if (event.target.closest(".nav-shortfall-dot")) {
            openShortfallDialog();
            return;
        }
        navigate(link.getAttribute("href"));
        return;
    }
    // UX fix wave F3: the whole meal card is the View-details tap
    // target (Michael's ruling) — a tap anywhere on the card that did
    // not land on an interactive element (the card's own buttons,
    // links, form controls, summaries, or an open inline confirmation)
    // opens the meal's details. The buttons keep their own handlers
    // via the [data-action] delegation below, and their taps never
    // reach this branch, so nothing double-triggers.
    const mealCardEl = event.target.closest(".meal-card[data-meal-id]");
    if (
        mealCardEl &&
        !event.target.closest(
            "button, a, input, select, textarea, summary, details, .plan-inline-confirm, .vital-inline-confirm",
        )
    ) {
        try {
            await openMealDetails(mealCardEl.dataset.mealId);
        } catch (error) {
            toast(error.message || "Could not load meal", "error");
        }
        return;
    }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    try {
        await handleAction(button);
    } catch (error) {
        toast(error.message || "Action failed", "error");
    }
});

/** Finding 1: a user's own keystroke in a draft item's nutrient or
 * gram-weight field marks that field hand-edited, so neither the
 * live quantity rescale nor the payload rescale overwrites it.
 * Programmatic value writes never fire `input`, so portion-picker
 * and live-rescale writes stay unmarked. */
function markDraftNutrientUserEdited(target) {
    if (!target?.closest?.("#meal-draft-review")) return;
    if (!target.matches?.("[data-draft-field]")) return;
    if (!target.closest("[data-draft-item-index]")) return;
    const fieldName = target.dataset?.draftField;
    if (
        draftNutrientFields.includes(fieldName) ||
        fieldName === "gram_weight"
    ) {
        target.dataset.draftEdited = "1";
    }
}

/** Photo-flow P4: any edit inside the draft review marks its owner
 * dirty and refreshes the save bar in place (no re-render). */
function markDraftFieldDirty(target) {
    if (!target?.closest?.("#meal-draft-review")) return;
    if (!target.matches?.("[data-draft-field]")) return;
    const itemEditor = target.closest("[data-draft-item-index]");
    if (itemEditor) {
        const index = Number(itemEditor.dataset.draftItemIndex);
        const record = mealDraftReview.draft?.items?.[index];
        mealDraftReview.dirtyItems.add(draftItemKey(record, index));
        mealDraftReview.savedMessage = null;
        refreshDraftSaveBar();
        return;
    }
    if (target.closest("[data-draft-details]")) {
        mealDraftReview.detailsDirty = true;
        mealDraftReview.savedMessage = null;
        refreshDraftSaveBar();
    }
}

document.addEventListener("change", async (event) => {
    markDraftFieldDirty(event.target);
    const target = event.target;
    if (
        target?.closest?.("#water-form") &&
        (target.name === "amount" || target.name === "unit")
    ) {
        // Bottle presets: switching the unit shows/hides the hint.
        updateWaterConvertHint(target.closest("form"));
        return;
    }
    if (target?.matches?.('#duplicate-meal-form [name="target_date"]')) {
        // Keep the quick-pick selected state truthful when the date is
        // typed or picked directly: a choice is highlighted only when
        // the field actually holds its date.
        const form = target.closest("form");
        form?.querySelectorAll('[data-action="duplicate-day-choice"]').forEach(
            (peer) =>
                peer.classList.toggle(
                    "is-selected",
                    peer.dataset.date === target.value,
                ),
        );
        return;
    }
    if (target?.id === "recipe-sort") {
        // Slice 2: persist the sort as session view state and
        // re-render the card list in the new order.
        state.recipeSort = target.value;
        writeRecipeSortPreference(target.value);
        refreshRecipeGrid();
        return;
    }
    if (target?.matches?.(".cook-mode-check")) {
        // Recipe experience R2: a checklist toggle persists the full
        // checked arrays for that kind on the dish, server-side.
        const panel = target.closest("[data-cook-mode]");
        if (!panel) return;
        const kind = target.dataset.kind;
        const boxes = [
            ...panel.querySelectorAll(`.cook-mode-check[data-kind="${kind}"]`),
        ];
        const checked = boxes
            .filter((box) => box.checked)
            .map((box) => Number(box.dataset.index));
        const body =
            kind === "ingredients"
                ? { checked_ingredients: checked }
                : { checked_steps: checked };
        try {
            await api(
                `/api/app/cooks/${encodeURIComponent(target.dataset.cookId)}/dishes/${encodeURIComponent(target.dataset.dishId)}/progress`,
                {
                    method: "PATCH",
                    body: JSON.stringify(body),
                    keepPrevious: true,
                },
            );
            const allStepsDone = refreshCookModePanel(panel);
            if (allStepsDone) {
                // Render the finish block (Log recipe / Finish cook)
                // from the authoritative cook record.
                await openCook(target.dataset.cookId);
            }
        } catch (error) {
            target.checked = !target.checked;
            refreshCookModePanel(panel);
            toast(error.message || "That check couldn't be saved.", "error");
        }
        return;
    }
    if (target?.matches?.('#guided-plan-form select[name="scope"]')) {
        try {
            const form = target.closest("form");
            const context = await api(
                `/api/app/guidance/context?scope=${target.value}&start=${form.dataset.start}&end=${form.dataset.end}`,
                { keepPrevious: true },
            );
            state.guided.context = context;
            state.guided.scope = target.value;
            const options = `<option value="">Skip this day</option>${(context.saved_recipes || []).map((recipe) => `<option value="${escapeHtml(`${recipe.id}|${recipe.recipe_revision_id}`)}">${escapeHtml(recipe.name)}</option>`).join("")}`;
            form.querySelectorAll('[name="recipe_choice"]').forEach(
                (select) => {
                    select.innerHTML = options;
                },
            );
        } catch (error) {
            toast(
                error.message || "That planning scope is unavailable.",
                "error",
            );
        }
    }
    if (target?.matches?.('.guided-draft-item select[name="source_type"]')) {
        const row = target.closest(".guided-draft-item");
        const recipeText = row?.querySelector('[name="generated_recipe"]');
        const savedChoice = row?.querySelector('[name="recipe_choice"]');
        if (recipeText) recipeText.disabled = target.value !== "generated";
        if (savedChoice) savedChoice.disabled = target.value !== "saved";
    }
});

document.addEventListener("input", (event) => {
    markDraftFieldDirty(event.target);
    markDraftNutrientUserEdited(event.target);
    if (
        event.target.closest?.("#meal-draft-review") &&
        event.target.matches?.("[data-draft-field]")
    ) {
        updateDraftTotalsLive();
    }
    if (
        event.target.closest?.("#water-form") &&
        (event.target.name === "amount" || event.target.name === "unit")
    ) {
        // Bottle presets: the stored-ml hint tracks the typed amount.
        updateWaterConvertHint(event.target.closest("form"));
    }
    if (event.target.id === "meal-food-search") {
        window.clearTimeout(mealComposer.searchTimer);
        mealComposer.searchTimer = window.setTimeout(
            () => searchMealFoods(event.target.value),
            240,
        );
    }
    if (event.target.id === "meal-sheet-food-search") {
        window.clearTimeout(mealSheet.searchTimer);
        mealSheet.searchTimer = window.setTimeout(
            () => searchMealSheetFoods(event.target.value),
            240,
        );
    }
    if (event.target.matches?.("[data-meal-sheet-qty]")) {
        rescaleMealSheetItemForm(
            event.target.closest("[data-meal-sheet-item-form]"),
            event.target.value,
        );
    }
    if (event.target.matches?.("[data-sheet-nutrient]")) {
        event.target.dataset.userEdited = "true";
    }
    if (
        event.target.closest?.("#meal-form") &&
        event.target.matches?.("[data-composer-field]")
    ) {
        // C6: the strip is a RUNNING total — quantity and nutrient
        // edits move it on the keystroke, not only on re-render.
        // Sync + strip update only; the rows are not re-rendered, so
        // focus and caret stay put.
        syncMealComposerFromDom();
        updateMealComposerStrip();
        persistMealComposerState();
        syncMealComposerClearButton();
        // Custom-portion rows: the row's own macro line follows the
        // gram-weight edit in place too (no re-render, focus kept).
        const composerRow = event.target.closest("[data-composer-index]");
        if (composerRow) {
            const item =
                mealComposer.items[Number(composerRow.dataset.composerIndex)];
            if (item?.kind === "food" && item.customPortion) {
                const macrosEl = composerRow.querySelector(
                    ".meal-composer-macros",
                );
                if (macrosEl) {
                    macrosEl.innerHTML = foodMacroLine(
                        item.food,
                        item.portionId,
                        item,
                    );
                }
            }
        }
    }
    if (
        event.target.closest?.("#meal-form") &&
        event.target.matches?.('textarea[name="notes"]')
    ) {
        persistMealComposerState();
        syncMealComposerClearButton();
    }
    if (event.target.id === "meal-draft-food-search") {
        window.clearTimeout(mealDraftReview.searchTimer);
        mealDraftReview.searchTimer = window.setTimeout(
            () => searchDraftFoods(event.target.value),
            240,
        );
    }
    if (event.target.id === "recipe-food-search") {
        window.clearTimeout(recipeComposer.searchTimer);
        recipeComposer.searchTimer = window.setTimeout(
            () => searchRecipeFoods(event.target.value),
            240,
        );
    }
    if (event.target.id === "food-filter") {
        const value = event.target.value.toLowerCase();
        document.querySelectorAll("[data-food-label]").forEach((row) => {
            row.hidden = !row.dataset.foodLabel.includes(value);
        });
    }
    if (
        event.target.name === "from_pantry" &&
        event.target.closest?.("#recipe-log-form")
    ) {
        // Cross-work §4: servings cooked only exist while the meal
        // is drawn from the pantry.
        const cookedField = event.target
            .closest("form")
            ?.querySelector("[data-cooked-field]");
        if (cookedField) cookedField.hidden = !event.target.checked;
    }
    if (event.target.id === "recipe-filter") {
        // Slice 2: the query is view state and the grid re-renders
        // from it, so search always composes with the active sort
        // (the old hide/show pass froze whatever order the DOM had).
        state.recipeQuery = event.target.value;
        refreshRecipeGrid();
    }
});

// Composer wave C5 (approved 2026-11-11): the composer carries no
// name field — the meal type is the category, and a real title is
// earned by saving the meal as a recipe. The stored description is
// derived the way mealDisplayName already names placeholder meals:
// the first food, plus how many more; the meal type when the meal
// has no named food yet.
function composerMealDescription(form) {
    const first = mealComposer.items[0];
    const firstName =
        first?.kind === "food"
            ? first.food.name || foodTitle(first.food)
            : first?.name;
    if (firstName) {
        const extra = mealComposer.items.length - 1;
        return extra > 0 ? `${firstName} + ${extra} more` : firstName;
    }
    const typeLabel = form
        ?.querySelector('select[name="meal_type"]')
        ?.selectedOptions?.[0]?.textContent?.trim();
    return typeLabel || "Meal";
}

function mealComposerPayload() {
    syncMealComposerFromDom();
    const merged = [];
    for (const item of mealComposer.items) {
        mergeMealComposerItem(merged, { ...item });
    }
    return merged.map((item) => {
        if (item.kind === "food" && item.customPortion) {
            // Custom portion… escape (W2 logging math Finding 2):
            // route through the candidate/saved-food identity with
            // the free-text label and gram weight so the server
            // rescales the verified portion authoritatively — the
            // old supplied-item shape recorded the gram weight but
            // never scaled the nutrients.
            const customGrams = Number(item.customGramWeight);
            const validGrams =
                Number.isFinite(customGrams) && customGrams > 0
                    ? customGrams
                    : undefined;
            if (item.candidateId || item.savedFoodId) {
                return {
                    candidate_id: item.candidateId,
                    saved_food_id: item.savedFoodId,
                    portion_id: item.portionId,
                    quantity: item.quantity,
                    portion_label: item.portionLabel || undefined,
                    gram_weight: validGrams,
                };
            }
            // Defensive fallback: a food item with no server identity
            // keeps the supplied shape, with nutrients scaled by the
            // same custom-portion rule the preview uses.
            return {
                name: foodTitle(item.food),
                quantity: item.quantity,
                portion_label: item.portionLabel || undefined,
                gram_weight: validGrams,
                nutrients:
                    composerCustomPortionNutrients(
                        item.food,
                        item.portionId,
                        item.customGramWeight,
                    ).nutrients || {},
                source_type: item.food.provider,
                provider: item.food.provider,
                provider_food_id: item.food.provider_food_id,
                source_snapshot: {
                    resolution_layer: "food_search_custom_portion",
                    candidate_id: item.candidateId,
                    selected_portion_id: item.portionId,
                },
            };
        }
        return item.kind === "food"
            ? {
                  candidate_id: item.candidateId,
                  saved_food_id: item.savedFoodId,
                  portion_id: item.portionId,
                  quantity: item.quantity,
              }
            : {
                  name: item.name,
                  quantity: item.quantity,
                  portion_label: item.portionLabel,
                  nutrients: item.nutrients,
                  source_type: item.sourceType || "user_supplied",
                  provider: item.provider,
                  provider_food_id: item.providerFoodId,
                  source_snapshot: item.sourceSnapshot,
              };
    });
}

async function saveGuidancePreferences(form) {
    try {
        const arrayKeys = [
            "allergies",
            "excluded_ingredients",
            "disliked_ingredients",
            "liked_ingredients",
            "cuisines",
            "flavors",
            "equipment",
            "preferred_methods",
            "avoided_methods",
        ];
        const preferences = {
            objective: form.elements.objective.value,
            suggestions_enabled: form.elements.suggestions_enabled.checked,
            ...Object.fromEntries(
                arrayKeys.map((key) => [
                    key,
                    csvList(form.elements[key].value),
                ]),
            ),
            difficulty: form.elements.difficulty.value,
            max_prep_minutes:
                form.elements.max_prep_minutes.value === ""
                    ? null
                    : Number(form.elements.max_prep_minutes.value),
            max_total_minutes:
                form.elements.max_total_minutes.value === ""
                    ? null
                    : Number(form.elements.max_total_minutes.value),
            servings: Number(form.elements.servings.value),
            allow_repeats: form.elements.allow_repeats.checked,
            repeat_window_days: Number(form.elements.repeat_window_days.value),
        };
        const result = await api("/api/app/guidance/preferences", {
            method: "PUT",
            body: JSON.stringify({
                preferences,
                expected_version: Number(form.dataset.version),
                confirm: true,
            }),
            keepPrevious: true,
        });
        closeAppDialog();
        state.guided.context = null;
        toast(
            `Guidance preferences saved (version ${result.preferences.version}).`,
        );
    } catch (error) {
        toast(error.message || "Preferences could not be saved.", "error");
    }
}

document.addEventListener("submit", async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === "chat-form") {
        event.preventDefault();
        await sendChatFromForm(form);
        return;
    }
    if (form.id === "guidance-preferences-form") {
        event.preventDefault();
        // S6 slice 3: the native confirm() is replaced by the same
        // inline confirmation as the other Meal Plan flows — the
        // first submit only asks, in place; the inline confirm button
        // (data-action="guidance-preferences-confirm") saves.
        if (form.querySelector(".plan-inline-confirm")) return;
        const submitButton = form.querySelector('button[type="submit"]');
        showInlineConfirm(submitButton, {
            note: "Save these guidance preferences?",
            confirmLabel: "Yes, save preferences",
            confirmAction: "guidance-preferences-confirm",
            dismissLabel: "Keep editing",
        });
        return;
    }
    if (form.id === "guided-plan-form") {
        event.preventDefault();
        try {
            const items = selectedGuidedSavedItems(form);
            if (!items.length) {
                toast(
                    "Choose at least one saved recipe, or request AI proposals.",
                    "error",
                );
                return;
            }
            await createGuidedDraftFromForm(form, "saved_only", items);
        } catch (error) {
            toast(
                error.message || "The plan draft could not be created.",
                "error",
            );
        }
        return;
    }
    if (form.id === "guided-plan-edit-form") {
        event.preventDefault();
        try {
            const draft = state.guided.draft;
            if (!draft) throw new Error("Plan draft is no longer available.");
            const items = [...form.querySelectorAll(".guided-draft-item")].map(
                (row) => {
                    const position = Number(row.dataset.guidedItem);
                    const existing = draft.items.find(
                        (item) => item.position === position,
                    );
                    if (!existing)
                        throw new Error(
                            "Plan draft item is no longer available.",
                        );
                    const sourceType =
                        row.querySelector('[name="source_type"]')?.value ||
                        (existing.source_type === "generated"
                            ? "generated"
                            : "saved");
                    const common = {
                        date: existing.date,
                        meal_slot: existing.meal_slot,
                        servings: existing.servings,
                        note: existing.note || undefined,
                    };
                    if (sourceType === "generated") {
                        return {
                            ...common,
                            generated_recipe: JSON.parse(
                                row.querySelector('[name="generated_recipe"]')
                                    ?.value || "{}",
                            ),
                        };
                    }
                    const [recipe_id, recipe_revision_id] = String(
                        row.querySelector('[name="recipe_choice"]')?.value ||
                            "",
                    ).split("|");
                    if (!recipe_id || !recipe_revision_id)
                        throw new Error(
                            "Choose a saved recipe for each saved-recipe item.",
                        );
                    return { ...common, recipe_id, recipe_revision_id };
                },
            );
            const updated = await api(
                `/api/app/planning/drafts/${encodeURIComponent(draft.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        expected_version: Number(form.dataset.version),
                        items,
                        preferences_override: draft.preferences_override,
                    }),
                    keepPrevious: true,
                },
            );
            toast("Plan draft rechecked with the shared nutrition resolver.");
            return renderGuidedDraftReview(updated);
        } catch (error) {
            toast(
                error.message || "The plan draft could not be updated.",
                "error",
            );
            return;
        }
    }
    if (
        [
            "settings-profile-form",
            "settings-goals-form",
            "goals-intake-form",
            "unified-food-preferences-form",
            "household-create-form",
            "household-invite-form",
        ].includes(form.id)
    ) {
        event.preventDefault();
        try {
            await handleAccountSubmit(form, accountContext());
        } catch (error) {
            toast(error.message || "Save failed", "error");
        }
        return;
    }
    if (form.id === "recipe-import-url-form") {
        event.preventDefault();
        const submit = form.querySelector("button[type='submit']");
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        submit.textContent = "Checking recipe page…";
        startRecipeImportProgress();
        const controller = new AbortController();
        recipeImport.controller = controller;
        try {
            const values = Object.fromEntries(new FormData(form));
            const data = await api("/api/app/recipes/import-preview", {
                method: "POST",
                body: JSON.stringify({ url: String(values.url || "").trim() }),
                keepPrevious: true,
                signal: controller.signal,
            });
            openRecipeImportReview(data.draft);
        } catch (error) {
            if (error?.name === "AbortError") return;
            setRecipeImportProgressError(
                error.message || "Try another public recipe URL.",
            );
            toast(
                error.message || "The recipe URL could not be imported.",
                "error",
            );
        } finally {
            if (recipeImport.controller === controller)
                recipeImport.controller = null;
            if (submit.isConnected) {
                submit.disabled = false;
                submit.removeAttribute("aria-busy");
                submit.textContent = "Check recipe page";
            }
        }
        return;
    }
    if (form.id === "web-import-file-form") {
        event.preventDefault();
        const submit = form.querySelector("button[type='submit']");
        const file = form.elements.file?.files?.[0];
        if (!file) {
            toast("Choose a CSV file first.", "error");
            return;
        }
        submit.disabled = true;
        try {
            const data = await api("/api/app/import/parse", {
                method: "POST",
                body: new FormData(form),
                keepPrevious: true,
            });
            webMealImport.fileName = data.fileName || file.name;
            webMealImport.table = data.table;
            webMealImport.warnings = data.table?.warnings || [];
            webImportAutoMap();
            openDialog("Map meal history", webImportMappingView());
        } catch (error) {
            toast(error.message || "The file could not be parsed.", "error");
        } finally {
            submit.disabled = false;
        }
        return;
    }
    if (form.id === "web-import-map-form") {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        for (const field of webImportFields) {
            const value = values[field.key];
            if (value !== undefined)
                webMealImport.mapping[field.key] = Number(value);
        }
        webMealImport.dateFormat = values.date_format || "iso";
        webMealImport.energyUnit = values.energy_unit || "kcal";
        webMealImport.sourceApp = String(values.source_app || "").trim();
        const submit = form.querySelector("button[type='submit']");
        submit.disabled = true;
        try {
            await previewWebMealImport();
        } catch (error) {
            toast(
                error.message || "The import preview could not be created.",
                "error",
            );
        } finally {
            submit.disabled = false;
        }
        return;
    }
    if (form.id === "meal-history-search-form") {
        event.preventDefault();
        state.mealHistoryQuery = String(
            form.elements.query?.value || "",
        ).trim();
        if (state.mealHistoryQuery) state.mealHistoryDays = 365;
        await renderLog();
        return;
    }
    if (form.id === "cook-search-form") {
        event.preventDefault();
        state.cookQuery = String(form.elements.query?.value || "").trim();
        state.cookFilters = {
            dish: String(form.elements.dish?.value || "").trim(),
            method: String(form.elements.method?.value || "").trim(),
            flavor: String(form.elements.flavor?.value || "").trim(),
            dateFrom: String(form.elements.date_from?.value || "").trim(),
            dateTo: String(form.elements.date_to?.value || "").trim(),
            status: ["all", "active", "finished"].includes(
                form.elements.status?.value,
            )
                ? form.elements.status.value
                : "all",
        };
        await renderCooks();
        return;
    }
    if (form.id === "saved-food-search-form") {
        event.preventDefault();
        try {
            await searchSavedFoodCandidates();
        } catch (error) {
            toast(error.message || "Food search failed", "error");
        }
        return;
    }
    if (form.matches("[data-meal-sheet-search-form]")) {
        event.preventDefault();
        const query = new FormData(form).get("query");
        await searchMealSheetFoods(String(query || ""));
        return;
    }
    if (form.matches("[data-meal-sheet-item-form]")) {
        event.preventDefault();
        const mealId = form.dataset.mealId || "";
        const itemId = form.dataset.itemId || "";
        const values = Object.fromEntries(new FormData(form));
        const nutrients = {};
        for (const [field] of MEAL_SHEET_ALL_NUTRIENTS) {
            const input = form.elements.namedItem(field);
            if (
                input instanceof HTMLInputElement &&
                input.value !== "" &&
                input.value !== input.dataset.original
            ) {
                nutrients[field] = input.value;
            }
        }
        const nameInput = form.elements.namedItem("name");
        const body = {
            ...(nameInput instanceof HTMLInputElement &&
            nameInput.value !== nameInput.dataset.original
                ? { name: nameInput.value }
                : {}),
            ...(values.quantity !== "" ? { quantity: values.quantity } : {}),
            ...(values.portion_label !== ""
                ? { portion_label: values.portion_label }
                : {}),
            ...(Object.keys(nutrients).length ? { nutrients } : {}),
        };
        const submit = form.querySelector("button[type='submit']");
        if (submit) submit.disabled = true;
        try {
            await api(
                `/api/app/meals/${encodeURIComponent(mealId)}/items/${encodeURIComponent(itemId)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify(body),
                    keepPrevious: true,
                },
            );
            toast("Food updated and meal totals recalculated.");
            await openMealSheet(mealId);
            await renderRoute();
        } catch (error) {
            toast(error.message || "Could not update food", "error");
        } finally {
            if (submit) submit.disabled = false;
        }
        return;
    }
    if (form.matches("[data-meal-sheet-manual-form]")) {
        event.preventDefault();
        const mealId = form.dataset.mealId || "";
        const values = Object.fromEntries(new FormData(form));
        const nutrients = {};
        for (const [field] of MEAL_SHEET_ALL_NUTRIENTS) {
            if (values[field] !== "") nutrients[field] = values[field];
        }
        const body = {
            name: values.name,
            ...(values.quantity !== "" ? { quantity: values.quantity } : {}),
            ...(values.portion_label !== ""
                ? { portion_label: values.portion_label }
                : {}),
            nutrients,
            source_type: values.source_type || "user_supplied",
            provider:
                values.source_type === "model_estimate"
                    ? "manual_estimate"
                    : "user_correction",
            assumptions:
                values.assumption === "" ? [] : [String(values.assumption)],
            source_snapshot: { resolution_layer: "website_manual_add" },
        };
        const submit = form.querySelector("button[type='submit']");
        if (submit) submit.disabled = true;
        try {
            await api(`/api/app/meals/${encodeURIComponent(mealId)}/items`, {
                method: "POST",
                body: JSON.stringify(body),
                keepPrevious: true,
            });
            toast("Food added and meal totals recalculated.");
            await openMealSheet(mealId);
            await renderRoute();
        } catch (error) {
            toast(error.message || "Could not add food", "error");
        } finally {
            if (submit) submit.disabled = false;
        }
        return;
    }
    if (
        ![
            "edit-meal-form",
            "meal-form",
            "water-form",
            "weight-form",
            "edit-water-form",
            "edit-weight-form",
            "meal-draft-create-form",
            "duplicate-meal-form",
            "preferences-form",
            "goals-form",
            "recipe-create-form",
            "recipe-edit-form",
            "recipe-detail-edit-form",
            "recipe-log-form",
            "planned-log-form",
            "recipe-plan-form",
            "recipe-groceries-form",
            "grocery-add-form",
            "grocery-edit-form",
            "saved-food-form",
            "cook-create-form",
            "cook-update-form",
            "cook-update-strip-form",
            "cook-edit-form",
            "cook-dish-edit-form",
            "cook-event-edit-form",
            "cook-outcome-form",
            "cook-recipe-form",
        ].includes(form.id)
    )
        return;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
        if (form.id === "cook-create-form") {
            const formData = new FormData(form);
            const dishes = [...form.querySelectorAll("[data-cook-dish]")].map(
                (dish) => {
                    const value = (name) =>
                        dish.querySelector(`[name="${name}"]`)?.value?.trim() ||
                        "";
                    const actualIngredients = value("actual_ingredients")
                        .split("\n")
                        .map((name) => name.trim())
                        .filter(Boolean)
                        .map((name) => ({ name }));
                    return {
                        name: value("dish_name"),
                        method: value("method") || null,
                        flavor: value("flavor") || null,
                        ingredient_or_cut: value("ingredient_or_cut") || null,
                        equipment: value("equipment") || null,
                        actual_ingredients: actualIngredients,
                    };
                },
            );
            if (dishes.some((dish) => !dish.name)) {
                throw new Error("Every cook dish needs a name");
            }
            formData.set("dishes", JSON.stringify(dishes));
            for (const field of [
                "dish_name",
                "method",
                "flavor",
                "ingredient_or_cut",
                "equipment",
                "actual_ingredients",
            ]) {
                formData.delete(field);
            }
            formData.set("idempotency_key", crypto.randomUUID());
            const result = await api("/api/app/cooks", {
                method: "POST",
                body: formData,
                keepPrevious: true,
            });
            toast(
                result.mediaFailures?.length
                    ? "Cook created; one or more photos need retry."
                    : "Cook created.",
            );
            closeAppDialog();
            await renderRoute();
            return;
        }
        if (
            form.id === "cook-update-form" ||
            form.id === "cook-update-strip-form"
        ) {
            const formData = new FormData(form);
            formData.set("idempotency_key", crypto.randomUUID());
            const result = await api(
                `/api/app/cooks/${encodeURIComponent(form.dataset.id)}/updates`,
                {
                    method: "POST",
                    body: formData,
                    keepPrevious: true,
                },
            );
            toast(
                result.update?.mediaFailures?.length
                    ? "Update saved; one or more photos need retry."
                    : "Cook update recorded.",
            );
            await openCook(form.dataset.id);
            return;
        }
        if (form.id === "cook-edit-form") {
            await api(`/api/app/cooks/${encodeURIComponent(form.dataset.id)}`, {
                method: "PATCH",
                body: JSON.stringify({
                    title: values.title,
                    cook_date: values.cook_date,
                    status: values.status,
                    notes: values.notes || null,
                    expected_version: Number(form.dataset.version),
                }),
                keepPrevious: true,
            });
            toast("Cook details updated.");
            await openCook(form.dataset.id);
            return;
        }
        if (form.id === "cook-dish-edit-form") {
            const actualIngredients = parseCookIngredientsInput(
                values.actual_ingredients,
            );
            await api(
                `/api/app/cooks/${encodeURIComponent(form.dataset.cookId)}/dishes/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        name: values.name,
                        method: values.method || null,
                        flavor: values.flavor || null,
                        ingredient_or_cut: values.ingredient_or_cut || null,
                        equipment: values.equipment || null,
                        notes: values.notes || null,
                        actual_ingredients: actualIngredients,
                        expected_version: Number(form.dataset.cookVersion),
                    }),
                    keepPrevious: true,
                },
            );
            toast("Cook dish updated.");
            await openCook(form.dataset.cookId);
            return;
        }
        if (form.id === "cook-event-edit-form") {
            const eventBody = {
                event_type: values.event_type,
                event_at: new Date(values.event_at + "Z").toISOString(),
                time_precision: "exact",
                note: values.note || null,
                setpoint_temperature:
                    values.setpoint_temperature === ""
                        ? null
                        : Number(values.setpoint_temperature),
                setpoint_unit:
                    values.setpoint_temperature === ""
                        ? null
                        : values.setpoint_unit,
                ambient_temperature:
                    values.ambient_temperature === ""
                        ? null
                        : Number(values.ambient_temperature),
                ambient_unit:
                    values.ambient_temperature === ""
                        ? null
                        : values.ambient_unit,
                internal_temperature:
                    values.internal_temperature === ""
                        ? null
                        : Number(values.internal_temperature),
                internal_unit:
                    values.internal_temperature === ""
                        ? null
                        : values.internal_unit,
            };
            await api(
                `/api/app/cooks/${encodeURIComponent(form.dataset.cookId)}/events/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        ...eventBody,
                        expected_version: Number(form.dataset.version),
                    }),
                    keepPrevious: true,
                },
            );
            toast("Timeline correction saved.");
            await openCook(form.dataset.cookId);
            return;
        }
        if (form.id === "cook-outcome-form") {
            const characteristics = parseCookCharacteristicsInput(
                values.characteristics,
            );
            await api(
                `/api/app/cooks/${encodeURIComponent(form.dataset.id)}/outcome`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        written_feedback: values.written_feedback || null,
                        overall_assessment:
                            values.overall_assessment === ""
                                ? null
                                : Number(values.overall_assessment),
                        characteristics,
                        worked: values.worked || null,
                        disappointed: values.disappointed || null,
                        next_time_notes: values.next_time_notes || null,
                        is_preferred: form.elements.is_preferred.checked,
                        expected_version: form.dataset.version
                            ? Number(form.dataset.version)
                            : undefined,
                    }),
                    keepPrevious: true,
                },
            );
            toast("Cook result saved.");
            await openCook(form.dataset.id);
            return;
        }
        if (form.id === "cook-recipe-form") {
            let ingredients;
            try {
                ingredients = JSON.parse(values.ingredients_json);
            } catch {
                throw new Error("Ingredients must be valid JSON");
            }
            if (!Array.isArray(ingredients) || !ingredients.length)
                throw new Error("Add at least one actual ingredient");
            const recipe = {
                name: values.name,
                servings: Number(values.servings),
                instructions: String(values.instructions || "")
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean),
                source_type: "user_entered",
                ingredients: ingredients.map((ingredient) => ({
                    ...ingredient,
                    source_type: ingredient.source_type || "user_supplied",
                })),
            };
            const result = await api(
                `/api/app/cooks/${encodeURIComponent(form.dataset.cookId)}/save-recipe`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        dish_id: form.dataset.dishId,
                        recipe,
                        scope: "personal",
                        idempotency_key: crypto.randomUUID(),
                    }),
                    keepPrevious: true,
                },
            );
            toast(
                `Recipe saved at revision ${result.result?.revisionId || "1"}; cook history preserved.`,
            );
            await openCook(form.dataset.cookId);
            return;
        }
        if (form.id === "saved-food-form") {
            const result = await api("/api/app/foods", {
                method: "POST",
                body: JSON.stringify({
                    candidate_id: form.dataset.candidateId,
                    label: values.label,
                    default_portion_id: values.default_portion_id || undefined,
                }),
                keepPrevious: true,
            });
            toast(`Saved ${result.saved_food?.label || "food"} for reuse.`);
            await openSavedFoodsManager();
            return;
        }
        if (form.id === "meal-form") {
            const items = mealComposerPayload();
            // Session key persisted pre-POST for retry dedup.
            const idempotencyKey = (mealComposer.idempotencyKey ||=
                createIdempotencyKey());
            persistMealComposerState();
            const result = await api("/api/app/meals", {
                method: "POST",
                body: JSON.stringify({
                    description: composerMealDescription(form),
                    meal_type: values.meal_type,
                    logged_at: values.logged_at,
                    notes: values.notes || undefined,
                    idempotency_key: idempotencyKey,
                    from_pantry: values.from_pantry === "on",
                    items,
                }),
                keepPrevious: true,
            });
            clearMealComposerDraft();
            mealComposer.items = [];
            mealComposer.mealTypeTouched = false;
            mealComposer.idempotencyKey = null;
            toast(
                result.deduplicated
                    ? "This meal was already logged."
                    : "Meal logged.",
            );
            queueDrawdownSummary(result.drawdown);
        }
        if (form.id === "duplicate-meal-form") {
            // The copy lands at noon UTC on the picked date — the same
            // convention the meal composer uses for a chosen day — via
            // the server's verbatim meal copy (POST /meals/:id/copy):
            // same foods, same portions, original untouched, and no
            // pantry draw-down (that lives in the from-pantry log
            // flow's own confirmation).
            const targetDate = values.target_date;
            const idempotencyKey = (form.dataset.idempotencyKey ||=
                createIdempotencyKey());
            const copied = await api(
                `/api/app/meals/${encodeURIComponent(form.dataset.id)}/copy`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        logged_at: `${targetDate}T12:00:00.000Z`,
                        meal_type: values.meal_type,
                        idempotency_key: idempotencyKey,
                    }),
                    keepPrevious: true,
                },
            );
            toastAction(
                copied?.deduplicated
                    ? `Already duplicated to ${formatDate(targetDate, { weekday: true })}.`
                    : `Duplicated to ${formatDate(targetDate, { weekday: true })}.`,
                "View day",
                () => {
                    state.date = targetDate;
                    navigate("/app");
                },
            );
        }
        if (form.id === "meal-draft-create-form") {
            const result = await api("/api/app/meal-drafts", {
                method: "POST",
                body: JSON.stringify({
                    source_mode: values.source_mode,
                    description: values.description,
                    meal_type: values.meal_type,
                    logged_at: values.logged_at,
                    notes: values.notes || undefined,
                }),
                keepPrevious: true,
            });
            toast("Meal draft started.");
            await openMealDraft(result.draft.id);
        }
        if (form.id === "edit-meal-form") {
            const mealId = form.dataset.id;
            await api(`/api/app/meals/${encodeURIComponent(mealId)}`, {
                method: "PATCH",
                body: JSON.stringify(values),
                keepPrevious: true,
            });
            toast("Meal updated.");
            if (mealSheet.mealId === mealId) {
                await openMealSheet(mealId, { editingMeta: false });
                await renderRoute();
                return;
            }
        }
        if (form.id === "water-form") {
            const idempotencyKey = (form.dataset.idempotencyKey ||=
                createIdempotencyKey());
            const result = await api("/api/app/water", {
                method: "POST",
                body: JSON.stringify({
                    amount_ml: waterFormAmountMl(values.amount, values.unit),
                    notes: values.notes ?? "",
                    idempotency_key: idempotencyKey,
                }),
                keepPrevious: true,
            });
            toast(
                result.deduplicated ? "Water already added." : "Water added.",
            );
            queueOutlierPrompt("water", result);
        }
        if (form.id === "weight-form") {
            const idempotencyKey = (form.dataset.idempotencyKey ||=
                createIdempotencyKey());
            const result = await api("/api/app/weight", {
                method: "POST",
                body: JSON.stringify({
                    ...values,
                    idempotency_key: idempotencyKey,
                }),
                keepPrevious: true,
            });
            toast(
                result.deduplicated ? "Weight already added." : "Weight added.",
            );
            queueOutlierPrompt("weight", result);
        }
        if (form.id === "edit-water-form") {
            await api(`/api/app/water/${encodeURIComponent(form.dataset.id)}`, {
                method: "PATCH",
                body: JSON.stringify({
                    amount_ml: Number(values.amount_ml),
                    notes: values.notes || null,
                }),
                keepPrevious: true,
            });
            toast("Water entry updated.");
        }
        if (form.id === "edit-weight-form") {
            await api(
                `/api/app/weight/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        weight: Number(values.weight),
                        unit: values.unit,
                        notes: values.notes || null,
                    }),
                    keepPrevious: true,
                },
            );
            toast("Weight entry updated.");
        }
        if (form.id === "preferences-form") {
            values.widgets_enabled = form.elements.widgets_enabled.checked;
            values.preferred_weight_unit = values.preferred_weight_unit || null;
            await api("/api/app/preferences", {
                method: "PUT",
                body: JSON.stringify(values),
                keepPrevious: true,
            });
            state.bootstrap = null;
            toast("Preferences saved.");
        }
        if (form.id === "goals-form") {
            if (
                !window.confirm(
                    "Save these nutrition targets? They will be added to your goal history.",
                )
            )
                return;
            await api("/api/app/goals", {
                method: "PUT",
                body: JSON.stringify({
                    ...values,
                    confirm: true,
                    idempotency_key: crypto.randomUUID(),
                }),
                keepPrevious: true,
            });
            toast("Goals saved.");
        }
        if (form.id === "recipe-create-form") {
            // Consolidated create: the "Also add to plan" opt-in
            // rides the same form. Checked, the submit takes the
            // compose path (save + schedule + groceries, one atomic
            // request); unchecked, it is exactly the plain create.
            if (values.add_to_plan === "on") {
                const result = await api("/api/app/recipes/compose", {
                    method: "POST",
                    body: JSON.stringify({
                        scope: values.scope || "personal",
                        planned_date: values.planned_date,
                        meal_slot: values.meal_slot || undefined,
                        planned_servings: Number(values.planned_servings),
                        note: values.note || undefined,
                        grocery_items_needed: recipeGroceryItemsPayload(),
                        idempotency_key: crypto.randomUUID(),
                        recipe: recipePayloadFromForm(values),
                    }),
                    keepPrevious: true,
                });
                const groceryCount = result.result?.grocery?.items?.length || 0;
                toast(
                    `Recipe saved and planned; ${groceryCount} grocery item${groceryCount === 1 ? "" : "s"} added.`,
                );
            } else {
                await api("/api/app/recipes", {
                    method: "POST",
                    body: JSON.stringify({
                        scope: values.scope || "personal",
                        idempotency_key: crypto.randomUUID(),
                        recipe: recipePayloadFromForm(values),
                    }),
                    keepPrevious: true,
                });
                toast(
                    values.source_type === "imported"
                        ? "Imported recipe saved."
                        : "Recipe created.",
                );
            }
            recipeImport.draft = null;
        }
        if (form.id === "recipe-edit-form") {
            await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        expected_version: Number(form.dataset.version),
                        idempotency_key: crypto.randomUUID(),
                        recipe: recipePayloadFromForm(values),
                    }),
                    keepPrevious: true,
                },
            );
            toast("Recipe updated with a new revision.");
        }
        if (form.id === "recipe-detail-edit-form") {
            // Edit in place: the payload is built from the loaded
            // record plus the rows' exposed fields only (never the
            // shared composer sync — see recipeDetailPayload).
            const payload = recipeDetailPayload(values);
            if (!payload.instructions.length) {
                toast(
                    "Add at least one instruction step before saving.",
                    "error",
                );
                return;
            }
            await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        expected_version: Number(form.dataset.version),
                        idempotency_key: crypto.randomUUID(),
                        recipe: payload,
                    }),
                    keepPrevious: true,
                },
            );
            toast("Recipe updated with a new revision.");
        }
        if (form.id === "recipe-log-form") {
            const fromPantry = values.from_pantry === "on";
            const result = await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}/log`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        ...recipeLogPortionBody(form, values),
                        servings_cooked: fromPantry
                            ? Number(values.servings_cooked)
                            : undefined,
                        from_pantry: fromPantry,
                        meal_type: values.meal_type,
                        notes: values.notes || undefined,
                        recipe_revision_id: form.dataset.revision || undefined,
                        idempotency_key: crypto.randomUUID(),
                    }),
                    keepPrevious: true,
                },
            );
            toast(
                result.result?.deduplicated
                    ? "This recipe meal was already logged."
                    : "Recipe meal logged.",
            );
            queueDrawdownSummary(result.drawdown);
        }
        if (form.id === "planned-log-form") {
            const result = await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}/log`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        ...recipeLogPortionBody(form, values),
                        meal_type: values.meal_type,
                        notes: values.notes || undefined,
                        recipe_revision_id: form.dataset.revision || undefined,
                        planned_meal_id: form.dataset.plannedMealId,
                        // Deterministic per plan entry: a retried
                        // submit replays the same key, and the server
                        // refuses a second log regardless of the key.
                        idempotency_key: `log-as-planned:${form.dataset.plannedMealId}`,
                    }),
                    keepPrevious: true,
                },
            );
            toast(
                result.result?.deduplicated
                    ? "Already logged from this plan."
                    : "Logged from plan.",
            );
        }
        if (form.id === "recipe-plan-form") {
            await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}/plan`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        planned_date: values.planned_date,
                        meal_slot: values.meal_slot,
                        servings: Number(values.servings),
                        idempotency_key: crypto.randomUUID(),
                    }),
                    keepPrevious: true,
                },
            );
            toast("Recipe added to the meal plan.");
        }
        if (form.id === "recipe-groceries-form") {
            // Brief R3: counts come back from the shared merge path;
            // the toast carries the one-tap jump to the list. (The
            // generic tail closes the dialog and re-renders behind it.)
            const data = await api(
                `/api/app/recipes/${encodeURIComponent(form.dataset.id)}/groceries`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        servings: Number(values.servings),
                        idempotency_key: crypto.randomUUID(),
                    }),
                    keepPrevious: true,
                },
            );
            const result = data.result || {};
            const parts = [];
            if (result.added)
                parts.push(
                    `${result.added} item${result.added === 1 ? "" : "s"} added`,
                );
            if (result.merged)
                parts.push(
                    `${result.merged} merged with items already on the list`,
                );
            // The pantry-presence gate reports its skips truthfully:
            // what the flags showed before the tap is what the tap
            // did — in the pantry stays home, on the list stays put.
            if (result.skipped_in_pantry)
                parts.push(
                    `${result.skipped_in_pantry} already in your pantry`,
                );
            if (result.skipped_on_list)
                parts.push(`${result.skipped_on_list} already on your list`);
            toastAction(
                parts.length
                    ? `Groceries: ${parts.join(", ")}.`
                    : "Nothing to add — every ingredient is marked optional.",
                "View list",
                () => navigate("/app/groceries"),
            );
        }
        if (form.id === "grocery-add-form") {
            const data = await api("/api/app/groceries/items", {
                method: "POST",
                body: JSON.stringify({
                    scope: form.dataset.scope,
                    item: {
                        name: values.name,
                        quantity:
                            values.quantity === ""
                                ? null
                                : Number(values.quantity),
                        unit: values.unit || undefined,
                        note: values.note || undefined,
                        idempotency_key: crypto.randomUUID(),
                    },
                }),
                keepPrevious: true,
            });
            toast("Grocery item added.");
            // The add response names each added item's Pantry match;
            // the run-out prompt is shown for them once the list has
            // re-rendered (shared tail below), once per Pantry item
            // per session.
            pendingPantryRunOutPrompts = (data.grocery?.items ?? [])
                .filter((entry) => entry.pantry_match)
                .map((entry) => ({
                    scope: form.dataset.scope,
                    item: {
                        id: entry.id,
                        name: entry.name,
                        pantry_match: entry.pantry_match,
                    },
                }));
        }
        if (form.id === "grocery-edit-form") {
            await api(
                `/api/app/groceries/items/${encodeURIComponent(form.dataset.id)}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({
                        scope: form.dataset.scope,
                        expected_version: Number(form.dataset.version),
                        item: {
                            name: values.name,
                            quantity:
                                values.quantity === ""
                                    ? null
                                    : Number(values.quantity),
                            unit: values.unit || undefined,
                            note: values.note || undefined,
                        },
                    }),
                    keepPrevious: true,
                },
            );
            toast("Grocery item updated.");
        }
        if (dialog.open) closeAppDialog();
        await renderRoute();
        showPendingPantryRunOutPrompts();
        // Cross-work §4: a queued pantry draw-down summary is the
        // log's confirmation — it opens over the re-rendered route.
        showPendingDrawdownSummary();
        // C1: the soft outlier prompt opens over the re-rendered
        // route, after the entry has saved (see queueOutlierPrompt).
        showPendingOutlierPrompt();
    } catch (error) {
        pendingPantryRunOutPrompts = [];
        pendingOutlierPrompt = null;
        if (!error?.authDeferred) {
            toast(error.message || "Save failed", "error");
        }
    } finally {
        submit.disabled = false;
    }
});

// Refresh path for code outside this module: app-patches.js asks for
// a re-render of the current view by dispatching an `app:refresh`
// event on document (it used to click the header band's Refresh
// button, which no longer exists).
document.addEventListener("app:refresh", () => {
    void renderRoute();
});
window.addEventListener("popstate", renderRoute);
installOfflineBanner();
window.addEventListener("online", () => {
    if (content.querySelector('[data-testid="api-down-state"]')) {
        void renderRoute();
    }
});
// Grocery fix G2: restore the session's shopping-mode preference
// before the first render so the mode (and its Exit label) is
// already in place when Groceries is the landing route.
setBeforeAuthenticationRequired(handleBeforeAuthenticationRequired);
window.addEventListener("pagehide", () => {
    if (document.getElementById("meal-form") && dialog.open) {
        persistMealComposerState();
    }
    if (
        document.getElementById("meal-draft-review") &&
        dialog.open &&
        mealDraftReview.draft
    ) {
        persistMealDraftReviewEdits();
    }
});
state.shoppingMode = readShoppingModePreference();
installMealPhotoEntryCapture();
renderRoute();
