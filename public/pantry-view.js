// SPA-native Pantry view (Phase 2 — 2026-11-29 IA & UX overhaul).
// Lives inside the Kitchen hub (Plan | Recipes | Pantry | Cooks) in the
// shared app shell, eliminating standalone page reloads, duplicate nav
// chrome, and the bottom-of-page inline item editor.
//
// Privacy invariant: never persists inventory or receipt data in
// localStorage / sessionStorage. AI meal-idea strings are rendered via
// safe text nodes (textContent), never raw HTML interpolation.

import { requestJson as api } from "./app-api.js";
import {
    downscaleImageFile,
    extractVideoKeyframes,
    isSupportedVideoFile,
    VIDEO_MAX_BYTES,
} from "./photo-capture.js";
import { formatRecipeQuantity } from "./quantity-format.js";

const LOCATION_LABELS = {
    pantry: "Pantry",
    fridge: "Fridge",
    freezer: "Freezer",
    unspecified: "Unsorted",
};

const STOCK_LABELS = {
    available: "On hand",
    low: "Low stock",
    depleted: "Depleted",
};

function esc(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function formatAmount(item) {
    if (item.quantity_mode === "presence_only" || item.quantity == null) {
        return "On hand";
    }
    const qty = formatRecipeQuantity(item.quantity);
    return `${item.quantity_mode === "approximate" ? "~" : ""}${qty}${item.unit ? ` ${item.unit}` : ""}`;
}

function formatMacrosShort(item) {
    const n = item.nutrients_per_serving || item.nutrients;
    if (!n || n.calories == null) return "";
    const parts = [`${Math.round(Number(n.calories))} kcal`];
    if (n.protein_g != null) parts.push(`P ${Number(n.protein_g).toFixed(0)}g`);
    if (n.carbs_g != null) parts.push(`C ${Number(n.carbs_g).toFixed(0)}g`);
    if (n.fat_g != null) parts.push(`F ${Number(n.fat_g).toFixed(0)}g`);
    return parts.join(" · ");
}

const pantryState = {
    scope: "personal",
    householdAvailable: false,
    location: "",
    query: "",
    items: [],
    review: null, // { kind: "pantry"|"receipt"|"use", lines: [], notes: [], result?: any }
    scanIntent: "add",
    scanMedia: "photo",
    ctx: null,
};

function setStatus(message, isError = false) {
    const el = document.getElementById("pantry-status");
    if (!el) return;
    el.textContent = message || "";
    el.className = isError ? "pantry-status is-error" : "pantry-status";
}

async function loadInventory() {
    const listEl = document.getElementById("inventory");
    const emptyEl = document.getElementById("pantry-empty");
    const countEl = document.getElementById("pantry-item-count");
    const lowEl = document.getElementById("pantry-lowstock");
    if (!listEl) return;

    const params = new URLSearchParams({ scope: pantryState.scope });
    if (pantryState.location) params.set("location", pantryState.location);
    if (pantryState.query.trim()) params.set("q", pantryState.query.trim());

    const data = await api(`/api/app/pantry?${params.toString()}`, {
        cache: "no-store",
    });
    const items = Array.isArray(data?.items) ? data.items : [];
    pantryState.items = items;

    if (countEl) {
        countEl.textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
    }
    const lowItems = items.filter((item) => item.stock_state === "low");
    if (lowEl) {
        lowEl.hidden = lowItems.length === 0;
        lowEl.textContent = lowItems.length
            ? `Low stock: ${lowItems.map((i) => i.name).join(", ")}`
            : "";
    }
    if (emptyEl) {
        emptyEl.hidden = items.length > 0;
    }

    listEl.innerHTML = "";
    for (const item of items) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "item-row-toggle pantry-item-row";
        row.dataset.pantryItemId = item.id;

        const main = document.createElement("span");
        main.className = "item-row-main";
        const title = document.createElement("span");
        title.className = "item-row-title";
        title.textContent = item.name || "Item";
        const sub = document.createElement("span");
        sub.className = "item-row-sub";
        const loc = LOCATION_LABELS[item.location] || "Unsorted";
        const stock = STOCK_LABELS[item.stock_state] || "On hand";
        const macros = formatMacrosShort(item);
        sub.textContent = [loc, stock, macros].filter(Boolean).join(" · ");
        main.append(title, sub);

        const right = document.createElement("span");
        right.className = "item-row-right";
        const qtySpan = document.createElement("span");
        qtySpan.className = "item-row-kcal";
        qtySpan.textContent = formatAmount(item);
        const chev = document.createElement("span");
        chev.className = "item-row-chev";
        chev.setAttribute("aria-hidden", "true");
        chev.textContent = "›";
        right.append(qtySpan, chev);

        row.append(main, right);
        row.addEventListener("click", () => openItemEditSheet(item));
        listEl.append(row);
    }
}

