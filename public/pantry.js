import { installOfflineBanner, requestJson as api } from "./app-api.js";
import {
    downscaleImageFile,
    extractVideoKeyframes,
    installPhotoCapture,
    isSupportedVideoFile,
    VIDEO_MAX_BYTES,
} from "./photo-capture.js";
import { formatRecipeQuantity } from "./quantity-format.js";
import {
    applyFeatureNav,
    normalizeFeatureFlags,
    queueModuleOffNotice,
} from "./feature-nav.js";

installOfflineBanner();
installPhotoCapture();

// Feature toggles (T3/T6): this page is the Pantry module's home, so
// it answers to the account's flags like every other surface. With
// Pantry off, the page lands on Today with the one-line notice —
// the inventory itself is never touched (T4). With Pantry on, the
// mirrored bottom nav renders from the same flags as the shell's.
async function applyFeatureFlags() {
    try {
        const bootstrap = await api("/api/app/bootstrap");
        const features = normalizeFeatureFlags(bootstrap?.features);
        if (!features.pantry) {
            queueModuleOffNotice("pantry");
            location.replace(
                location.pathname.endsWith("pantry.html")
                    ? "/index.html?route=%2Fapp"
                    : "/app",
            );
            return false;
        }
        applyFeatureNav(features);
    } catch {
        // A bootstrap that cannot load leaves the page as shipped;
        // the settings fetch below surfaces any real failure.
    }
    return true;
}

const $ = (selector) => document.querySelector(selector);
const workspace = $("#workspace");
const statusEl = $("#status");
const inventoryEl = $("#inventory");
const emptyEl = $("#empty");
const itemCountEl = $("#item-count");
const scopeEl = $("#scope");
const searchEl = $("#search");
const locationChipsEl = $("#location-chips");
const lowstockEl = $("#lowstock");
let locationFilter = "";
const reviewEl = $("#review");
const reviewEyebrowEl = $("#review-eyebrow");
const reviewTitleEl = $("#review-title");
const reviewNotesEl = $("#review-notes");
const reviewLinesEl = $("#review-lines");
const applyReviewEl = $("#apply-review");
const cancelReviewEl = $("#cancel-review");
const scanAddMoreEl = $("#scan-add-more");
const mealIdeaForm = $("#meal-idea-form");
const mealIdeaStatusEl = $("#meal-idea-status");
const mealIdeasEl = $("#meal-ideas");

let reviewState = null;
let scanIntent = "add"; // "add" | "use"
let scanMedia = "photo"; // "photo" | "video"
let appendNextScanToReview = false;

function status(message, error = false) {
    statusEl.textContent = message || "";
    statusEl.style.color = error ? "#8c2f22" : "#5d5344";
}

function mealStatus(message, error = false) {
    mealIdeaStatusEl.textContent = message || "";
    mealIdeaStatusEl.style.color = error ? "#8c2f22" : "#5d5344";
}

function currentScope() {
    return scopeEl.value || "personal";
}

// Pantry enablement is the Settings feature-module flag and nothing
// else (Nov 11): the page's old "Use Pantry" switch is gone, and
// applyFeatureFlags above has already redirected to Today if the
// module is off. `settings.enabled` reports that same module flag;
// the workspace simply renders when it is on.
let pantryEnabled = false;

async function loadSettings() {
    try {
        const settings = await api("/api/app/pantry/settings");
        pantryEnabled = settings.enabled === true;
        if (
            settings.household_available &&
            !scopeEl.querySelector('option[value="household"]')
        ) {
            const option = document.createElement("option");
            option.value = "household";
            option.textContent = "Household Pantry";
            scopeEl.append(option);
        }
        workspace.classList.toggle("hidden", !pantryEnabled);
        if (pantryEnabled) await loadPantry();
    } catch (error) {
        status(error.message, true);
    }
}

function quantityLabel(item) {
    if (item.quantity == null)
        return item.stock_state === "low" ? "Low" : "On hand";
    const prefix = item.quantity_mode === "approximate" ? "≈ " : "";
    const quantity =
        formatRecipeQuantity(item.quantity, item.unit) ??
        Number(item.quantity).toLocaleString();
    return `${prefix}${quantity}${item.unit ? ` ${item.unit}` : ""}`;
}

function servingMacroText(profile, { detailed = false } = {}) {
    if (!profile) return null;
    const serving = profile.serving;
    const n = serving?.nutrients ?? profile.nutrients;
    if (
        !n ||
        (n.calories == null &&
            n.protein_g == null &&
            n.carbs_g == null &&
            n.fat_g == null)
    ) {
        return null;
    }
    const label =
        serving?.label ||
        (profile.basis_quantity != null && profile.basis_unit
            ? `${profile.basis_quantity} ${profile.basis_unit}`
            : "serving");
    const parts = [];
    if (n.calories != null) parts.push(`${Math.round(n.calories)} kcal`);
    if (n.protein_g != null) parts.push(`${Math.round(n.protein_g)}g P`);
    if (n.carbs_g != null) parts.push(`${Math.round(n.carbs_g)}g C`);
    if (n.fat_g != null) parts.push(`${Math.round(n.fat_g)}g F`);
    if (detailed && n.fiber_g != null)
        parts.push(`${Math.round(n.fiber_g)}g fiber`);
    if (!parts.length) return null;
    return `${parts.join(" · ")} / ${label}`;
}

function profileSourceBadgeText(profile) {
    if (!profile) return null;
    if (profile.source_type === "model_estimate") return "Estimated";
    if (profile.source_provider === "usda") return "USDA";
    if (profile.source_provider === "open_food_facts") return "Open Food Facts";
    if (profile.source_type === "provider") return "Verified";
    return null;
}

const LOCATION_LABELS = {
    pantry: "Pantry",
    fridge: "Fridge",
    freezer: "Freezer",
    unspecified: "Unsorted",
};

let editingItem = null;
const itemEditorEl = $("#item-editor");
const itemEditorForm = $("#item-editor-form");
const itemEditorNameEl = $("#item-editor-name");
const itemEditorNutritionEl = $("#item-editor-nutrition");

function closeItemEditor() {
    editingItem = null;
    itemEditorEl.classList.add("hidden");
}

