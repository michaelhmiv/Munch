// Feature toggles (brief addendum 10, T6) — the data-driven nav.
//
// The navigation destinations live here as a MODEL, not as whatever
// markup a page happens to ship: each destination names the module
// that owns it (or null for the always-on core), and rendering a nav
// means reconciling its DOM with the model filtered by the account's
// feature flags. The all-on render is exactly the six-destination
// bottom nav (Today / Plan / Recipes / Groceries / Pantry / More) and
// the nine-row sidebar the shell has always shipped; with modules off
// the nav is honestly shorter — Today / More at the limit.
//
// Rendering reuses the page's own anchor elements wherever they
// exist, so packaged-bundle URL rewriting (which rewrites the static
// files at build time) keeps working; an anchor is created from the
// model only when the page did not ship one. This module is shared
// by the app shell (app.js) and the standalone Pantry page
// (pantry.js) and must stay dependency-free: the mobile bundle
// rewrites only the app-api import in its consumers.

export const FEATURE_MODULE_KEYS = [
    "plan",
    "recipes",
    "groceries",
    "pantry",
    "cooks",
];

export const FEATURE_MODULE_LABELS = {
    plan: "Meal Plan",
    recipes: "Recipes",
    groceries: "Groceries",
    pantry: "Pantry",
    cooks: "Cooks",
};

/**
 * Only an explicit false hides a module — a missing or malformed
 * flag set reads as every module on, so a bootstrap that failed to
 * carry the flags can never hide a module by accident.
 */
export function normalizeFeatureFlags(value) {
    const source =
        value && typeof value === "object" && !Array.isArray(value)
            ? value
            : {};
    const flags = {};
    for (const key of FEATURE_MODULE_KEYS) flags[key] = source[key] !== false;
    return flags;
}

/** SPA route name → owning module, for the routes a toggle closes. */
export const ROUTE_FEATURE_MODULES = {
    plan: "plan",
    recipes: "recipes",
    groceries: "groceries",
    pantry: "pantry",
    cooks: "cooks",
};

export const PROGRESS_HUB_SEGMENTS = [
    { route: "trends", href: "/app/trends", label: "Trends" },
    { route: "log", href: "/app/log", label: "History" },
    { route: "foods", href: "/app/foods", label: "Saved foods" },
];

export const KITCHEN_HUB_SEGMENTS = [
    { route: "plan", href: "/app/plan", label: "Plan", module: "plan" },
    {
        route: "recipes",
        href: "/app/recipes",
        label: "Recipes",
        module: "recipes",
    },
    { route: "pantry", href: "/app/pantry", label: "Pantry", module: "pantry" },
    { route: "cooks", href: "/app/cooks", label: "Cooks", module: "cooks" },
];

export function kitchenHubSegments(features) {
    const flags = normalizeFeatureFlags(features);
    return KITCHEN_HUB_SEGMENTS.filter((seg) => flags[seg.module]);
}

export function moduleOffNotice(module) {
    return `${FEATURE_MODULE_LABELS[module]} is turned off — re-enable it in Settings`;
}

const MODULE_OFF_NOTICE_KEY = "munch-module-off-notice";

export function queueModuleOffNotice(module) {
    try {
        sessionStorage.setItem(MODULE_OFF_NOTICE_KEY, module);
    } catch {
        // Storage can be unavailable (private modes); the redirect
        // itself still lands on Today, only the line is lost.
    }
}

export function takeModuleOffNotice() {
    try {
        const module = sessionStorage.getItem(MODULE_OFF_NOTICE_KEY);
        if (module) sessionStorage.removeItem(MODULE_OFF_NOTICE_KEY);
        return FEATURE_MODULE_KEYS.includes(module) ? module : null;
    } catch {
        return null;
    }
}