function openItemEditSheet(item) {
    const ctx = pantryState.ctx;
    if (!ctx) return;
    const macros = formatMacrosShort(item);
    const body = `<form id="pantry-item-edit-form" class="auth-form" data-item-id="${esc(item.id)}">${macros ? `<p class="tiny">Per serving: ${esc(macros)}</p>` : ""}<div class="item-edit-grid-2"><label class="field"><span>Quantity</span><input name="quantity" type="number" min="0" step="any" inputmode="decimal" value="${item.quantity == null ? "" : esc(item.quantity)}" /></label><label class="field"><span>Unit</span><input name="unit" maxlength="80" placeholder="oz" value="${esc(item.unit || "")}" /></label></div><label class="field"><span>Quantity mode</span><select name="quantity_mode"><option value="exact" ${item.quantity_mode === "exact" ? "selected" : ""}>Exact</option><option value="approximate" ${item.quantity_mode === "approximate" ? "selected" : ""}>Approximate</option><option value="presence_only" ${item.quantity_mode === "presence_only" ? "selected" : ""}>Just on hand (no amount)</option></select></label><div class="item-edit-grid-2"><label class="field"><span>Location</span><select name="location"><option value="unspecified" ${item.location === "unspecified" ? "selected" : ""}>Unsorted</option><option value="pantry" ${item.location === "pantry" ? "selected" : ""}>Pantry</option><option value="fridge" ${item.location === "fridge" ? "selected" : ""}>Fridge</option><option value="freezer" ${item.location === "freezer" ? "selected" : ""}>Freezer</option></select></label><label class="field"><span>Status</span><select name="stock_state"><option value="available" ${item.stock_state === "available" ? "selected" : ""}>On hand</option><option value="low" ${item.stock_state === "low" ? "selected" : ""}>Low stock</option><option value="depleted" ${item.stock_state === "depleted" ? "selected" : ""}>Depleted</option></select></label></div><label class="field"><span>Note</span><input name="note" maxlength="500" value="${esc(item.note || "")}" placeholder="Optional" /></label></form>`;
    const footer = `<button class="button button-quiet button-small" type="button" data-action="close-dialog">Cancel</button><button class="button button-primary button-small" type="submit" form="pantry-item-edit-form">Save changes</button>`;
    ctx.openSheet({
        title: item.name || "Item details",
        subtitle: LOCATION_LABELS[item.location] || "Unsorted",
        body,
        footer,
    });
    const form = document.getElementById("pantry-item-edit-form");
    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const qtyRaw = String(fd.get("quantity") ?? "").trim();
        const mode = String(fd.get("quantity_mode") || "approximate");
        const op = {
            operation: "correct",
            item_id: item.id,
            quantity:
                mode === "presence_only" || qtyRaw === ""
                    ? null
                    : Number(qtyRaw),
            unit: String(fd.get("unit") ?? "").trim() || null,
            quantity_mode: mode,
            location: String(fd.get("location") || "unspecified"),
            stock_state: String(fd.get("stock_state") || "available"),
            note: String(fd.get("note") ?? "").trim() || null,
        };
        const submit = document.querySelector(
            'button[form="pantry-item-edit-form"]',
        );
        if (submit) submit.disabled = true;
        try {
            await api("/api/app/pantry/reconcile", {
                method: "POST",
                body: JSON.stringify({
                    scope: pantryState.scope,
                    operations: [op],
                }),
            });
            ctx.closeDialog();
            ctx.toast("Pantry item updated.");
            await loadInventory();
        } catch (error) {
            ctx.toast(error.message || "Could not update item.", "error");
        } finally {
            if (submit) submit.disabled = false;
        }
    });
}