// UX fix wave F6: a row tap opens the item's detail/edit sheet. The
// name is read-only (it comes from the food's source record; no
// endpoint renames an inventory item) — quantity, unit, quantity
// mode, location, status and note are editable and save through the
// reconcile API's correct/move operations below.
function openItemEditor(item) {
    editingItem = item;
    itemEditorNameEl.textContent = item.name;
    if (itemEditorNutritionEl) {
        const macroLine = servingMacroText(item.planning_profile, {
            detailed: true,
        });
        const badge = profileSourceBadgeText(item.planning_profile);
        if (macroLine) {
            itemEditorNutritionEl.textContent = badge
                ? `Per serving: ${macroLine} (${badge})`
                : `Per serving: ${macroLine}`;
            itemEditorNutritionEl.classList.remove("hidden");
        } else {
            itemEditorNutritionEl.textContent = "";
            itemEditorNutritionEl.classList.add("hidden");
        }
    }
    const form = itemEditorForm;
    form.elements.quantity.value = item.quantity ?? "";
    form.elements.unit.value = item.unit ?? "";
    form.elements.quantity_mode.value = item.quantity_mode || "exact";
    form.elements.location.value = item.location || "unspecified";
    form.elements.stock_state.value = item.stock_state || "available";
    form.elements.note.value = item.note ?? "";
    itemEditorEl.classList.remove("hidden");
    itemEditorEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    form.elements.quantity.focus({ preventScroll: true });
}

itemEditorForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const item = editingItem;
    if (!item) return;
    const form = new FormData(itemEditorForm);
    const mode = String(form.get("quantity_mode") || "exact");
    const quantityRaw = String(form.get("quantity") ?? "").trim();
    const correct = {
        action: "correct",
        inventory_item_id: item.id,
        unit: String(form.get("unit") || "").trim() || null,
        quantity_mode: mode,
        stock_state: String(form.get("stock_state") || "available"),
        note: String(form.get("note") || "").trim() || null,
    };
    // presence_only items carry no amount; a blank quantity in the
    // other modes means "leave it as recorded", so the field is
    // omitted rather than sent as a destructive null.
    if (mode === "presence_only") correct.quantity = null;
    else if (quantityRaw !== "") correct.quantity = Number(quantityRaw);
    const operations = [correct];
    const location = String(form.get("location") || "unspecified");
    if (location !== item.location) {
        operations.push({
            action: "move",
            inventory_item_id: item.id,
            location,
        });
    }
    try {
        status("Saving item…");
        await api("/api/app/pantry/reconcile", {
            method: "POST",
            body: JSON.stringify({
                scope: currentScope(),
                source_type: "correction",
                idempotency_key: `web-pantry:${crypto.randomUUID()}`,
                operations,
            }),
        });
        closeItemEditor();
        await loadPantry();
        // After the reload: loadPantry clears the status line when it
        // finishes, so the confirmation is posted last to survive it.
        status(`${item.name} updated.`);
    } catch (error) {
        status(error.message, true);
    }
});

$("#item-editor-cancel").addEventListener("click", closeItemEditor);

// Tools rail (tools-to-top ruling, Nov 11): the rail buttons and the
// planner row open their forms as sheets (native <dialog>, modal).
// A scan sheet closes itself when its preview lands, so the review
// section shows in context on the page (renderReview scrolls to it).
function closeSheet(sheet) {
    if (sheet?.open) sheet.close();
}
for (const opener of document.querySelectorAll("[data-open-sheet]")) {
    opener.addEventListener("click", () => {
        const sheet = document.getElementById(opener.dataset.openSheet);
        if (sheet && !sheet.open) sheet.showModal();
    });
}
for (const sheet of document.querySelectorAll("dialog.sheet")) {
    sheet.addEventListener("click", (event) => {
        if (event.target === sheet) sheet.close();
    });
    for (const closer of sheet.querySelectorAll("[data-close-sheet]")) {
        closer.addEventListener("click", () => sheet.close());
    }
}

function renderInventory(items) {
    inventoryEl.replaceChildren();
    itemCountEl.textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
    emptyEl.classList.toggle("hidden", items.length !== 0);
    // Low-stock summary (tightened mock's warn panel, from real data):
    // one merged line naming every low item, inside the inventory head.
    const lowItems = items.filter((item) => item.stock_state === "low");
    lowstockEl.replaceChildren();
    lowstockEl.classList.toggle("hidden", lowItems.length === 0);
    if (lowItems.length) {
        const lead = document.createElement("strong");
        lead.textContent = "Low stock: ";
        const names = document.createElement("span");
        names.textContent = lowItems
            .map(
                (item) => `${item.name} (${quantityLabel(item).toLowerCase()})`,
            )
            .join(", ");
        lowstockEl.append(lead, names);
    }
    for (const item of items) {
        const row = document.createElement("div");
        row.className = `inventory-row stock-${item.stock_state}`;
        // One merged line (density law): name · quantity · location ·
        // provenance/mode — nothing is hidden at phone width.
        const main = document.createElement("div");
        main.className = "inventory-main";
        const name = document.createElement("strong");
        name.textContent = item.name;
        const meta = document.createElement("span");
        meta.className = "meta";
        // "exact" is the default quantity mode and carries no signal on
        // the row; provider identity and non-default modes stay visible.
        const detail =
            item.food_provider && item.provider_food_id
                ? `${item.food_provider} · verified identity`
                : item.quantity_mode !== "exact"
                  ? item.quantity_mode.replaceAll("_", " ")
                  : null;
        meta.textContent =
            ` · ${quantityLabel(item)} · ${LOCATION_LABELS[item.location] || item.location}` +
            (detail ? ` · ${detail}` : "");
        main.append(name, meta);
        const macroLine = servingMacroText(item.planning_profile);
        if (macroLine) {
            const macrosEl = document.createElement("span");
            macrosEl.className = "inventory-macros";
            const badge = profileSourceBadgeText(item.planning_profile);
            macrosEl.textContent = badge
                ? `${macroLine} · ${badge}`
                : macroLine;
            main.append(macrosEl);
        }
        // F6: the whole row is the edit affordance (the row is
        // ≥48px tall — the full row is the tap target, not just the
        // text block). Click / Enter / Space opens the item editor;
        // the Finished button stays a separate target and never
        // triggers it.
        main.classList.add("inventory-main-edit");
        main.tabIndex = 0;
        main.setAttribute("role", "button");
        main.setAttribute("aria-label", `Edit ${item.name}`);
        main.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openItemEditor(item);
            }
        });
        row.addEventListener("click", (event) => {
            if (event.target.closest("button")) return;
            openItemEditor(item);
        });
        const tag = document.createElement("span");
        if (item.stock_state === "low") {
            tag.className = "tag low";
            tag.textContent = "Low stock";
        } else if (item.stock_state === "depleted") {
            tag.className = "tag depleted";
            tag.textContent = "Depleted";
        } else {
            tag.className = "tag";
            tag.textContent = "On hand";
        }
        const finished = document.createElement("button");
        finished.type = "button";
        finished.className = "row-action";
        finished.textContent =
            item.stock_state === "depleted" ? "Depleted" : "Finished";
        finished.disabled = item.stock_state === "depleted";
        finished.addEventListener("click", () =>
            reconcileOperations(
                [{ action: "consume_all", inventory_item_id: item.id }],
                "correction",
            ),
        );
        row.append(main, tag, finished);
        inventoryEl.append(row);
    }
}

