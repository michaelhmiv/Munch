import { getFoodSearchService } from "../food-providers/service.js";
import type { FoodCandidate } from "../food-providers/types.js";
import {
    estimateMealPhotoNutrients,
    type MealPhotoEstimate,
    type MealPhotoEstimateRequest,
} from "../meal-photo/estimate.js";
import {
    mealPhotoVisionConfig,
    type MealPhotoVisionConfig,
} from "../meal-photo/vision.js";
import {
    buildServingSummary,
    classifyPantryFood,
    heuristicPlanningProfile,
    isPresenceOnlyStaple,
    PANTRY_PLANNING_PROFILE_VERSION,
    planningProfileFromCandidate,
    type PantryPlanningProfile,
    type PantryServingSummary,
} from "./planning-profile.js";
import {
    normalizeInventoryName,
    type InventoryQuantityMode,
} from "./matching.js";
import type { InventoryVisionLine } from "./vision.js";

/**
 * Preview-time grounding for Pantry photo, video, and receipt scans.
 *
 * Keeps Munch's strict accuracy boundary: the vision extractor never
 * invents nutrition numbers. Every `is_food` line is grounded here
 * against USDA / Open Food Facts (brand + name first, generic name
 * fallback), with a clearly badged `model_estimate` fallback when the
 * catalog cannot match an item. All serving math stays deterministic
 * in code.
 */

export interface PantryGroundedProfileDraft {
    profile_status: PantryPlanningProfile["profile_status"];
    source_type: PantryPlanningProfile["source_type"];
    source_provider: string | null;
    source_food_id: string | null;
    match_confidence: number | null;
    category: string;
    culinary_roles: string[];
    basis_quantity: number | null;
    basis_unit: string | null;
    basis_grams: number | null;
    serving_label: string | null;
    serving_quantity: number | null;
    serving_unit: string | null;
    serving_grams: number | null;
    serving: PantryServingSummary | null;
    nutrients: PantryPlanningProfile["nutrients"];
    profile_version: number;
}

export interface PantryGroundedLine extends InventoryVisionLine {
    food_provider: string | null;
    provider_food_id: string | null;
    matched_food_name: string | null;
    matched_brand: string | null;
    recommended_quantity_mode: InventoryQuantityMode;
    is_staple: boolean;
    planning_profile: PantryGroundedProfileDraft | null;
}

export interface PantryGroundingDeps {
    search?: (
        query: string,
        limit?: number,
    ) => Promise<{ candidates: FoodCandidate[] }>;
    estimateNutrients?: (
        requests: MealPhotoEstimateRequest[],
    ) => Promise<Map<string, MealPhotoEstimate>>;
    estimateConfig?: MealPhotoVisionConfig | null;
    concurrency?: number;
}

const MIN_PROVIDER_CONFIDENCE = 0.72;
const MAX_ESTIMATE_BATCH = 25;

function stripItemId(
    profile: Omit<PantryPlanningProfile, "updated_at" | "enriched_at">,
): PantryGroundedProfileDraft {
    return {
        profile_status: profile.profile_status,
        source_type: profile.source_type,
        source_provider: profile.source_provider,
        source_food_id: profile.source_food_id,
        match_confidence: profile.match_confidence,
        category: profile.category,
        culinary_roles: profile.culinary_roles,
        basis_quantity: profile.basis_quantity,
        basis_unit: profile.basis_unit,
        basis_grams: profile.basis_grams,
        serving_label: profile.serving_label ?? profile.serving?.label ?? null,
        serving_quantity:
            profile.serving_quantity ?? profile.serving?.quantity ?? null,
        serving_unit: profile.serving_unit ?? profile.serving?.unit ?? null,
        serving_grams: profile.serving_grams ?? profile.serving?.grams ?? null,
        serving: profile.serving ?? null,
        nutrients: profile.nutrients,
        profile_version: profile.profile_version,
    };
}

function hasServingOrBasisNutrition(
    profile: PantryGroundedProfileDraft | null,
): boolean {
    if (!profile) return false;
    const n = profile.serving?.nutrients ?? profile.nutrients;
    return (
        n.calories !== null ||
        n.protein_g !== null ||
        n.carbs_g !== null ||
        n.fat_g !== null
    );
}

function pickBestCandidate(
    candidates: FoodCandidate[],
    brand: string | null,
): FoodCandidate | null {
    if (!candidates.length) return null;
    const normalizedBrand = brand ? normalizeInventoryName(brand) : "";
    if (normalizedBrand) {
        const brandMatch = candidates.find(
            (candidate) =>
                candidate.confidence >= MIN_PROVIDER_CONFIDENCE &&
                candidate.brand &&
                normalizeInventoryName(candidate.brand).includes(
                    normalizedBrand,
                ),
        );
        if (brandMatch) return brandMatch;
    }
    const top = candidates[0]!;
    return top.confidence >= MIN_PROVIDER_CONFIDENCE ? top : null;
}