function openAddSheet() {
    const ctx = pantryState.ctx;
    if (!ctx) return;
    const body = `<form id="manual-add" class="auth-form"><label class="field"><span>Name</span><input name="name" required maxlength="300" placeholder="Cottage cheese" /></label><div class="item-edit-grid-2"><label class="field"><span>Quantity</span><input name="quantity" inputmode="decimal" type="number" min="0" step="any" /></label><label class="field"><span>Unit</span><input name="unit" maxlength="80" placeholder="oz" /></label></div><label class="field"><span>Location</span><select name="location"><option value="unspecified">Unsorted</option><option value="pantry">Pantry</option><option value="fridge">Fridge</option><option value="freezer">Freezer</option></select></label></form>`;
    const footer = `<button class="button button-quiet button-small" type="button" data-action="close-dialog">Cancel</button><button class="button button-primary button-small" type="submit" form="manual-add">Add to Pantry</button>`;
    ctx.openSheet({ title: "Add to Pantry", body, footer });
    const form = document.getElementById("manual-add");
    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const name = String(fd.get("name") || "").trim();
        if (!name) return;
        const qtyRaw = String(fd.get("quantity") ?? "").trim();
        const unit = String(fd.get("unit") ?? "").trim() || null;
        const location = String(fd.get("location") || "unspecified");
        const submit = document.querySelector('button[form="manual-add"]');
        if (submit) submit.disabled = true;
        try {
            await api("/api/app/pantry/reconcile", {
                method: "POST",
                body: JSON.stringify({
                    scope: pantryState.scope,
                    operations: [
                        {
                            operation: "add",
                            name,
                            quantity: qtyRaw === "" ? null : Number(qtyRaw),
                            unit,
                            quantity_mode:
                                qtyRaw === "" ? "presence_only" : "approximate",
                            location,
                        },
                    ],
                }),
            });
            ctx.closeDialog();
            ctx.toast(`Added ${name} to Pantry.`);
            await loadInventory();
        } catch (error) {
            ctx.toast(error.message || "Could not add item.", "error");
        } finally {
            if (submit) submit.disabled = false;
        }
    });
}

function renderReviewSection() {
    const reviewEl = document.getElementById("review");
    if (!reviewEl) return;
    const rev = pantryState.review;
    if (!rev) {
        reviewEl.hidden = true;
        reviewEl.innerHTML = "";
        return;
    }
    reviewEl.hidden = false;
    const lines = rev.lines || [];
    reviewEl.innerHTML = `<div class="panel-title"><div><h3>${esc(rev.title || "Review detected items")}</h3><span>${lines.length} detected</span></div><div class="auth-actions"><button class="button button-quiet button-small" type="button" id="pantry-cancel-review">Cancel</button><button class="button button-primary button-small" type="button" id="pantry-apply-review">${rev.kind === "use" ? "Apply deductions" : "Apply confirmed"}</button></div></div><div id="pantry-review-lines" class="item-accordion-list"></div>`;

    const linesHost = document.getElementById("pantry-review-lines");
    lines.forEach((line, index) => {
        const row = document.createElement("div");
        row.className = "food-row";
        const label = document.createElement("label");
        label.className = "checkbox-row";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = line.include !== false;
        cb.addEventListener("change", () => {
            line.include = cb.checked;
        });
        const text = document.createElement("span");
        text.textContent = `${line.name || "Item"}${line.quantity != null ? ` · ${formatRecipeQuantity(line.quantity)}${line.unit ? ` ${line.unit}` : ""}` : ""}`;
        label.append(cb, text);
        row.append(label);
        linesHost?.append(row);
    });

    document
        .getElementById("pantry-cancel-review")
        ?.addEventListener("click", () => {
            pantryState.review = null;
            renderReviewSection();
        });

    document
        .getElementById("pantry-apply-review")
        ?.addEventListener("click", async (event) => {
            const btn = event.currentTarget;
            btn.disabled = true;
            try {
                const confirmed = lines.filter((l) => l.include !== false);
                if (!confirmed.length) {
                    pantryState.ctx?.toast(
                        "Select at least one item.",
                        "error",
                    );
                    return;
                }
                if (rev.kind === "receipt") {
                    await api("/api/app/purchases/reconcile", {
                        method: "POST",
                        body: JSON.stringify({
                            scope: pantryState.scope,
                            lines: confirmed,
                        }),
                    });
                } else if (rev.kind === "use") {
                    await api("/api/app/pantry/reconcile", {
                        method: "POST",
                        body: JSON.stringify({
                            scope: pantryState.scope,
                            operations: confirmed.map((l) => ({
                                operation: l.operation || "deduct",
                                item_id: l.item_id,
                                quantity: l.quantity ?? null,
                                unit: l.unit ?? null,
                                stock_state: l.stock_state,
                            })),
                        }),
                    });
                } else {
                    await api("/api/app/pantry/reconcile", {
                        method: "POST",
                        body: JSON.stringify({
                            scope: pantryState.scope,
                            operations: confirmed.map((l) => ({
                                operation: "add",
                                name: l.name,
                                quantity: l.quantity ?? null,
                                unit: l.unit ?? null,
                                quantity_mode:
                                    l.quantity != null
                                        ? "approximate"
                                        : "presence_only",
                                location: l.location || "unspecified",
                                nutrients_per_serving:
                                    l.nutrients_per_serving ?? undefined,
                            })),
                        }),
                    });
                }
                pantryState.review = null;
                renderReviewSection();
                pantryState.ctx?.toast("Pantry updated.");
                await loadInventory();
            } catch (error) {
                pantryState.ctx?.toast(
                    error.message || "Could not apply changes.",
                    "error",
                );
            } finally {
                btn.disabled = false;
            }
        });
}