// Motion pass (design-authority-addendum-motion rule 2): the first
// load holds the inventory layout with skeleton rows instead of a
// "Loading Pantry…" text announcement; later reloads keep the current
// rows on screen until the new data lands. Errors still surface
// through status() exactly as before.
let pantryLoadedOnce = false;
function renderInventorySkeleton() {
    inventoryEl.replaceChildren();
    const holder = document.createElement("div");
    holder.setAttribute("role", "status");
    holder.setAttribute("aria-label", "Loading Pantry");
    for (let i = 0; i < 4; i += 1) {
        const row = document.createElement("div");
        row.className = "inventory-skeleton";
        row.setAttribute("aria-hidden", "true");
        holder.append(row);
    }
    inventoryEl.append(holder);
}

async function loadPantry() {
    if (!pantryEnabled) return;
    try {
        if (!pantryLoadedOnce) renderInventorySkeleton();
        const query = new URLSearchParams({
            scope: currentScope(),
            include_profiles: "true",
        });
        if (searchEl.value.trim()) query.set("q", searchEl.value.trim());
        if (locationFilter) query.set("location", locationFilter);
        const pantry = await api(`/api/app/pantry?${query}`);
        renderInventory(pantry.items || []);
        pantryLoadedOnce = true;
        status("");
    } catch (error) {
        status(error.message, true);
    }
}

$("#refresh").addEventListener("click", loadPantry);
scopeEl.addEventListener("change", loadPantry);
for (const chip of locationChipsEl.querySelectorAll(".fchip")) {
    chip.addEventListener("click", () => {
        locationFilter = chip.dataset.location || "";
        for (const other of locationChipsEl.querySelectorAll(".fchip")) {
            const active = other === chip;
            other.classList.toggle("on", active);
            other.setAttribute("aria-pressed", String(active));
        }
        loadPantry();
    });
}
let searchTimer;
searchEl.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadPantry, 250);
});

async function reconcileOperations(operations, sourceType = "manual") {
    try {
        status("Updating Pantry…");
        await api("/api/app/pantry/reconcile", {
            method: "POST",
            body: JSON.stringify({
                scope: currentScope(),
                source_type: sourceType,
                idempotency_key: `web-pantry:${crypto.randomUUID()}`,
                operations,
            }),
        });
        await loadPantry();
    } catch (error) {
        status(error.message, true);
    }
}

$("#manual-add").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const quantity = form.get("quantity");
    const operation = {
        action: "acquire",
        name: String(form.get("name") || "").trim(),
        location: String(form.get("location") || "unspecified"),
    };
    if (quantity !== "") operation.quantity = Number(quantity);
    if (form.get("unit")) operation.unit = String(form.get("unit"));
    await reconcileOperations([operation]);
    event.currentTarget.reset();
    closeSheet($("#sheet-add"));
});

/* ---------- Scan sheet tabs (Add vs Use, Photo vs Video) ---------- */
const scanIntentHintEl = $("#scan-intent-hint");
const scanPanePhotoEl = $("#scan-pane-photo");
const scanPaneVideoEl = $("#scan-pane-video");

function syncScanSheetUi() {
    for (const btn of document.querySelectorAll("[data-scan-intent]")) {
        const active = btn.dataset.scanIntent === scanIntent;
        btn.classList.toggle("on", active);
        btn.setAttribute("aria-selected", String(active));
    }
    for (const btn of document.querySelectorAll("[data-scan-media]")) {
        const active = btn.dataset.scanMedia === scanMedia;
        btn.classList.toggle("on", active);
        btn.setAttribute("aria-selected", String(active));
    }
    scanPanePhotoEl?.classList.toggle("hidden", scanMedia !== "photo");
    scanPaneVideoEl?.classList.toggle("hidden", scanMedia !== "video");
    if (scanIntentHintEl) {
        scanIntentHintEl.textContent =
            scanIntent === "use"
                ? "Snap a photo or short clip of the ingredients laid out to cook. Munch matches them to your Pantry and only deducts after you confirm."
                : "Record or upload a pantry, fridge, or freezer video or photo. Munch pulls serving macros automatically and processes media transiently.";
    }
    const photoBtn = $("#scan-pantry");
    const videoBtn = $("#scan-pantry-video");
    if (photoBtn) {
        photoBtn.textContent =
            scanIntent === "use" ? "Check ingredients to use" : "Review photo";
    }
    if (videoBtn) {
        videoBtn.textContent =
            scanIntent === "use" ? "Check video to use" : "Review video";
    }
}

for (const btn of document.querySelectorAll("[data-scan-intent]")) {
    btn.addEventListener("click", () => {
        scanIntent = btn.dataset.scanIntent === "use" ? "use" : "add";
        syncScanSheetUi();
    });
}
for (const btn of document.querySelectorAll("[data-scan-media]")) {
    btn.addEventListener("click", () => {
        scanMedia = btn.dataset.scanMedia === "video" ? "video" : "photo";
        syncScanSheetUi();
    });
}
syncScanSheetUi();

function closeReview() {
    reviewState = null;
    appendNextScanToReview = false;
    reviewEl.classList.add("hidden");
    reviewLinesEl.replaceChildren();
    if (reviewNotesEl) {
        reviewNotesEl.textContent = "";
        reviewNotesEl.classList.add("hidden");
    }
}

cancelReviewEl?.addEventListener("click", () => {
    closeReview();
    status("");
});

scanAddMoreEl?.addEventListener("click", () => {
    if (!reviewState || reviewState.mode !== "pantry") return;
    appendNextScanToReview = true;
    scanIntent = "add";
    syncScanSheetUi();
    const sheet = $("#sheet-scan");
    if (sheet && !sheet.open) sheet.showModal();
});