function recommendedQuantityModeForLine(
    line: InventoryVisionLine,
    mode: "receipt" | "pantry_photo" | "pantry_video",
    isStaple: boolean,
): InventoryQuantityMode {
    if (line.quantity == null) return "presence_only";
    // Long-lived bulk staples (flour, spices, oils, sauces) default to
    // presence_only on visual scans so users never have to weigh what is left.
    // Receipts preserve explicit purchased weights when present.
    if (isStaple && mode !== "receipt") return "presence_only";
    if (mode === "receipt" || line.confidence >= 0.9) return "exact";
    return "approximate";
}

function estimateToProfileDraft(
    name: string,
    estimate: MealPhotoEstimate,
): PantryGroundedProfileDraft {
    const classification = classifyPantryFood(name);
    const grams =
        estimate.gramWeight && estimate.gramWeight > 0
            ? Math.round(estimate.gramWeight * 100) / 100
            : null;
    const nutrients: PantryPlanningProfile["nutrients"] = {
        calories: estimate.nutrients.calories ?? null,
        protein_g: estimate.nutrients.protein_g ?? null,
        carbs_g: estimate.nutrients.carbs_g ?? null,
        fat_g: estimate.nutrients.fat_g ?? null,
        fiber_g: estimate.nutrients.fiber_g ?? null,
        sugar_g: estimate.nutrients.sugar_g ?? null,
        sodium_mg: estimate.nutrients.sodium_mg ?? null,
    };
    const serving = buildServingSummary({
        basisQuantity: 1,
        basisUnit: "serving",
        basisGrams: grams,
        servingLabel: grams
            ? `1 serving (${Math.round(grams)} g)`
            : "1 serving",
        servingQuantity: 1,
        servingUnit: "serving",
        servingGrams: grams,
        nutrients,
    });
    return {
        profile_status: "resolved",
        source_type: "model_estimate",
        source_provider: null,
        source_food_id: null,
        match_confidence: 0.6,
        category: classification.category,
        culinary_roles: classification.culinaryRoles,
        basis_quantity: 1,
        basis_unit: "serving",
        basis_grams: grams,
        serving_label: serving?.label ?? "1 serving",
        serving_quantity: 1,
        serving_unit: "serving",
        serving_grams: grams,
        serving,
        nutrients,
        profile_version: PANTRY_PLANNING_PROFILE_VERSION,
    };
}

/**
 * Ground every food line returned from a Pantry photo, video, or receipt scan.
 * Deduplicates catalog searches by normalized (brand, name), resolves USDA/OFF
 * serving macros, applies staple `presence_only` defaults, and fills unmatched
 * items with clearly labeled `model_estimate` serving macros when configured.
 */