function openScanSheet() {
    const ctx = pantryState.ctx;
    if (!ctx) return;
    const tabs = `<div class="sheet-tabs" role="tablist"><button class="sheet-tab${pantryState.scanMedia === "photo" ? " is-active" : ""}" type="button" role="tab" aria-selected="${pantryState.scanMedia === "photo"}" data-pantry-scan-media="photo">Photo</button><button class="sheet-tab${pantryState.scanMedia === "video" ? " is-active" : ""}" type="button" role="tab" aria-selected="${pantryState.scanMedia === "video"}" data-pantry-scan-media="video">Video</button></div>`;
    const body = `<div class="auth-form"><label class="field"><span>Action</span><select id="pantry-scan-intent"><option value="add" ${pantryState.scanIntent === "add" ? "selected" : ""}>Add to Pantry</option><option value="use" ${pantryState.scanIntent === "use" ? "selected" : ""}>Use from Pantry</option></select></label>${pantryState.scanMedia === "photo" ? `<div class="photo-capture" data-photo-capture data-capture-review-button="#pantry-scan-submit"><span class="photo-capture-label">Pantry photo</span><div class="photo-capture-actions"><button class="photo-capture-button" type="button" data-capture-action="camera">Take photo</button><button class="photo-capture-button" type="button" data-capture-action="library">Choose from library</button></div><input class="photo-capture-input" id="pantry-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden /><p class="tiny photo-capture-files" data-capture-files role="status"></p></div>` : `<div class="photo-capture" data-video-capture data-capture-review-button="#pantry-scan-submit"><span class="photo-capture-label">Pantry video (up to 60s)</span><div class="photo-capture-actions"><button class="photo-capture-button" type="button" data-capture-action="record-video">Record video</button><button class="photo-capture-button" type="button" data-capture-action="library-video">Choose video</button></div><input class="video-capture-input" id="pantry-video" type="file" accept="video/mp4,video/quicktime,video/webm,video/*" hidden /><p class="tiny photo-capture-files" data-capture-files role="status"></p></div>`}</div>`;
    const footer = `<button class="button button-quiet button-small" type="button" data-action="close-dialog">Cancel</button><button class="button button-primary button-small" type="button" id="pantry-scan-submit">${pantryState.scanMedia === "photo" ? "Review photo" : "Review video"}</button>`;
    ctx.openSheet({ title: "Scan pantry", tabs, body, footer });

    document.querySelectorAll("[data-pantry-scan-media]").forEach((btn) => {
        btn.addEventListener("click", () => {
            pantryState.scanMedia = btn.dataset.pantryScanMedia || "photo";
            openScanSheet();
        });
    });
    document
        .getElementById("pantry-scan-intent")
        ?.addEventListener("change", (event) => {
            pantryState.scanIntent = event.target.value;
        });
    document
        .getElementById("pantry-scan-submit")
        ?.addEventListener("click", async (event) => {
            const btn = event.currentTarget;
            btn.disabled = true;
            try {
                if (pantryState.scanMedia === "photo") {
                    const input = document.getElementById("pantry-photo");
                    const file = input?.files?.[0];
                    if (!file) {
                        ctx.toast("Choose a photo first.", "error");
                        return;
                    }
                    const scaled = await downscaleImageFile(file);
                    const fd = new FormData();
                    fd.append("image", scaled);
                    fd.append("scope", pantryState.scope);
                    const endpoint =
                        pantryState.scanIntent === "use"
                            ? "/api/app/pantry/use-preview"
                            : "/api/app/pantry/scan-preview";
                    const data = await api(endpoint, {
                        method: "POST",
                        body: fd,
                    });
                    pantryState.review = {
                        kind:
                            pantryState.scanIntent === "use" ? "use" : "pantry",
                        title:
                            pantryState.scanIntent === "use"
                                ? "Review deductions"
                                : "Detected pantry items",
                        lines: data?.items || data?.deductions || [],
                    };
                } else {
                    const input = document.getElementById("pantry-video");
                    const file = input?.files?.[0];
                    if (!file || !isSupportedVideoFile(file)) {
                        ctx.toast("Choose a supported video first.", "error");
                        return;
                    }
                    if (file.size > VIDEO_MAX_BYTES) {
                        ctx.toast("Video exceeds the size limit.", "error");
                        return;
                    }
                    const frames = await extractVideoKeyframes(file);
                    const fd = new FormData();
                    frames.forEach((frame, idx) =>
                        fd.append("frames", frame, `frame-${idx}.jpg`),
                    );
                    fd.append("scope", pantryState.scope);
                    fd.append("intent", pantryState.scanIntent);
                    const endpoint =
                        pantryState.scanIntent === "use"
                            ? "/api/app/pantry/use-preview"
                            : "/api/app/pantry/video-preview";
                    const data = await api(endpoint, {
                        method: "POST",
                        body: fd,
                    });
                    pantryState.review = {
                        kind:
                            pantryState.scanIntent === "use" ? "use" : "pantry",
                        title:
                            pantryState.scanIntent === "use"
                                ? "Review deductions"
                                : "Detected pantry items",
                        lines: data?.items || data?.deductions || [],
                    };
                }
                ctx.closeDialog();
                renderReviewSection();
            } catch (error) {
                ctx.toast(error.message || "Scan failed.", "error");
            } finally {
                btn.disabled = false;
            }
        });
}

