import { Hono, type Context } from "hono";
import { requireSameOrigin } from "../accounts/csrf.js";
import { requireWebSession } from "../accounts/session.js";
import {
    resolveRequestMunchCapabilities,
    type MunchCapabilities,
} from "../billing/capabilities.js";
import { previewPantryDrawdown } from "./drawdown.js";
import { groundPantryPreviewLines } from "./grounding.js";
import { generatePantryMealIdeas } from "./meal-ideas.js";
import { getPantryPlanningContext } from "./meal-planning.js";
import {
    classifyPantryFood,
    enrichPantryItemsBestEffort,
    PANTRY_PLANNING_PROFILE_VERSION,
    pantryPlanningEnabled,
    persistResolvedPantryProfilesBestEffort,
    type PantryPlanningProfile,
} from "./planning-profile.js";
import { featureModuleEnabled } from "../feature-modules.js";
import { getFeatureModules } from "../feature-modules-repository.js";
import {
    getPantry,
    reconcilePantry,
    reconcilePurchase,
    type InventoryLocation,
    type InventoryScope,
    type PantryOperation,
    type PurchaseLineInput,
} from "./repository.js";
import {
    MAX_PANTRY_FRAMES_TOTAL_BYTES,
    MAX_PANTRY_VIDEO_BYTES,
    MAX_PANTRY_VIDEO_FRAMES,
    previewInventoryFrames,
    previewInventoryImage,
    previewInventoryVideo,
} from "./vision.js";
import { decisionsConfig } from "../decisions/config.js";
import {
    attachPantryIdentityReviews,
    type PantryIdentityResolution,
} from "../decisions/pantry-match.js";

function privateJson(c: Context, data: unknown, status = 200) {
    return c.json(data, status as 200, {
        "Cache-Control": "no-store, private",
        Pragma: "no-cache",
    });
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`${label} must be an object`);
    }
    return value as Record<string, unknown>;
}

/**
 * Request context for Pantry routes. Pantry is free for every account
 * (Amendment D): capabilities are resolved only to authorize the
 * household scope, never to wall the personal workspace or its AI
 * features behind Premium.
 */
async function pantryContext(c: Context) {
    const userId = c.get("munchUserId") as string;
    const capabilities = await resolveRequestMunchCapabilities(c, userId);
    return { userId, capabilities };
}

/** The one Pantry gate: the Settings feature-module flag (Nov 11). */
async function pantryModuleOn(userId: string): Promise<boolean> {
    return featureModuleEnabled(await getFeatureModules(userId), "pantry");
}

function scopeFromValue(
    value: unknown,
    capabilities: MunchCapabilities,
    write: boolean,
): InventoryScope {
    const scope = value ?? "personal";
    if (scope === "personal") return { type: "personal" };
    if (scope !== "household")
        throw new Error("Pantry scope must be personal or household");
    if (
        !capabilities.household ||
        (write ? !capabilities.householdWrite : !capabilities.householdRead)
    ) {
        throw new Error("Household Pantry access is unavailable");
    }
    return {
        type: "household",
        householdId: capabilities.household.householdId,
    };
}

function locationValue(value: unknown): InventoryLocation | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    if (
        value === "pantry" ||
        value === "fridge" ||
        value === "freezer" ||
        value === "unspecified"
    ) {
        return value;
    }
    throw new Error("Invalid Pantry location");
}

function numberValue(
    value: unknown,
    label: string,
    allowZero = false,
): number | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
        throw new Error(`${label} is invalid`);
    }
    return parsed;
}