function profileFromFoodDetail(food) {
    if (!food) return null;
    const per100g = food.nutrientsPer100g || null;
    const portions = Array.isArray(food.portions) ? food.portions : [];
    const servingPortion =
        portions.find((p) => p.id !== "100g" && p.nutrients) ||
        portions[0] ||
        null;
    const hasPer100 =
        per100g &&
        (per100g.calories != null ||
            per100g.protein_g != null ||
            per100g.carbs_g != null ||
            per100g.fat_g != null);
    const basisNutrients = hasPer100
        ? per100g
        : servingPortion?.nutrients || null;
    if (!basisNutrients) return null;
    const compact = (n) => ({
        calories: n?.calories ?? null,
        protein_g: n?.protein_g ?? null,
        carbs_g: n?.carbs_g ?? null,
        fat_g: n?.fat_g ?? null,
        fiber_g: n?.fiber_g ?? null,
        sugar_g: n?.sugar_g ?? null,
        sodium_mg: n?.sodium_mg ?? null,
    });
    const servingLabel =
        servingPortion?.label || (hasPer100 ? "100 g" : "1 serving");
    const servingQuantity =
        servingPortion?.amount > 0
            ? servingPortion.amount
            : hasPer100
              ? 100
              : 1;
    const servingUnit = servingPortion?.unit || (hasPer100 ? "g" : "serving");
    const servingGrams =
        servingPortion?.gramWeight > 0
            ? servingPortion.gramWeight
            : hasPer100
              ? 100
              : null;
    const servingNutrients = compact(
        servingPortion?.nutrients || basisNutrients,
    );
    return {
        profile_status: "resolved",
        source_type: "provider",
        source_provider: food.provider || null,
        source_food_id: food.providerFoodId || null,
        match_confidence:
            typeof food.confidence === "number" ? food.confidence : 0.95,
        category: "other",
        culinary_roles: [],
        basis_quantity: hasPer100 ? 100 : servingQuantity,
        basis_unit: hasPer100 ? "g" : servingUnit,
        basis_grams: hasPer100 ? 100 : servingGrams,
        serving_label: servingLabel,
        serving_quantity: servingQuantity,
        serving_unit: servingUnit,
        serving_grams: servingGrams,
        serving: {
            label: servingLabel,
            quantity: servingQuantity,
            unit: servingUnit,
            grams: servingGrams,
            nutrients: servingNutrients,
        },
        nutrients: compact(basisNutrients),
        profile_version: 1,
    };
}

function buildReviewNotes(notes) {
    if (!reviewNotesEl) return;
    const cleaned = (notes || []).filter(Boolean);
    if (cleaned.length) {
        reviewNotesEl.textContent = cleaned.join(" ");
        reviewNotesEl.classList.remove("hidden");
    } else {
        reviewNotesEl.textContent = "";
        reviewNotesEl.classList.add("hidden");
    }
}

function normalizeReviewLine(line, mode) {
    const qtyMode =
        line.recommended_quantity_mode ||
        (line.quantity == null
            ? "presence_only"
            : mode === "receipt" || line.confidence >= 0.9
              ? "exact"
              : "approximate");
    return {
        raw_label: line.raw_label ?? null,
        name: line.name,
        brand: line.brand ?? null,
        quantity: qtyMode === "presence_only" ? null : (line.quantity ?? null),
        unit: qtyMode === "presence_only" ? null : (line.unit ?? null),
        quantity_mode: qtyMode,
        is_food: line.is_food !== false,
        confidence: typeof line.confidence === "number" ? line.confidence : 0.8,
        location: line.location || "unspecified",
        checked: line.is_food !== false && (line.confidence ?? 1) >= 0.6,
        food_provider: line.food_provider ?? null,
        provider_food_id: line.provider_food_id ?? null,
        matched_food_name: line.matched_food_name ?? null,
        is_staple: Boolean(line.is_staple),
        planning_profile: line.planning_profile ?? null,
    };
}