function openReceiptSheet() {
    const ctx = pantryState.ctx;
    if (!ctx) return;
    const body = `<div class="auth-form"><div class="photo-capture" data-photo-capture data-capture-review-button="#pantry-receipt-submit"><span class="photo-capture-label">Receipt photo</span><div class="photo-capture-actions"><button class="photo-capture-button" type="button" data-capture-action="camera">Take photo</button><button class="photo-capture-button" type="button" data-capture-action="library">Choose from library</button></div><input class="photo-capture-input" id="receipt-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden /><p class="tiny photo-capture-files" data-capture-files role="status"></p></div></div>`;
    const footer = `<button class="button button-quiet button-small" type="button" data-action="close-dialog">Cancel</button><button class="button button-primary button-small" type="button" id="pantry-receipt-submit">Review receipt</button>`;
    ctx.openSheet({ title: "Scan receipt", body, footer });
    document
        .getElementById("pantry-receipt-submit")
        ?.addEventListener("click", async (event) => {
            const btn = event.currentTarget;
            const file = document.getElementById("receipt-photo")?.files?.[0];
            if (!file) {
                ctx.toast("Choose a receipt photo first.", "error");
                return;
            }
            btn.disabled = true;
            try {
                const scaled = await downscaleImageFile(file);
                const fd = new FormData();
                fd.append("image", scaled);
                fd.append("scope", pantryState.scope);
                const data = await api("/api/app/purchases/receipt-preview", {
                    method: "POST",
                    body: fd,
                });
                pantryState.review = {
                    kind: "receipt",
                    title: "Detected receipt items",
                    lines: data?.lines || data?.items || [],
                };
                ctx.closeDialog();
                renderReviewSection();
            } catch (error) {
                ctx.toast(error.message || "Receipt scan failed.", "error");
            } finally {
                btn.disabled = false;
            }
        });
}