function pantryOperations(value: unknown): PantryOperation[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
        throw new Error("Pantry operations must contain 1 to 100 items");
    }
    return value.map((raw) => {
        const body = objectValue(raw, "Pantry operation");
        const action = body.action;
        const confidence = numberValue(
            body.confidence,
            "Pantry confidence",
            true,
        );
        if (action === "acquire") {
            if (typeof body.name !== "string" || !body.name.trim())
                throw new Error("Pantry acquisition name is required");
            return {
                action,
                name: body.name,
                quantity: numberValue(body.quantity, "Pantry quantity", true),
                unit: typeof body.unit === "string" ? body.unit : undefined,
                quantityMode:
                    body.quantity_mode === "exact" ||
                    body.quantity_mode === "approximate" ||
                    body.quantity_mode === "presence_only"
                        ? body.quantity_mode
                        : undefined,
                location: locationValue(body.location),
                foodProvider:
                    typeof body.food_provider === "string"
                        ? body.food_provider
                        : undefined,
                providerFoodId:
                    typeof body.provider_food_id === "string"
                        ? body.provider_food_id
                        : undefined,
                barcode:
                    typeof body.barcode === "string" ? body.barcode : undefined,
                note: typeof body.note === "string" ? body.note : undefined,
                confidence,
            };
        }
        const itemId =
            typeof body.inventory_item_id === "string"
                ? body.inventory_item_id
                : "";
        if (!itemId) throw new Error("Pantry inventory_item_id is required");
        if (action === "consume") {
            const quantity = numberValue(
                body.quantity,
                "Pantry consumption quantity",
            );
            if (!quantity)
                throw new Error("Pantry consumption quantity is required");
            return {
                action,
                inventoryItemId: itemId,
                quantity,
                unit: typeof body.unit === "string" ? body.unit : undefined,
                confidence,
            };
        }
        if (
            action === "consume_all" ||
            action === "mark_depleted" ||
            action === "discard" ||
            action === "mark_low"
        ) {
            return { action, inventoryItemId: itemId, confidence };
        }
        if (action === "move") {
            const location = locationValue(body.location);
            if (!location) throw new Error("Pantry move location is required");
            return { action, inventoryItemId: itemId, location, confidence };
        }
        if (action === "correct") {
            return {
                action,
                inventoryItemId: itemId,
                quantity:
                    body.quantity === null
                        ? null
                        : numberValue(
                              body.quantity,
                              "Pantry correction quantity",
                              true,
                          ),
                unit:
                    body.unit === null
                        ? null
                        : typeof body.unit === "string"
                          ? body.unit
                          : undefined,
                quantityMode:
                    body.quantity_mode === "exact" ||
                    body.quantity_mode === "approximate" ||
                    body.quantity_mode === "presence_only"
                        ? body.quantity_mode
                        : undefined,
                stockState:
                    body.stock_state === "available" ||
                    body.stock_state === "low" ||
                    body.stock_state === "depleted"
                        ? body.stock_state
                        : undefined,
                note:
                    body.note === null
                        ? null
                        : typeof body.note === "string"
                          ? body.note
                          : undefined,
                confidence,
            };
        }
        throw new Error("Unsupported Pantry operation");
    });
}

export function purchaseLines(value: unknown): PurchaseLineInput[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 200) {
        throw new Error("Purchase lines must contain 1 to 200 items");
    }
    return value.map((raw) => {
        const body = objectValue(raw, "Purchase line");
        if (typeof body.name !== "string" || !body.name.trim())
            throw new Error("Purchase line name is required");
        return {
            rawLabel:
                typeof body.raw_label === "string" ? body.raw_label : undefined,
            name: body.name,
            quantity: numberValue(body.quantity, "Purchase quantity"),
            unit: typeof body.unit === "string" ? body.unit : undefined,
            foodProvider:
                typeof body.food_provider === "string"
                    ? body.food_provider
                    : undefined,
            providerFoodId:
                typeof body.provider_food_id === "string"
                    ? body.provider_food_id
                    : undefined,
            confidence: numberValue(
                body.confidence,
                "Purchase confidence",
                true,
            ),
            isFood:
                typeof body.is_food === "boolean" ? body.is_food : undefined,
            confirmed:
                typeof body.confirmed === "boolean"
                    ? body.confirmed
                    : undefined,
            location: locationValue(body.location),
        };
    });
}