function renderAddReviewRows() {
    reviewLinesEl.replaceChildren();
    reviewState.lines.forEach((line, index) => {
        const row = document.createElement("div");
        row.className = "review-row";

        const top = document.createElement("div");
        top.className = "review-row-top";

        const check = document.createElement("input");
        check.type = "checkbox";
        check.dataset.index = String(index);
        check.checked = Boolean(line.checked && line.is_food);
        check.disabled = !line.is_food;
        check.addEventListener("change", () => {
            line.checked = check.checked;
        });

        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "review-name-input";
        nameInput.value = line.name;
        nameInput.maxLength = 300;
        nameInput.setAttribute("aria-label", "Item name");
        nameInput.disabled = !line.is_food;
        nameInput.addEventListener("input", () => {
            line.name = nameInput.value;
        });

        const confidence = document.createElement("span");
        confidence.className = "confidence";
        confidence.textContent = line.is_food
            ? `${Math.round(line.confidence * 100)}%`
            : "non-food";

        top.append(check, nameInput, confidence);
        row.append(top);

        if (line.is_food) {
            const controls = document.createElement("div");
            controls.className = "review-controls";

            const modeSelect = document.createElement("select");
            modeSelect.setAttribute("aria-label", "Quantity mode");
            for (const [val, label] of [
                ["presence_only", "On hand"],
                ["approximate", "Approx amount"],
                ["exact", "Exact amount"],
            ]) {
                const opt = document.createElement("option");
                opt.value = val;
                opt.textContent = label;
                modeSelect.append(opt);
            }
            modeSelect.value = line.quantity_mode;

            const qtyInput = document.createElement("input");
            qtyInput.type = "number";
            qtyInput.min = "0";
            qtyInput.step = "any";
            qtyInput.inputMode = "decimal";
            qtyInput.placeholder = "Qty";
            qtyInput.setAttribute("aria-label", "Quantity");
            qtyInput.value = line.quantity == null ? "" : String(line.quantity);

            const unitInput = document.createElement("input");
            unitInput.type = "text";
            unitInput.className = "review-unit-input";
            unitInput.maxLength = 80;
            unitInput.placeholder = "lb / oz / ct";
            unitInput.setAttribute("aria-label", "Unit");
            unitInput.value = line.unit || "";

            const syncQtyVisibility = () => {
                const isPresence = line.quantity_mode === "presence_only";
                qtyInput.classList.toggle("hidden", isPresence);
                unitInput.classList.toggle("hidden", isPresence);
            };
            syncQtyVisibility();

            modeSelect.addEventListener("change", () => {
                line.quantity_mode = modeSelect.value;
                if (line.quantity_mode === "presence_only") {
                    line.quantity = null;
                    line.unit = null;
                    qtyInput.value = "";
                    unitInput.value = "";
                }
                syncQtyVisibility();
            });
            qtyInput.addEventListener("input", () => {
                const raw = qtyInput.value.trim();
                line.quantity = raw === "" ? null : Number(raw);
            });
            unitInput.addEventListener("input", () => {
                line.unit = unitInput.value.trim() || null;
            });

            const locSelect = document.createElement("select");
            locSelect.setAttribute("aria-label", "Storage location");
            for (const [val, label] of [
                ["pantry", "Pantry"],
                ["fridge", "Fridge"],
                ["freezer", "Freezer"],
                ["unspecified", "Unsorted"],
            ]) {
                const opt = document.createElement("option");
                opt.value = val;
                opt.textContent = label;
                locSelect.append(opt);
            }
            locSelect.value = line.location || "unspecified";
            locSelect.addEventListener("change", () => {
                line.location = locSelect.value;
            });

            controls.append(modeSelect, qtyInput, unitInput, locSelect);
            row.append(controls);

            // Per-serving macros + provenance + Swap Match + identity review hint
            const metaLine = document.createElement("div");
            metaLine.className = "review-meta-line";

            const macroSpan = document.createElement("span");
            const badgeSpan = document.createElement("span");
            const refreshMacroLine = () => {
                const text = servingMacroText(line.planning_profile);
                macroSpan.textContent =
                    text || "Macros unresolved — swap match to link a food";
                const badge = profileSourceBadgeText(line.planning_profile);
                badgeSpan.className =
                    line.planning_profile?.source_type === "model_estimate"
                        ? "source-badge estimated"
                        : "source-badge";
                badgeSpan.textContent = badge || "";
                badgeSpan.classList.toggle("hidden", !badge);
            };
            refreshMacroLine();

            const swapBtn = document.createElement("button");
            swapBtn.type = "button";
            swapBtn.className = "use-pill";
            swapBtn.textContent = "Swap match";

            const swapPanel = document.createElement("div");
            swapPanel.className = "swap-match-panel hidden";
            const swapRow = document.createElement("div");
            swapRow.className = "swap-match-row";
            const swapInput = document.createElement("input");
            swapInput.type = "search";
            swapInput.value = line.name;
            swapInput.placeholder = "Search USDA / Open Food Facts…";
            const swapGo = document.createElement("button");
            swapGo.type = "button";
            swapGo.className = "use-pill active";
            swapGo.textContent = "Search";
            swapRow.append(swapInput, swapGo);
            const swapResults = document.createElement("div");
            swapResults.className = "swap-match-results";
            swapPanel.append(swapRow, swapResults);

            const runSwapSearch = async () => {
                const q = swapInput.value.trim();
                if (!q) return;
                swapResults.replaceChildren();
                const loading = document.createElement("span");
                loading.className = "note";
                loading.textContent = "Searching foods…";
                swapResults.append(loading);
                try {
                    const data = await api(
                        `/api/app/food-search?query=${encodeURIComponent(q)}&limit=6`,
                    );
                    swapResults.replaceChildren();
                    const candidates = data?.candidates || [];
                    if (!candidates.length) {
                        const none = document.createElement("span");
                        none.className = "note";
                        none.textContent = "No matching foods found.";
                        swapResults.append(none);
                        return;
                    }
                    for (const cand of candidates) {
                        const optBtn = document.createElement("button");
                        optBtn.type = "button";
                        optBtn.className = "swap-match-option";
                        const title = [cand.brand, cand.name]
                            .filter(Boolean)
                            .join(" — ");
                        const calText =
                            cand.default_portion?.calories != null
                                ? ` · ${Math.round(cand.default_portion.calories)} kcal / ${cand.default_portion.label || "serving"}`
                                : "";
                        optBtn.textContent = `${title}${calText}`;
                        optBtn.addEventListener("click", async () => {
                            optBtn.disabled = true;
                            try {
                                const detail = await api(
                                    `/api/app/food-details?candidate_id=${encodeURIComponent(cand.candidate_id)}`,
                                );
                                const profile = profileFromFoodDetail(
                                    detail?.food,
                                );
                                if (profile) {
                                    line.planning_profile = profile;
                                    line.food_provider =
                                        detail.food.provider || null;
                                    line.provider_food_id =
                                        detail.food.providerFoodId || null;
                                    line.matched_food_name =
                                        detail.food.name || line.name;
                                    refreshMacroLine();
                                    swapPanel.classList.add("hidden");
                                }
                            } catch (err) {
                                status(err.message, true);
                            } finally {
                                optBtn.disabled = false;
                            }
                        });
                        swapResults.append(optBtn);
                    }
                } catch (err) {
                    swapResults.replaceChildren();
                    const errEl = document.createElement("span");
                    errEl.className = "note";
                    errEl.textContent = err.message || "Search failed.";
                    swapResults.append(errEl);
                }
            };

            swapBtn.addEventListener("click", () => {
                const opening = swapPanel.classList.contains("hidden");
                swapPanel.classList.toggle("hidden", !opening);
                if (opening) {
                    swapInput.value = line.name;
                    void runSwapSearch();
                }
            });
            swapGo.addEventListener("click", () => void runSwapSearch());
            swapInput.addEventListener("keydown", (event) => {
                if (event.key === "Enter") {
                    event.preventDefault();
                    void runSwapSearch();
                }
            });

            metaLine.append(badgeSpan, macroSpan, swapBtn);

            const idReview = reviewState.identityReviews?.[index];
            if (idReview?.matched_item_name) {
                const mergeHint = document.createElement("span");
                mergeHint.className = "note";
                mergeHint.textContent = `Matches existing "${idReview.matched_item_name}" in Pantry`;
                metaLine.append(mergeHint);
            }

            row.append(metaLine, swapPanel);
        }

        reviewLinesEl.append(row);
    });
}