function openMealIdeasSheet() {
    const ctx = pantryState.ctx;
    if (!ctx) return;
    const body = `<section id="meal-planner"><form id="meal-idea-form" class="auth-form"><div class="item-edit-grid-2"><label class="field"><span>Goal</span><select id="meal-goal" name="goal"><option value="high_protein">High protein</option><option value="use_what_i_have">Use what I have</option><option value="balanced">Balanced</option><option value="high_fiber">High fiber</option><option value="low_calorie">Lower calorie</option></select></label><label class="field"><span>Meal</span><select id="meal-type" name="meal_type"><option value="dinner">Dinner</option><option value="lunch">Lunch</option><option value="breakfast">Breakfast</option><option value="snack">Snack</option></select></label><label class="field"><span>Servings</span><input id="meal-servings" name="servings" type="number" min="1" max="20" value="2" /></label><label class="field"><span>Max minutes</span><input id="meal-max-minutes" name="max_minutes" type="number" min="1" max="1440" placeholder="No limit" /></label></div><label class="field"><span>Missing items okay</span><select id="meal-missing-items" name="allow_missing_items"><option value="0">None</option><option value="1" selected>One</option><option value="2">Two</option></select></label><label class="field"><span>Assumed staples (optional)</span><input id="meal-staples" name="assumed_staples" maxlength="300" placeholder="salt, black pepper" /></label><button class="button button-primary" id="plan-meal" type="submit">Plan from my kitchen</button></form><p id="meal-idea-status" class="tiny spacer-top" aria-live="polite"></p><div id="meal-ideas" class="spacer-top"></div></section>`;
    ctx.openSheet({ title: "What can I make?", body });

    const form = document.getElementById("meal-idea-form");
    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const status = document.getElementById("meal-idea-status");
        const host = document.getElementById("meal-ideas");
        const btn = document.getElementById("plan-meal");
        if (btn) btn.disabled = true;
        if (status) status.textContent = "Checking your kitchen…";
        if (host) host.textContent = "";
        try {
            const fd = new FormData(form);
            const staples = String(fd.get("assumed_staples") || "")
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            const maxMinRaw = String(fd.get("max_minutes") || "").trim();
            const result = await api("/api/app/pantry/meal-ideas", {
                method: "POST",
                body: JSON.stringify({
                    scope: pantryState.scope,
                    goal: fd.get("goal"),
                    meal_type: fd.get("meal_type"),
                    servings: Number(fd.get("servings") || 2),
                    max_minutes: maxMinRaw ? Number(maxMinRaw) : undefined,
                    allow_missing_items: Number(
                        fd.get("allow_missing_items") || 1,
                    ),
                    assumed_staples: staples,
                }),
            });
            const ideas = result?.ideas || result?.suggestions || [];
            if (status) {
                status.textContent = ideas.length
                    ? `${ideas.length} idea${ideas.length === 1 ? "" : "s"} from your kitchen.`
                    : "No meal ideas matched right now.";
            }
            if (host) {
                for (const idea of ideas) {
                    const card = document.createElement("article");
                    card.className = "meal-card";
                    const heading = document.createElement("h4");
                    heading.textContent =
                        idea.title || idea.name || "Meal idea";
                    card.append(heading);
                    if (idea.summary || idea.description) {
                        const p = document.createElement("p");
                        p.className = "tiny";
                        p.textContent = idea.summary || idea.description;
                        card.append(p);
                    }
                    host.append(card);
                }
            }
        } catch (error) {
            if (status)
                status.textContent =
                    error.message || "Could not generate ideas.";
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

export async function renderPantryView(ctx) {
    pantryState.ctx = ctx;
    const settings = await api("/api/app/pantry/settings", {
        cache: "no-store",
    }).catch(() => ({ enabled: true, household_available: false }));
    pantryState.householdAvailable = Boolean(settings?.household_available);
    if (!pantryState.householdAvailable && pantryState.scope === "household") {
        pantryState.scope = "personal";
    }

    const scopeSelect = pantryState.householdAvailable
        ? `<select id="pantry-scope" aria-label="Pantry scope"><option value="personal" ${pantryState.scope === "personal" ? "selected" : ""}>Personal</option><option value="household" ${pantryState.scope === "household" ? "selected" : ""}>Household</option></select>`
        : "";

    ctx.content.innerHTML = `<div class="operate-view pantry-spa-view">${ctx.kitchenTabs}<div class="page-heading"><div><h2>Pantry</h2></div><div class="auth-actions">${ctx.brainLink}<button class="button button-primary button-small" type="button" id="pantry-open-add">Add</button><button class="button button-secondary button-small" type="button" id="pantry-open-scan">Scan</button><button class="button button-secondary button-small" type="button" id="pantry-open-receipt">Receipt</button><button class="button button-secondary button-small" type="button" id="pantry-open-ideas">Meal ideas</button></div></div><div id="pantry-status" class="pantry-status" aria-live="polite"></div><section class="panel"><div class="meal-composer-search-row"><input class="input" id="pantry-search" type="search" value="${esc(pantryState.query)}" placeholder="Search Pantry" aria-label="Search Pantry" />${scopeSelect}</div><div id="location-chips" class="pantry-chip-row spacer-top" role="group" aria-label="Filter by location">${[
        ["", "All"],
        ["pantry", "Pantry"],
        ["fridge", "Fridge"],
        ["freezer", "Freezer"],
        ["unspecified", "Unsorted"],
    ]
        .map(
            ([val, label]) =>
                `<button type="button" class="trends-pill${pantryState.location === val ? " is-on" : ""}" data-pantry-location="${val}" aria-pressed="${pantryState.location === val}">${label}</button>`,
        )
        .join(
            "",
        )}</div></section><section id="review" class="panel spacer-top" hidden></section><section class="panel spacer-top"><div class="panel-title"><h3>On hand</h3><span id="pantry-item-count"></span></div><p id="pantry-lowstock" class="tiny" hidden></p><div id="inventory" class="item-accordion-list"></div><div id="pantry-empty" class="empty-state" hidden><div><h3>Nothing on hand</h3><p>Add an item or scan your pantry or receipt.</p></div></div></section></div>`;

    document
        .getElementById("pantry-open-add")
        ?.addEventListener("click", openAddSheet);
    document
        .getElementById("pantry-open-scan")
        ?.addEventListener("click", openScanSheet);
    document
        .getElementById("pantry-open-receipt")
        ?.addEventListener("click", openReceiptSheet);
    document
        .getElementById("pantry-open-ideas")
        ?.addEventListener("click", openMealIdeasSheet);

    let searchTimer = null;
    document
        .getElementById("pantry-search")
        ?.addEventListener("input", (event) => {
            pantryState.query = event.target.value;
            window.clearTimeout(searchTimer);
            searchTimer = window.setTimeout(() => {
                void loadInventory().catch((err) =>
                    setStatus(err.message || "Could not search Pantry.", true),
                );
            }, 220);
        });

    document
        .getElementById("pantry-scope")
        ?.addEventListener("change", (event) => {
            pantryState.scope = event.target.value;
            void loadInventory().catch((err) =>
                setStatus(err.message || "Could not load Pantry.", true),
            );
        });

    document.querySelectorAll("[data-pantry-location]").forEach((btn) => {
        btn.addEventListener("click", () => {
            pantryState.location = btn.dataset.pantryLocation || "";
            document
                .querySelectorAll("[data-pantry-location]")
                .forEach((peer) => {
                    const active = peer === btn;
                    peer.classList.toggle("is-on", active);
                    peer.setAttribute("aria-pressed", String(active));
                });
            void loadInventory().catch((err) =>
                setStatus(err.message || "Could not filter Pantry.", true),
            );
        });
    });

    renderReviewSection();
    await loadInventory();
}