export function createInventoryRouter(): Hono {
    const app = new Hono();

    app.get("/app/pantry", async (c) =>
        c.html(await Bun.file("./public/app.html").text(), 200, {
            "Cache-Control": "no-store, private",
        }),
    );
    app.get("/pantry-view.js", async (c) =>
        c.body(await Bun.file("./public/pantry-view.js").text(), 200, {
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
        }),
    );
    app.get("/pantry.js", async (c) =>
        c.body(await Bun.file("./public/pantry.js").text(), 200, {
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
        }),
    );
    app.get("/pantry.css", async (c) =>
        c.body(await Bun.file("./public/pantry.css").text(), 200, {
            "Content-Type": "text/css; charset=utf-8",
            "Cache-Control": "no-cache",
        }),
    );

    app.use("/api/app/pantry", requireWebSession);
    app.use("/api/app/pantry/*", requireWebSession);
    app.use("/api/app/purchases/*", requireWebSession);

    // Pantry enablement is the Settings feature-module flag (Nov 11):
    // the legacy per-page "Use Pantry" switch and its PATCH endpoint
    // are gone, and `enabled` here simply reports the module flag so
    // the Pantry page can render its workspace. The response shape is
    // unchanged.
    app.get("/api/app/pantry/settings", async (c) => {
        const context = await pantryContext(c);
        return privateJson(c, {
            enabled: featureModuleEnabled(
                await getFeatureModules(context.userId),
                "pantry",
            ),
            household_available: Boolean(context.capabilities.householdRead),
        });
    });

    app.get("/api/app/pantry", async (c) => {
        const context = await pantryContext(c);
        const scope = scopeFromValue(
            c.req.query("scope"),
            context.capabilities,
            false,
        );
        const candidates = (c.req.query("candidates") ?? "")
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
            .slice(0, 30);
        const detailLevel = c.req.query("detail_level") ?? "basic";
        if (detailLevel !== "basic" && detailLevel !== "planning") {
            throw new Error("Invalid Pantry detail level");
        }
        const pantry =
            detailLevel === "planning" && pantryPlanningEnabled()
                ? await getPantryPlanningContext({
                      userId: context.userId,
                      scope,
                      query: c.req.query("q"),
                      location: locationValue(c.req.query("location")),
                      limit: 200,
                  })
                : await getPantry({
                      userId: context.userId,
                      scope,
                      query: c.req.query("q"),
                      candidateNames: candidates,
                      location: locationValue(c.req.query("location")),
                      includeDepleted:
                          c.req.query("include_depleted") === "true",
                      includeProfiles:
                          c.req.query("include_profiles") === "true",
                  });
        return privateJson(c, pantry);
    });

    function parseResolvedProfileDraft(
        raw: unknown,
        inventoryItemId: string,
        itemName: string,
    ): Omit<PantryPlanningProfile, "updated_at" | "enriched_at"> | null {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const body = raw as Record<string, unknown>;
        const sourceType = body.source_type;
        if (
            sourceType !== "provider" &&
            sourceType !== "model_estimate" &&
            sourceType !== "user_supplied" &&
            sourceType !== "heuristic" &&
            sourceType !== "unresolved"
        ) {
            return null;
        }
        const nutrientsRaw =
            body.nutrients && typeof body.nutrients === "object"
                ? (body.nutrients as Record<string, unknown>)
                : {};
        const nonNeg = (value: unknown): number | null => {
            if (value == null || value === "") return null;
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
        };
        const pos = (value: unknown): number | null => {
            if (value == null || value === "") return null;
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        };
        const nutrients = {
            calories: nonNeg(nutrientsRaw.calories),
            protein_g: nonNeg(nutrientsRaw.protein_g),
            carbs_g: nonNeg(nutrientsRaw.carbs_g),
            fat_g: nonNeg(nutrientsRaw.fat_g),
            fiber_g: nonNeg(nutrientsRaw.fiber_g),
            sugar_g: nonNeg(nutrientsRaw.sugar_g),
            sodium_mg: nonNeg(nutrientsRaw.sodium_mg),
        };
        const hasCore =
            nutrients.calories !== null ||
            nutrients.protein_g !== null ||
            nutrients.carbs_g !== null ||
            nutrients.fat_g !== null;
        if (!hasCore) return null;
        const classification = classifyPantryFood(itemName);
        const category =
            typeof body.category === "string" && body.category.trim()
                ? body.category.trim().slice(0, 80)
                : classification.category;
        const culinaryRoles = Array.isArray(body.culinary_roles)
            ? body.culinary_roles
                  .filter((value): value is string => typeof value === "string")
                  .map((value) => value.trim())
                  .filter(Boolean)
                  .slice(0, 20)
            : classification.culinaryRoles;
        const confidence = nonNeg(body.match_confidence);
        return {
            inventory_item_id: inventoryItemId,
            profile_status: "resolved",
            source_type: sourceType,
            source_provider:
                typeof body.source_provider === "string"
                    ? body.source_provider.slice(0, 80)
                    : null,
            source_food_id:
                typeof body.source_food_id === "string"
                    ? body.source_food_id.slice(0, 160)
                    : null,
            match_confidence:
                confidence != null && confidence <= 1 ? confidence : null,
            category,
            culinary_roles: culinaryRoles,
            basis_quantity: pos(body.basis_quantity),
            basis_unit:
                typeof body.basis_unit === "string"
                    ? body.basis_unit.slice(0, 80)
                    : null,
            basis_grams: pos(body.basis_grams),
            serving_label:
                typeof body.serving_label === "string"
                    ? body.serving_label.slice(0, 120)
                    : null,
            serving_quantity: pos(body.serving_quantity),
            serving_unit:
                typeof body.serving_unit === "string"
                    ? body.serving_unit.slice(0, 80)
                    : null,
            serving_grams: pos(body.serving_grams),
            nutrients,
            profile_version: PANTRY_PLANNING_PROFILE_VERSION,
        };
    }

    app.post("/api/app/pantry/reconcile", requireSameOrigin, async (c) => {
        const context = await pantryContext(c);
        const body = objectValue(await c.req.json(), "Pantry reconciliation");
        const sourceType = body.source_type;
        if (
            sourceType !== "manual" &&
            sourceType !== "pantry_scan" &&
            sourceType !== "meal_reconciliation" &&
            sourceType !== "recipe_preparation" &&
            sourceType !== "correction"
        ) {
            throw new Error("Invalid Pantry source type");
        }
        if (typeof body.idempotency_key !== "string")
            throw new Error("Pantry idempotency key is required");
        const rawOps = Array.isArray(body.operations) ? body.operations : [];
        const result = await reconcilePantry({
            userId: context.userId,
            scope: scopeFromValue(body.scope, context.capabilities, true),
            sourceType,
            sourceEntityId:
                typeof body.source_entity_id === "string"
                    ? body.source_entity_id
                    : undefined,
            idempotencyKey: body.idempotency_key,
            operations: pantryOperations(body.operations),
        });
        const preResolved: Array<
            Omit<PantryPlanningProfile, "updated_at" | "enriched_at">
        > = [];
        const preResolvedIds = new Set<string>();
        result.operations.forEach((operation, index) => {
            const rawOp = rawOps[index];
            if (
                operation.action !== "acquire" ||
                !rawOp ||
                typeof rawOp !== "object"
            ) {
                return;
            }
            const parsed = parseResolvedProfileDraft(
                (rawOp as Record<string, unknown>).resolved_profile,
                operation.item.id,
                operation.item.name,
            );
            if (parsed) {
                preResolved.push(parsed);
                preResolvedIds.add(operation.item.id);
            }
        });
        if (preResolved.length > 0) {
            await persistResolvedPantryProfilesBestEffort({
                userId: context.userId,
                profiles: preResolved,
            });
        }
        const remainingIds = result.operations
            .filter(
                (operation) =>
                    operation.action === "acquire" &&
                    !preResolvedIds.has(operation.item.id),
            )
            .map((operation) => operation.item.id);
        if (
            remainingIds.length > 0 &&
            (pantryPlanningEnabled() || sourceType === "pantry_scan")
        ) {
            await enrichPantryItemsBestEffort({
                userId: context.userId,
                inventoryItemIds: remainingIds,
                limit: Math.min(100, remainingIds.length),
            });
        }
        return privateJson(c, result);
    });

    app.post("/api/app/purchases/reconcile", requireSameOrigin, async (c) => {
        const context = await pantryContext(c);
        const body = objectValue(await c.req.json(), "Purchase reconciliation");
        if (typeof body.idempotency_key !== "string")
            throw new Error("Purchase idempotency key is required");
        const result = await reconcilePurchase({
            userId: context.userId,
            scope: scopeFromValue(body.scope, context.capabilities, true),
            idempotencyKey: body.idempotency_key,
            sourceLabel:
                typeof body.source_label === "string"
                    ? body.source_label
                    : undefined,
            purchasedAt:
                typeof body.purchased_at === "string"
                    ? body.purchased_at
                    : undefined,
            lines: purchaseLines(body.lines),
        });
        if (pantryPlanningEnabled()) {
            await enrichPantryItemsBestEffort({
                userId: context.userId,
                inventoryItemIds: result.lines
                    .map((line) => line.inventory_item_id)
                    .filter((id): id is string => Boolean(id)),
                limit: 100,
            });
        }
        return privateJson(c, result);
    });

    app.post("/api/app/pantry/meal-ideas", requireSameOrigin, async (c) => {
        const context = await pantryContext(c);
        // AI features are free for every account (Amendment D):
        // no entitlement check and no meter at this call site.
        if (!(await pantryModuleOn(context.userId)))
            return privateJson(c, { error: "pantry_not_enabled" }, 409);
        if (!pantryPlanningEnabled())
            return privateJson(c, { error: "pantry_planning_disabled" }, 503);
        const body = objectValue(await c.req.json(), "Pantry meal ideas");
        const goal = body.goal ?? "balanced";
        if (
            goal !== "high_protein" &&
            goal !== "low_calorie" &&
            goal !== "high_fiber" &&
            goal !== "use_what_i_have" &&
            goal !== "balanced"
        ) {
            throw new Error("Invalid Pantry meal goal");
        }
        const mealType = body.meal_type ?? "dinner";
        if (
            mealType !== "breakfast" &&
            mealType !== "lunch" &&
            mealType !== "dinner" &&
            mealType !== "snack"
        ) {
            throw new Error("Invalid meal type");
        }
        const assumedStaples = Array.isArray(body.assumed_staples)
            ? body.assumed_staples
                  .filter((value): value is string => typeof value === "string")
                  .map((value) => value.trim())
                  .filter(Boolean)
                  .slice(0, 20)
            : [];
        const scope = scopeFromValue(body.scope, context.capabilities, false);
        const generated = await generatePantryMealIdeas({
            userId: context.userId,
            scope,
            goal,
            mealType,
            servings: numberValue(body.servings, "Servings"),
            maxMinutes: numberValue(body.max_minutes, "Maximum minutes"),
            allowMissingItems:
                body.allow_missing_items === undefined
                    ? 1
                    : numberValue(
                          body.allow_missing_items,
                          "Allowed missing items",
                          true,
                      ),
            assumedStaples,
        });
        return privateJson(c, {
            result: generated.result,
            context_summary: {
                pantry_items: generated.context.pantry.length,
                saved_recipe_candidates:
                    generated.context.saved_recipe_candidates.length,
                enrichment: generated.context.pantry_enrichment,
            },
        });
    });

    function isUploadedFile(value: unknown): value is File {
        return Boolean(
            value &&
            typeof value === "object" &&
            typeof (value as File).arrayBuffer === "function",
        );
    }

    function extractUploadedFrames(form: Record<string, unknown>): File[] {
        const raw = form["frames"] ?? form["frames[]"];
        if (!raw) return [];
        const list = Array.isArray(raw) ? raw : [raw];
        return list.filter(isUploadedFile);
    }

    async function attachScanReviews(
        context: { userId: string; capabilities: MunchCapabilities },
        rawScope: unknown,
        lines: Array<{
            name: string;
            quantity: number | null;
            unit: string | null;
            is_food: boolean;
        }>,
    ): Promise<Record<number, PantryIdentityResolution> | null> {
        // Seat B3 (pantry identity review): grey-band pairs between a
        // preview line and live stock are reviewed before the user
        // confirms, so the confirm step can fold a line into the item
        // it actually is. Best-effort and fail-open.
        try {
            const config = decisionsConfig();
            if (config?.pantryMatchEnabled && lines.length > 0) {
                let scope: InventoryScope = { type: "personal" };
                try {
                    scope = scopeFromValue(
                        rawScope,
                        context.capabilities,
                        false,
                    );
                } catch {
                    scope = { type: "personal" };
                }
                const pantry = await getPantry({
                    userId: context.userId,
                    scope,
                    limit: 200,
                });
                if (pantry.enabled) {
                    const reviews = await attachPantryIdentityReviews(
                        lines,
                        pantry.items,
                        { config },
                    );
                    if (Object.keys(reviews).length > 0) {
                        return reviews;
                    }
                }
            }
        } catch (error) {
            console.info(
                `[decisions] seat=pantry_match status=unchecked surface=scan_preview reason=${error instanceof Error ? error.message.slice(0, 200) : String(error)}`,
            );
        }
        return null;
    }

    async function groundPreviewLinesBestEffort(
        lines: Awaited<ReturnType<typeof previewInventoryImage>>["lines"],
        mode: "receipt" | "pantry_photo" | "pantry_video",
    ) {
        if (lines.length === 0) return lines;
        try {
            return await groundPantryPreviewLines(lines, { mode });
        } catch (error) {
            console.info(
                `[pantry_grounding] status=skipped mode=${mode} reason=${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`,
            );
            return lines;
        }
    }

    async function imagePreview(c: Context, mode: "receipt" | "pantry_photo") {
        const context = await pantryContext(c);
        // AI features are free for every account (Amendment D):
        // no entitlement check and no meter at this call site.
        if (!(await pantryModuleOn(context.userId)))
            return privateJson(c, { error: "pantry_not_enabled" }, 409);
        const form = await c.req.parseBody({ all: true });
        const uploaded = Array.isArray(form.file) ? form.file[0] : form.file;
        const frames =
            mode === "pantry_photo" ? extractUploadedFrames(form) : [];
        let preview: Awaited<ReturnType<typeof previewInventoryImage>>;
        let fileName = "pantry-scan";
        if (frames.length > 0) {
            if (frames.length > MAX_PANTRY_VIDEO_FRAMES) {
                throw new Error(
                    `At most ${MAX_PANTRY_VIDEO_FRAMES} frames can be scanned at once`,
                );
            }
            let totalSize = 0;
            const prepared: Array<{ mimeType: string; bytes: Uint8Array }> = [];
            for (const frame of frames) {
                totalSize += frame.size;
                if (totalSize > MAX_PANTRY_FRAMES_TOTAL_BYTES) {
                    throw new Error(
                        "Combined Pantry frames exceed the 8 MB limit",
                    );
                }
                prepared.push({
                    mimeType: frame.type,
                    bytes: new Uint8Array(await frame.arrayBuffer()),
                });
            }
            fileName = frames[0]!.name.slice(0, 200);
            preview = await previewInventoryFrames({
                mode: "pantry_video",
                frames: prepared,
            });
        } else {
            if (!isUploadedFile(uploaded)) {
                throw new Error("Image file is required");
            }
            if (uploaded.size > 8 * 1024 * 1024)
                throw new Error("Image exceeds the 8 MB Pantry limit");
            fileName = uploaded.name.slice(0, 200);
            preview = await previewInventoryImage({
                mode,
                mimeType: uploaded.type,
                bytes: new Uint8Array(await uploaded.arrayBuffer()),
            });
        }
        const groundedLines = await groundPreviewLinesBestEffort(
            preview.lines,
            frames.length > 0 ? "pantry_video" : mode,
        );
        const pantryIdentityReviews = await attachScanReviews(
            context,
            form.scope,
            groundedLines,
        );
        return privateJson(c, {
            file_name: fileName,
            transient_media: true,
            preview: {
                ...preview,
                lines: groundedLines,
            },
            ...(pantryIdentityReviews
                ? { pantry_identity_reviews: pantryIdentityReviews }
                : {}),
        });
    }

    app.post("/api/app/purchases/receipt-preview", requireSameOrigin, (c) =>
        imagePreview(c, "receipt"),
    );
    app.post("/api/app/pantry/scan-preview", requireSameOrigin, (c) =>
        imagePreview(c, "pantry_photo"),
    );

    app.post("/api/app/pantry/video-preview", requireSameOrigin, async (c) => {
        const context = await pantryContext(c);
        if (!(await pantryModuleOn(context.userId)))
            return privateJson(c, { error: "pantry_not_enabled" }, 409);
        const form = await c.req.parseBody({ all: true });
        const uploaded = Array.isArray(form.file) ? form.file[0] : form.file;
        const frames = extractUploadedFrames(form);
        let preview: Awaited<ReturnType<typeof previewInventoryVideo>>;
        let fileName = "pantry-video";

        if (frames.length > 0) {
            if (frames.length > MAX_PANTRY_VIDEO_FRAMES) {
                throw new Error(
                    `At most ${MAX_PANTRY_VIDEO_FRAMES} video frames can be scanned at once`,
                );
            }
            let totalSize = 0;
            const prepared: Array<{ mimeType: string; bytes: Uint8Array }> = [];
            for (const frame of frames) {
                totalSize += frame.size;
                if (totalSize > MAX_PANTRY_FRAMES_TOTAL_BYTES) {
                    throw new Error(
                        "Combined Pantry frames exceed the 8 MB limit",
                    );
                }
                prepared.push({
                    mimeType: frame.type,
                    bytes: new Uint8Array(await frame.arrayBuffer()),
                });
            }
            fileName = frames[0]!.name.slice(0, 200);
            preview = await previewInventoryFrames({
                mode: "pantry_video",
                frames: prepared,
            });
        } else {
            if (!isUploadedFile(uploaded)) {
                throw new Error("Video file or extracted frames are required");
            }
            if (uploaded.size > MAX_PANTRY_VIDEO_BYTES) {
                throw new Error("Pantry video exceeds the 20 MB limit");
            }
            fileName = uploaded.name.slice(0, 200);
            preview = await previewInventoryVideo({
                mode: "pantry_video",
                mimeType: uploaded.type,
                bytes: new Uint8Array(await uploaded.arrayBuffer()),
            });
        }

        const groundedLines = await groundPreviewLinesBestEffort(
            preview.lines,
            "pantry_video",
        );
        const pantryIdentityReviews = await attachScanReviews(
            context,
            form.scope,
            groundedLines,
        );
        return privateJson(c, {
            file_name: fileName,
            transient_media: true,
            preview: {
                ...preview,
                lines: groundedLines,
            },
            ...(pantryIdentityReviews
                ? { pantry_identity_reviews: pantryIdentityReviews }
                : {}),
        });
    });

    app.post("/api/app/pantry/use-preview", requireSameOrigin, async (c) => {
        const context = await pantryContext(c);
        if (!(await pantryModuleOn(context.userId)))
            return privateJson(c, { error: "pantry_not_enabled" }, 409);
        const form = await c.req.parseBody({ all: true });
        const scope = scopeFromValue(form.scope, context.capabilities, false);
        const uploaded = Array.isArray(form.file) ? form.file[0] : form.file;
        const frames = extractUploadedFrames(form);
        let preview: Awaited<ReturnType<typeof previewInventoryImage>>;
        let fileName = "pantry-use";

        if (frames.length > 0) {
            if (frames.length > MAX_PANTRY_VIDEO_FRAMES) {
                throw new Error(
                    `At most ${MAX_PANTRY_VIDEO_FRAMES} frames can be scanned at once`,
                );
            }
            let totalSize = 0;
            const prepared: Array<{ mimeType: string; bytes: Uint8Array }> = [];
            for (const frame of frames) {
                totalSize += frame.size;
                if (totalSize > MAX_PANTRY_FRAMES_TOTAL_BYTES) {
                    throw new Error(
                        "Combined Pantry frames exceed the 8 MB limit",
                    );
                }
                prepared.push({
                    mimeType: frame.type,
                    bytes: new Uint8Array(await frame.arrayBuffer()),
                });
            }
            fileName = frames[0]!.name.slice(0, 200);
            preview = await previewInventoryFrames({
                mode: "pantry_use",
                frames: prepared,
            });
        } else {
            if (!isUploadedFile(uploaded)) {
                throw new Error(
                    "Photo or video of ingredients to use is required",
                );
            }
            fileName = uploaded.name.slice(0, 200);
            if (/^video\//i.test(uploaded.type)) {
                if (uploaded.size > MAX_PANTRY_VIDEO_BYTES) {
                    throw new Error("Pantry video exceeds the 20 MB limit");
                }
                preview = await previewInventoryVideo({
                    mode: "pantry_use",
                    mimeType: uploaded.type,
                    bytes: new Uint8Array(await uploaded.arrayBuffer()),
                });
            } else {
                if (uploaded.size > 8 * 1024 * 1024) {
                    throw new Error("Image exceeds the 8 MB Pantry limit");
                }
                preview = await previewInventoryImage({
                    mode: "pantry_use",
                    mimeType: uploaded.type,
                    bytes: new Uint8Array(await uploaded.arrayBuffer()),
                });
            }
        }

        const requirements = preview.lines
            .filter((line) => line.is_food)
            .map((line) => ({
                name: line.name,
                quantity: line.quantity,
                unit: line.unit,
            }));
        const drawdown = await previewPantryDrawdown({
            userId: context.userId,
            scope,
            requirements,
        });
        return privateJson(c, {
            file_name: fileName,
            transient_media: true,
            detected_count: requirements.length,
            matched: drawdown.matched,
            unmatched: drawdown.unmatched,
            notes: preview.notes,
        });
    });

    return app;
}