function renderReview(
    mode,
    preview,
    sourceLabel,
    identityReviews = null,
    { append = false } = {},
) {
    const incomingLines = (preview.lines || []).map((line) =>
        normalizeReviewLine(line, mode),
    );
    if (append && reviewState && reviewState.mode === mode) {
        const offset = reviewState.lines.length;
        reviewState.lines.push(...incomingLines);
        reviewState.notes = [
            ...(reviewState.notes || []),
            ...(preview.notes || []),
        ];
        if (identityReviews) {
            reviewState.identityReviews = reviewState.identityReviews || {};
            for (const [k, v] of Object.entries(identityReviews)) {
                reviewState.identityReviews[Number(k) + offset] = v;
            }
        }
    } else {
        reviewState = {
            mode,
            lines: incomingLines,
            notes: preview.notes || [],
            sourceLabel,
            identityReviews: identityReviews || {},
            idempotencyKey: `${mode}:${crypto.randomUUID()}`,
        };
    }
    if (reviewEyebrowEl) reviewEyebrowEl.textContent = "Review";
    reviewTitleEl.textContent =
        mode === "receipt"
            ? "Receipt items"
            : `Detected Pantry items (${reviewState.lines.filter((l) => l.is_food).length})`;
    applyReviewEl.textContent = "Apply confirmed items";
    scanAddMoreEl?.classList.toggle("hidden", mode !== "pantry");
    buildReviewNotes(reviewState.notes);
    renderAddReviewRows();
    reviewEl.classList.remove("hidden");
    reviewEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderUseReview(result) {
    const items = (result.matched || []).map((entry) => ({
        ...entry,
        selected_action: entry.default_action || "keep",
        use_quantity: entry.suggested_use_quantity,
    }));
    reviewState = {
        mode: "use",
        matched: items,
        unmatched: result.unmatched || [],
        notes: result.notes || [],
        idempotencyKey: `pantry-use:${crypto.randomUUID()}`,
    };
    if (reviewEyebrowEl) reviewEyebrowEl.textContent = "Use from Pantry";
    reviewTitleEl.textContent = items.length
        ? `Confirm deductions (${items.length} matched)`
        : "No matching Pantry items found";
    applyReviewEl.textContent = "Confirm deductions";
    scanAddMoreEl?.classList.add("hidden");
    buildReviewNotes(reviewState.notes);
    reviewLinesEl.replaceChildren();

    if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent =
            "None of the detected ingredients matched items currently in your Pantry.";
        reviewLinesEl.append(empty);
    }

    items.forEach((entry) => {
        const row = document.createElement("div");
        row.className = "review-row";
        const isPresence =
            entry.quantity_mode === "presence_only" ||
            entry.current_quantity == null;

        const top = document.createElement("div");
        top.className = "review-row-top";
        const title = document.createElement("span");
        title.className = "review-name";
        title.textContent = entry.pantry_name;
        const onHand = document.createElement("span");
        onHand.className = "confidence";
        onHand.textContent = isPresence
            ? `On hand · ${LOCATION_LABELS[entry.location] || entry.location}`
            : `${formatRecipeQuantity(entry.current_quantity, entry.current_unit) ?? entry.current_quantity}${entry.current_unit ? ` ${entry.current_unit}` : ""} on hand · ${LOCATION_LABELS[entry.location] || entry.location}`;
        top.append(title, onHand);
        row.append(top);

        const controls = document.createElement("div");
        controls.className = "review-controls";

        if (isPresence) {
            // Staples / presence-only items: NEVER ask for numeric grams.
            // Simple 3-way pills: Still have some / Running low / Finished.
            const pills = document.createElement("div");
            pills.className = "use-pills";
            const choices = [
                { action: "keep", label: "Still have some", warn: false },
                { action: "mark_low", label: "Running low", warn: false },
                { action: "consume_all", label: "Finished", warn: true },
            ];
            const buttons = choices.map((choice) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = `use-pill${choice.warn ? " warn" : ""}`;
                btn.textContent = choice.label;
                btn.addEventListener("click", () => {
                    entry.selected_action = choice.action;
                    syncPills();
                });
                return { btn, action: choice.action };
            });
            const syncPills = () => {
                for (const { btn, action } of buttons) {
                    btn.classList.toggle(
                        "active",
                        entry.selected_action === action,
                    );
                }
            };
            syncPills();
            for (const { btn } of buttons) pills.append(btn);
            controls.append(pills);
        } else {
            // Weighed / counted items: numeric Use input + Half / All / Skip pills + live before -> after.
            const qtyInput = document.createElement("input");
            qtyInput.type = "number";
            qtyInput.min = "0";
            qtyInput.step = "any";
            qtyInput.inputMode = "decimal";
            qtyInput.setAttribute(
                "aria-label",
                `Amount of ${entry.pantry_name} to deduct`,
            );
            qtyInput.value =
                entry.use_quantity == null ? "" : String(entry.use_quantity);

            const unitSpan = document.createElement("span");
            unitSpan.className = "review-qty";
            unitSpan.textContent =
                entry.suggested_use_unit || entry.current_unit || "";

            const remainderEl = document.createElement("span");
            remainderEl.className = "use-remainder";

            const pills = document.createElement("div");
            pills.className = "use-pills";
            const halfBtn = document.createElement("button");
            halfBtn.type = "button";
            halfBtn.className = "use-pill";
            halfBtn.textContent = "Half";
            const allBtn = document.createElement("button");
            allBtn.type = "button";
            allBtn.className = "use-pill warn";
            allBtn.textContent = "All";
            const skipBtn = document.createElement("button");
            skipBtn.type = "button";
            skipBtn.className = "use-pill";
            skipBtn.textContent = "Skip";

            const syncWeighed = () => {
                const cur = Number(entry.current_quantity);
                const unit = entry.current_unit ? ` ${entry.current_unit}` : "";
                if (entry.selected_action === "keep") {
                    remainderEl.textContent = `Kept at ${cur}${unit}`;
                } else if (entry.selected_action === "consume_all") {
                    remainderEl.textContent = "→ Finished (0 left)";
                } else {
                    const useAmt = Number(entry.use_quantity);
                    if (Number.isFinite(useAmt) && useAmt > 0) {
                        const left = Math.max(
                            0,
                            Math.round((cur - useAmt) * 1000) / 1000,
                        );
                        remainderEl.textContent =
                            left <= 0
                                ? "→ Finished (0 left)"
                                : `→ ${left}${unit} left`;
                    } else {
                        remainderEl.textContent =
                            "Enter amount or pick Half / All";
                    }
                }
                allBtn.classList.toggle(
                    "active",
                    entry.selected_action === "consume_all",
                );
                skipBtn.classList.toggle(
                    "active",
                    entry.selected_action === "keep",
                );
                halfBtn.classList.toggle(
                    "active",
                    entry.selected_action === "consume" &&
                        Math.abs(
                            Number(entry.use_quantity) -
                                Math.round((cur / 2) * 100) / 100,
                        ) < 0.01,
                );
            };

            qtyInput.addEventListener("input", () => {
                const raw = qtyInput.value.trim();
                const num = Number(raw);
                if (raw === "" || !Number.isFinite(num) || num <= 0) {
                    entry.use_quantity = null;
                    entry.selected_action = "keep";
                } else if (num >= Number(entry.current_quantity)) {
                    entry.use_quantity = Number(entry.current_quantity);
                    entry.selected_action = "consume_all";
                } else {
                    entry.use_quantity = num;
                    entry.selected_action = "consume";
                }
                syncWeighed();
            });
            halfBtn.addEventListener("click", () => {
                const half =
                    Math.round((Number(entry.current_quantity) / 2) * 100) /
                    100;
                entry.use_quantity = half;
                entry.selected_action = "consume";
                qtyInput.value = String(half);
                syncWeighed();
            });
            allBtn.addEventListener("click", () => {
                entry.use_quantity = Number(entry.current_quantity);
                entry.selected_action = "consume_all";
                qtyInput.value = String(entry.current_quantity);
                syncWeighed();
            });
            skipBtn.addEventListener("click", () => {
                entry.use_quantity = null;
                entry.selected_action = "keep";
                qtyInput.value = "";
                syncWeighed();
            });

            syncWeighed();
            pills.append(halfBtn, allBtn, skipBtn);
            controls.append(qtyInput, unitSpan, pills, remainderEl);
        }

        row.append(controls);
        reviewLinesEl.append(row);
    });

    if (reviewState.unmatched.length > 0) {
        const block = document.createElement("div");
        block.className = "use-unmatched-block";
        block.textContent = `Not in Pantry (skipped): ${reviewState.unmatched.map((u) => u.detected_name).join(", ")}`;
        reviewLinesEl.append(block);
    }

    reviewEl.classList.remove("hidden");
    reviewEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function previewImage(input, endpoint, mode) {
    const rawFile = input.files?.[0];
    if (!rawFile) return status("Choose an image first.", true);
    try {
        status("Preparing photo…");
        const file = await downscaleImageFile(rawFile);
        if (file.size > 8 * 1024 * 1024)
            return status("Image exceeds the 8 MB Pantry limit.", true);
        const form = new FormData();
        form.append("file", file);
        form.append("scope", currentScope());
        const targetEndpoint =
            mode === "pantry" && scanIntent === "use"
                ? "/api/app/pantry/use-preview"
                : endpoint;
        status(
            targetEndpoint.endsWith("use-preview")
                ? "Matching ingredients against your Pantry…"
                : "Analyzing photo and looking up serving macros…",
        );
        const result = await api(targetEndpoint, {
            method: "POST",
            body: form,
        });
        if (targetEndpoint.endsWith("use-preview")) {
            appendNextScanToReview = false;
            renderUseReview(result);
            closeSheet(input.closest("dialog.sheet"));
            status("Review deductions before confirming.");
        } else {
            const append = appendNextScanToReview && mode === "pantry";
            appendNextScanToReview = false;
            renderReview(
                mode,
                result.preview,
                file.name,
                result.pantry_identity_reviews,
                { append },
            );
            closeSheet(input.closest("dialog.sheet"));
            status(
                "Review detected items, amounts, and serving macros before applying.",
            );
        }
    } catch (error) {
        appendNextScanToReview = false;
        status(error.message, true);
    }
}