export async function groundPantryPreviewLines(
    lines: InventoryVisionLine[],
    options: {
        mode: "receipt" | "pantry_photo" | "pantry_video";
    },
    deps: PantryGroundingDeps = {},
): Promise<PantryGroundedLine[]> {
    const searchFn =
        deps.search ??
        ((query: string, limit?: number) =>
            getFoodSearchService().search(query, limit ?? 15));

    // Step 1: Deduplicated catalog lookups by normalized (brand, name)
    const uniqueKeys = new Map<
        string,
        { brand: string | null; name: string }
    >();
    for (const line of lines) {
        if (!line.is_food) continue;
        const brand = line.brand?.trim() || null;
        const key = `${normalizeInventoryName(brand ?? "")}|${normalizeInventoryName(line.name)}`;
        if (!uniqueKeys.has(key)) {
            uniqueKeys.set(key, { brand, name: line.name.trim() });
        }
    }

    const candidateByKey = new Map<string, FoodCandidate | null>();
    const entries = [...uniqueKeys.entries()];
    const concurrency = Math.max(
        1,
        Math.min(deps.concurrency ?? 4, entries.length || 1),
    );
    let cursor = 0;

    await Promise.all(
        Array.from({ length: concurrency }, async () => {
            while (cursor < entries.length) {
                const [key, item] = entries[cursor++]!;
                try {
                    let chosen: FoodCandidate | null = null;
                    if (item.brand) {
                        const branded = await searchFn(
                            `${item.brand} ${item.name}`,
                            12,
                        );
                        chosen = pickBestCandidate(
                            branded.candidates,
                            item.brand,
                        );
                    }
                    if (!chosen) {
                        const generic = await searchFn(item.name, 12);
                        chosen = pickBestCandidate(
                            generic.candidates,
                            item.brand,
                        );
                    }
                    candidateByKey.set(key, chosen);
                } catch {
                    candidateByKey.set(key, null);
                }
            }
        }),
    );

    // Step 2: Build initial grounded lines and collect misses for labeled model_estimate
    const results: PantryGroundedLine[] = [];
    const estimateRequests: Array<{
        key: string;
        lineIndices: number[];
        request: MealPhotoEstimateRequest;
    }> = [];
    const estimateByKey = new Map<string, number>();

    lines.forEach((line, index) => {
        if (!line.is_food) {
            results.push({
                ...line,
                food_provider: null,
                provider_food_id: null,
                matched_food_name: null,
                matched_brand: null,
                recommended_quantity_mode: "presence_only",
                is_staple: false,
                planning_profile: null,
            });
            return;
        }
        const brand = line.brand?.trim() || null;
        const key = `${normalizeInventoryName(brand ?? "")}|${normalizeInventoryName(line.name)}`;
        const candidate = candidateByKey.get(key) ?? null;
        const placeholderId = "00000000-0000-4000-8000-000000000000";
        const profile = candidate
            ? stripItemId(
                  planningProfileFromCandidate(
                      placeholderId,
                      line.name,
                      candidate,
                  ),
              )
            : stripItemId(heuristicPlanningProfile(placeholderId, line.name));
        const staple = isPresenceOnlyStaple(line.name, profile.category);
        const recommendedMode = recommendedQuantityModeForLine(
            line,
            options.mode,
            staple,
        );
        const adjustedQuantity =
            recommendedMode === "presence_only" &&
            staple &&
            options.mode !== "receipt"
                ? null
                : line.quantity;
        const adjustedUnit = adjustedQuantity == null ? null : line.unit;

        results.push({
            ...line,
            quantity: adjustedQuantity,
            unit: adjustedUnit,
            food_provider: candidate?.provider ?? null,
            provider_food_id: candidate?.providerFoodId ?? null,
            matched_food_name: candidate?.name ?? null,
            matched_brand: candidate?.brand ?? null,
            recommended_quantity_mode: recommendedMode,
            is_staple: staple,
            planning_profile: profile,
        });

        if (!hasServingOrBasisNutrition(profile)) {
            const existingIdx = estimateByKey.get(key);
            if (existingIdx !== undefined) {
                estimateRequests[existingIdx]!.lineIndices.push(index);
            } else {
                const reqKey = `pantry:${estimateRequests.length}`;
                estimateByKey.set(key, estimateRequests.length);
                estimateRequests.push({
                    key: reqKey,
                    lineIndices: [index],
                    request: {
                        key: reqKey,
                        name: brand ? `${brand} ${line.name}` : line.name,
                        cookingMethod: null,
                        quantity: 1,
                        unit: "serving",
                        assumptions: [
                            "Standard nutrition label single serving for this pantry item",
                        ],
                        gramWeightNeeded: true,
                    },
                });
            }
        }
    });

    // Step 3: Batched labeled model_estimate fallback for unmatched items (best-effort)
    if (estimateRequests.length > 0) {
        const estimateFn =
            deps.estimateNutrients ??
            (() => {
                const cfg =
                    deps.estimateConfig !== undefined
                        ? deps.estimateConfig
                        : mealPhotoVisionConfig();
                if (!cfg) return null;
                return (reqs: MealPhotoEstimateRequest[]) =>
                    estimateMealPhotoNutrients(reqs, cfg);
            })();

        if (estimateFn) {
            for (
                let offset = 0;
                offset < estimateRequests.length;
                offset += MAX_ESTIMATE_BATCH
            ) {
                const batch = estimateRequests.slice(
                    offset,
                    offset + MAX_ESTIMATE_BATCH,
                );
                try {
                    const estimates = await estimateFn(
                        batch.map((entry) => entry.request),
                    );
                    for (const entry of batch) {
                        const estimate = estimates.get(entry.key);
                        if (!estimate) continue;
                        for (const lineIdx of entry.lineIndices) {
                            const target = results[lineIdx]!;
                            target.planning_profile = estimateToProfileDraft(
                                target.name,
                                estimate,
                            );
                        }
                    }
                } catch (error) {
                    console.info(
                        `[pantry_grounding] estimate_fallback=unavailable detail=${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`,
                    );
                }
            }
        }
    }

    return results;
}