// Bottom-bar treatment "Refined Line" (approved Nov 11, consolidated
// to 5 tabs on 2026-11-29): authored line SVGs at a 1.5 stroke —
// sun (Today), trending chart (Progress), book/kitchen (Kitchen),
// basket (Groceries), dots (More).
const lineIcon = (inner) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const BOTTOM_NAV_ICONS = {
    today: lineIcon(
        '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    ),
    progress: lineIcon(
        '<path d="M3 17l6-6 4 4 8-8"/><path d="M16 7h5v5"/>',
    ),
    kitchen: lineIcon(
        '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    ),
    groceries: lineIcon(
        '<path d="M5 8h14l-1.3 11a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8L5 8z"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10"/>',
    ),
    more: lineIcon(
        '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    ),
};

// The bottom nav: 5 consolidated destinations (2026-11-29 IA overhaul).
// `module: null` marks the always-on spine; `modules` marks a hub that
// stays visible while at least one of its child modules is enabled.
export const BOTTOM_NAV_MODEL = [
    {
        route: "today",
        href: "/app",
        iconSvg: BOTTOM_NAV_ICONS.today,
        label: "Today",
        module: null,
    },
    {
        route: "progress",
        href: "/app/trends",
        iconSvg: BOTTOM_NAV_ICONS.progress,
        label: "Progress",
        module: null,
    },
    {
        route: "kitchen",
        href: "/app/plan",
        iconSvg: BOTTOM_NAV_ICONS.kitchen,
        label: "Kitchen",
        module: null,
        modules: ["plan", "recipes", "pantry", "cooks"],
    },
    {
        route: "groceries",
        href: "/app/groceries",
        iconSvg: BOTTOM_NAV_ICONS.groceries,
        label: "Groceries",
        module: "groceries",
    },
    {
        route: "more",
        href: "/app/more",
        iconSvg: BOTTOM_NAV_ICONS.more,
        label: "More",
        module: null,
    },
];

// The shell sidebar's application nav, in shipped order. History,
// Trends, Saved foods, Goals, and Household are core (never toggleable).
export const SIDEBAR_NAV_MODEL = [
    { route: "today", href: "/app", icon: "◉", label: "Today", module: null },
    {
        route: "trends",
        href: "/app/trends",
        icon: "↗",
        label: "Trends",
        module: null,
    },
    {
        route: "log",
        href: "/app/log",
        icon: "▤",
        label: "History",
        module: null,
    },
    {
        route: "plan",
        href: "/app/plan",
        icon: "□",
        label: "Meal Plan",
        module: "plan",
    },
    {
        route: "recipes",
        href: "/app/recipes",
        icon: "◇",
        label: "Recipes",
        module: "recipes",
    },
    {
        route: "pantry",
        href: "/app/pantry",
        icon: "▦",
        label: "Pantry",
        module: "pantry",
    },
    {
        route: "cooks",
        href: "/app/cooks",
        icon: "♨",
        label: "Cooks",
        module: "cooks",
    },
    {
        route: "groceries",
        href: "/app/groceries",
        icon: "✓",
        label: "Groceries",
        module: "groceries",
    },
    {
        route: "goals",
        href: "/app/goals",
        icon: "◎",
        label: "Goals",
        module: null,
    },
    {
        route: "household",
        href: "/app/household",
        icon: "⌂",
        label: "Household",
        module: null,
    },
];

function createNavAnchor(entry, sidebar) {
    const anchor = document.createElement("a");
    anchor.dataset.route = entry.route;
    anchor.href = entry.href;
    const icon = document.createElement("span");
    if (sidebar) {
        icon.className = "nav-icon";
        icon.textContent = entry.icon;
    } else if (entry.iconSvg) {
        icon.className = "tab-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = entry.iconSvg;
    } else {
        icon.textContent = entry.icon;
    }
    const label = document.createElement("span");
    label.textContent = entry.label;
    anchor.append(icon, label);
    return anchor;
}

/**
 * Reconcile one nav element with the model under the given flags:
 * enabled destinations in model order, disabled ones removed. The
 * bottom nav's grid columns follow the rendered count so the items
 * always take equal shares of the bar at whatever length the flags
 * produce. Returns the rendered destination count.
 */
export function renderNav(nav, model, features, { sidebar = false } = {}) {
    if (!nav) return 0;
    const flags = normalizeFeatureFlags(features);
    const existing = new Map();
    for (const anchor of nav.querySelectorAll("a[data-route]")) {
        if (!existing.has(anchor.dataset.route)) {
            existing.set(anchor.dataset.route, anchor);
        }
    }
    let count = 0;
    for (const entry of model) {
        if (entry.module && !flags[entry.module]) continue;
        if (
            Array.isArray(entry.modules) &&
            !entry.modules.some((mod) => flags[mod])
        ) {
            continue;
        }
        const anchor =
            existing.get(entry.route) ?? createNavAnchor(entry, sidebar);
        if (entry.route === "kitchen") {
            const firstKitchen = kitchenHubSegments(flags)[0];
            if (firstKitchen) anchor.href = firstKitchen.href;
        }
        existing.delete(entry.route);
        nav.append(anchor);
        count += 1;
    }
    for (const leftover of existing.values()) leftover.remove();
    if (nav.classList.contains("mobile-bottom-nav")) {
        nav.style.gridTemplateColumns = `repeat(${count}, minmax(0, 1fr))`;
    }
    return count;
}

/** Render every nav the current page carries (shell: both; pantry: bottom). */
export function applyFeatureNav(features) {
    const bottom = document.querySelector(".mobile-bottom-nav");
    if (bottom) renderNav(bottom, BOTTOM_NAV_MODEL, features);
    const sidebar = document.querySelector(
        '.app-nav[aria-label="Application navigation"]',
    );
    if (sidebar)
        renderNav(sidebar, SIDEBAR_NAV_MODEL, features, { sidebar: true });
}