async function previewVideo(input) {
    const file = input.files?.[0];
    if (!file) return status("Record or choose a video first.", true);
    if (!isSupportedVideoFile(file)) {
        return status(
            "Unsupported video format. Please use MP4, MOV, or WebM.",
            true,
        );
    }
    const endpoint =
        scanIntent === "use"
            ? "/api/app/pantry/use-preview"
            : "/api/app/pantry/video-preview";
    const form = new FormData();
    form.append("scope", currentScope());
    try {
        if (file.size <= VIDEO_MAX_BYTES) {
            form.append("file", file);
            status(
                scanIntent === "use"
                    ? "Analyzing prep video against your Pantry…"
                    : "Analyzing walkthrough video and looking up serving macros…",
            );
        } else {
            status("Extracting key frames from large video…");
            const frames = await extractVideoKeyframes(file, {
                maxFrames: 14,
                onProgress: (done, total) =>
                    status(`Extracting video frames (${done}/${total})…`),
            });
            for (const frame of frames) form.append("frames", frame);
            status(
                scanIntent === "use"
                    ? "Matching extracted frames against your Pantry…"
                    : "Analyzing video frames and looking up serving macros…",
            );
        }
        const result = await api(endpoint, { method: "POST", body: form });
        if (scanIntent === "use") {
            appendNextScanToReview = false;
            renderUseReview(result);
            closeSheet(input.closest("dialog.sheet"));
            status("Review deductions before confirming.");
        } else {
            const append = appendNextScanToReview;
            appendNextScanToReview = false;
            renderReview(
                "pantry",
                result.preview,
                file.name,
                result.pantry_identity_reviews,
                { append },
            );
            closeSheet(input.closest("dialog.sheet"));
            status(
                "Review detected items, amounts, and serving macros before applying.",
            );
        }
    } catch (error) {
        appendNextScanToReview = false;
        status(error.message, true);
    }
}

$("#scan-pantry").addEventListener("click", () =>
    previewImage($("#pantry-photo"), "/api/app/pantry/scan-preview", "pantry"),
);
$("#scan-pantry-video")?.addEventListener("click", () =>
    previewVideo($("#pantry-video")),
);
$("#scan-receipt").addEventListener("click", () =>
    previewImage(
        $("#receipt-photo"),
        "/api/app/purchases/receipt-preview",
        "receipt",
    ),
);

applyReviewEl.addEventListener("click", async () => {
    if (!reviewState) return;
    applyReviewEl.disabled = true;
    try {
        if (reviewState.mode === "use") {
            const operations = [];
            for (const entry of reviewState.matched) {
                if (entry.selected_action === "keep") continue;
                if (entry.selected_action === "mark_low") {
                    operations.push({
                        action: "mark_low",
                        inventory_item_id: entry.inventory_item_id,
                    });
                } else if (entry.selected_action === "consume_all") {
                    operations.push({
                        action: "consume_all",
                        inventory_item_id: entry.inventory_item_id,
                    });
                } else if (
                    entry.selected_action === "consume" &&
                    Number(entry.use_quantity) > 0
                ) {
                    operations.push({
                        action: "consume",
                        inventory_item_id: entry.inventory_item_id,
                        quantity: Number(entry.use_quantity),
                        ...(entry.current_unit
                            ? { unit: entry.current_unit }
                            : {}),
                    });
                }
            }
            if (!operations.length) {
                return status("No Pantry deductions selected.", true);
            }
            status("Updating Pantry stock…");
            await api("/api/app/pantry/reconcile", {
                method: "POST",
                body: JSON.stringify({
                    scope: currentScope(),
                    source_type: "meal_reconciliation",
                    idempotency_key: reviewState.idempotencyKey,
                    operations,
                }),
            });
            closeReview();
            await loadPantry();
            status(
                `Updated ${operations.length} Pantry item${operations.length === 1 ? "" : "s"}.`,
            );
            return;
        }

        if (reviewState.mode === "pantry") {
            const operations = reviewState.lines
                .filter(
                    (line) => line.is_food && line.checked && line.name.trim(),
                )
                .map((line) => {
                    const isPresence =
                        line.quantity_mode === "presence_only" ||
                        line.quantity == null ||
                        !(Number(line.quantity) > 0);
                    return {
                        action: "acquire",
                        name: line.name.trim(),
                        ...(isPresence
                            ? {}
                            : { quantity: Number(line.quantity) }),
                        ...(!isPresence && line.unit
                            ? { unit: line.unit }
                            : {}),
                        location: line.location || "unspecified",
                        confidence: line.confidence,
                        quantity_mode: isPresence
                            ? "presence_only"
                            : line.quantity_mode || "approximate",
                        ...(line.food_provider
                            ? { food_provider: line.food_provider }
                            : {}),
                        ...(line.provider_food_id
                            ? { provider_food_id: line.provider_food_id }
                            : {}),
                        ...(line.planning_profile
                            ? { resolved_profile: line.planning_profile }
                            : {}),
                    };
                });
            if (!operations.length)
                return status("Select at least one detected food.", true);
            status("Saving items and serving macros to Pantry…");
            // Chunk into batches of 100 to respect reconcilePantry's batch cap.
            for (let offset = 0; offset < operations.length; offset += 100) {
                const batch = operations.slice(offset, offset + 100);
                await api("/api/app/pantry/reconcile", {
                    method: "POST",
                    body: JSON.stringify({
                        scope: currentScope(),
                        source_type: "pantry_scan",
                        idempotency_key:
                            offset === 0
                                ? reviewState.idempotencyKey
                                : `${reviewState.idempotencyKey}:part${offset}`,
                        operations: batch,
                    }),
                });
            }
            closeReview();
            await loadPantry();
            status(
                `${operations.length} detected item${operations.length === 1 ? "" : "s"} added to Pantry.`,
            );
        } else {
            const lines = reviewState.lines.map((line) => ({
                raw_label: line.raw_label,
                name: line.name.trim() || line.name,
                quantity:
                    line.quantity_mode === "presence_only"
                        ? null
                        : line.quantity,
                unit: line.quantity_mode === "presence_only" ? null : line.unit,
                food_provider: line.food_provider || undefined,
                provider_food_id: line.provider_food_id || undefined,
                confidence: line.confidence,
                is_food: line.is_food,
                confirmed: Boolean(line.checked),
                location: line.location,
            }));
            const result = await api("/api/app/purchases/reconcile", {
                method: "POST",
                body: JSON.stringify({
                    scope: currentScope(),
                    idempotency_key: reviewState.idempotencyKey,
                    source_label: reviewState.sourceLabel,
                    lines,
                }),
            });
            closeReview();
            await loadPantry();
            status(
                `Receipt reconciled: ${result.summary.groceryMatched} Grocery match${result.summary.groceryMatched === 1 ? "" : "es"}, ${result.summary.inventoryAdded} new Pantry acquisition${result.summary.inventoryAdded === 1 ? "" : "s"}${result.summary.needsReview ? `, ${result.summary.needsReview} left unresolved` : ""}.`,
            );
        }
    } catch (error) {
        status(error.message, true);
    } finally {
        applyReviewEl.disabled = false;
    }
});

function addTextList(parent, label, values) {
    if (!Array.isArray(values) || values.length === 0) return;
    const block = document.createElement("div");
    block.className = "idea-detail";
    const title = document.createElement("strong");
    title.textContent = label;
    const text = document.createElement("span");
    text.textContent = values.join(", ");
    block.append(title, text);
    parent.append(block);
}

function renderMealIdeas(result) {
    mealIdeasEl.replaceChildren();
    const candidates = result?.candidates || [];
    for (const candidate of candidates) {
        const card = document.createElement("article");
        card.className = "meal-idea-card";

        const head = document.createElement("div");
        head.className = "meal-idea-head";
        const titleWrap = document.createElement("div");
        const title = document.createElement("h3");
        title.textContent = candidate.name;
        const description = document.createElement("p");
        description.className = "muted";
        description.textContent = candidate.description;
        titleWrap.append(title, description);
        const badge = document.createElement("span");
        badge.className = "pill";
        badge.textContent =
            candidate.source === "saved_recipe"
                ? "Saved recipe"
                : candidate.readiness.replaceAll("_", " ");
        head.append(titleWrap, badge);
        card.append(head);

        const metrics = document.createElement("div");
        metrics.className = "idea-metrics";
        const nutrition = candidate.estimated_nutrition || {};
        const metricValues = [
            nutrition.protein_g == null
                ? null
                : `${Math.round(nutrition.protein_g)} g protein`,
            nutrition.calories == null
                ? null
                : `~${Math.round(nutrition.calories)} kcal`,
            candidate.total_minutes == null
                ? null
                : `${candidate.total_minutes} min`,
        ].filter(Boolean);
        for (const value of metricValues) {
            const metric = document.createElement("span");
            metric.textContent = value;
            metrics.append(metric);
        }
        if (metricValues.length) card.append(metrics);

        addTextList(card, "Flavor system", candidate.flavor_system);
        addTextList(card, "On hand", candidate.on_hand_ingredients);
        addTextList(card, "Assumed staples", candidate.assumed_staples);
        addTextList(card, "Missing", candidate.missing_required);
        addTextList(card, "Optional", candidate.missing_optional);
        addTextList(card, "Why it fits", candidate.why_it_fits);
        mealIdeasEl.append(card);
    }
    if (!candidates.length) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent =
            "No grounded meal ideas were returned for this Pantry.";
        mealIdeasEl.append(empty);
    }
}

mealIdeaForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(mealIdeaForm);
    const staples = String(form.get("assumed_staples") || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, 20);
    const maxMinutes = String(form.get("max_minutes") || "").trim();
    const button = $("#plan-meal");
    button.disabled = true;
    mealIdeasEl.replaceChildren();
    mealStatus(
        "Looking across your Pantry, fridge, freezer, seasonings, sauces, and saved recipes…",
    );
    try {
        const payload = await api("/api/app/pantry/meal-ideas", {
            method: "POST",
            body: JSON.stringify({
                scope: currentScope(),
                goal: String(form.get("goal") || "balanced"),
                meal_type: String(form.get("meal_type") || "dinner"),
                servings: Number(form.get("servings") || 2),
                ...(maxMinutes ? { max_minutes: Number(maxMinutes) } : {}),
                allow_missing_items: Number(
                    form.get("allow_missing_items") || 0,
                ),
                assumed_staples: staples,
            }),
        });
        renderMealIdeas(payload.result);
        const count = payload.result?.candidates?.length || 0;
        mealStatus(
            `Considered ${payload.context_summary?.pantry_items ?? "your"} Pantry items and ${payload.context_summary?.saved_recipe_candidates ?? 0} saved-recipe candidates; returned ${count} grounded meal idea${count === 1 ? "" : "s"}.`,
        );
    } catch (error) {
        const message =
            error.status === 503
                ? "Kitchen planning is not enabled on this Munch deployment yet."
                : error.message;
        mealStatus(message, true);
    } finally {
        button.disabled = false;
    }
});

// The feature-flag check runs first: on a Pantry-off account it has
// already redirected to Today, and the workspace never loads.
void applyFeatureFlags().then((pantryOn) => {
    if (pantryOn) loadSettings();
});
