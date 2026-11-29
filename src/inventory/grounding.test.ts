import { describe, expect, test } from "bun:test";
import type { FoodCandidate } from "../food-providers/types.js";
import { groundPantryPreviewLines } from "./grounding.js";
import { isPresenceOnlyStaple } from "./planning-profile.js";

function candidate(overrides: Partial<FoodCandidate> = {}): FoodCandidate {
    return {
        provider: "usda",
        providerFoodId: "1001",
        name: "Ground beef, 90% lean, raw",
        dataKind: "generic",
        nutrientsPer100g: {
            calories: 176,
            protein_g: 20,
            carbs_g: 0,
            fat_g: 10,
        },
        portions: [
            {
                id: "4oz",
                amount: 4,
                unit: "oz",
                label: "4 oz",
                gramWeight: 113.4,
                nutrients: {
                    calories: 200,
                    protein_g: 22.7,
                    carbs_g: 0,
                    fat_g: 11.3,
                },
            },
        ],
        attribution: { label: "USDA" },
        confidence: 0.95,
        ...overrides,
    };
}

describe("Pantry grounding & staple defaults", () => {
    test("classifies bulk baking and seasoning staples as presence_only while keeping weighed proteins", () => {
        expect(isPresenceOnlyStaple("All-purpose flour")).toBe(true);
        expect(isPresenceOnlyStaple("Extra virgin olive oil")).toBe(true);
        expect(isPresenceOnlyStaple("Smoked paprika")).toBe(true);
        expect(isPresenceOnlyStaple("Soy sauce")).toBe(true);
        expect(isPresenceOnlyStaple("Ground beef")).toBe(false);
        expect(isPresenceOnlyStaple("Greek yogurt")).toBe(false);
        expect(isPresenceOnlyStaple("Large eggs")).toBe(false);
    });

    test("grounds weighed items with natural serving macros and defaults staples to presence_only on video scan", async () => {
        const queries: string[] = [];
        const grounded = await groundPantryPreviewLines(
            [
                {
                    raw_label: "90/10 Ground Beef 2.5 lb",
                    name: "Ground beef",
                    brand: null,
                    quantity: 2.5,
                    unit: "lb",
                    is_food: true,
                    confidence: 0.94,
                    location: "fridge",
                },
                {
                    raw_label: "King Arthur All-Purpose Flour 5 lb",
                    name: "All-purpose flour",
                    brand: "King Arthur",
                    quantity: 5,
                    unit: "lb",
                    is_food: true,
                    confidence: 0.92,
                    location: "pantry",
                },
                {
                    raw_label: "Bounty Paper Towels",
                    name: "Paper towels",
                    brand: "Bounty",
                    quantity: 1,
                    unit: "pack",
                    is_food: false,
                    confidence: 0.99,
                    location: "pantry",
                },
            ],
            { mode: "pantry_video" },
            {
                search: async (q) => {
                    queries.push(q);
                    if (/ground beef/i.test(q)) {
                        return { candidates: [candidate()] };
                    }
                    if (/king arthur/i.test(q)) {
                        return {
                            candidates: [
                                candidate({
                                    provider: "open_food_facts",
                                    providerFoodId: "ka-flour",
                                    brand: "King Arthur",
                                    name: "Unbleached All-Purpose Flour",
                                    nutrientsPer100g: {
                                        calories: 367,
                                        protein_g: 13.3,
                                        carbs_g: 76.7,
                                        fat_g: 0,
                                    },
                                    portions: [
                                        {
                                            id: "serving",
                                            amount: 0.25,
                                            unit: "cup",
                                            label: "1/4 cup",
                                            gramWeight: 30,
                                            nutrients: {
                                                calories: 110,
                                                protein_g: 4,
                                                carbs_g: 23,
                                                fat_g: 0,
                                            },
                                        },
                                    ],
                                }),
                            ],
                        };
                    }
                    return { candidates: [] };
                },
                estimateConfig: null,
            },
        );

        expect(grounded).toHaveLength(3);
        // Ground beef preserves full 2.5 lb weight + natural 4 oz serving macros
        const beef = grounded[0]!;
        expect(beef.quantity).toBe(2.5);
        expect(beef.unit).toBe("lb");
        expect(beef.recommended_quantity_mode).toBe("exact");
        expect(beef.food_provider).toBe("usda");
        expect(beef.provider_food_id).toBe("1001");
        expect(beef.planning_profile?.serving?.label).toBe("4 oz");
        expect(beef.planning_profile?.serving?.nutrients.calories).toBe(200);
        expect(beef.planning_profile?.serving?.nutrients.protein_g).toBe(22.7);
        // Basis stays normalized per-100g for planning compatibility
        expect(beef.planning_profile?.basis_grams).toBe(100);

        // Flour defaults to presence_only ("On hand") on visual scan while still pulling serving macros!
        const flour = grounded[1]!;
        expect(flour.is_staple).toBe(true);
        expect(flour.recommended_quantity_mode).toBe("presence_only");
        expect(flour.quantity).toBeNull();
        expect(flour.unit).toBeNull();
        expect(flour.food_provider).toBe("open_food_facts");
        expect(flour.planning_profile?.serving?.label).toBe("1/4 cup");
        expect(flour.planning_profile?.serving?.nutrients.calories).toBe(110);

        // Non-food skips lookup completely
        const towels = grounded[2]!;
        expect(towels.is_food).toBe(false);
        expect(towels.planning_profile).toBeNull();
        expect(queries.some((q) => /paper towel/i.test(q))).toBe(false);
    });

    test("preserves explicit weight on receipts even for staples", async () => {
        const grounded = await groundPantryPreviewLines(
            [
                {
                    raw_label: "AP FLOUR 5 LB",
                    name: "All-purpose flour",
                    brand: null,
                    quantity: 5,
                    unit: "lb",
                    is_food: true,
                    confidence: 0.95,
                    location: "pantry",
                },
            ],
            { mode: "receipt" },
            {
                search: async () => ({ candidates: [] }),
                estimateConfig: null,
            },
        );
        expect(grounded[0]!.quantity).toBe(5);
        expect(grounded[0]!.unit).toBe("lb");
        expect(grounded[0]!.recommended_quantity_mode).toBe("exact");
    });

    test("falls back to labeled model_estimate when catalog returns no match", async () => {
        const grounded = await groundPantryPreviewLines(
            [
                {
                    raw_label: "Artisan chili crisp",
                    name: "Homemade chili crisp",
                    brand: null,
                    quantity: null,
                    unit: null,
                    is_food: true,
                    confidence: 0.88,
                    location: "pantry",
                },
            ],
            { mode: "pantry_video" },
            {
                search: async () => ({ candidates: [] }),
                estimateNutrients: async (reqs) => {
                    expect(reqs).toHaveLength(1);
                    return new Map([
                        [
                            reqs[0]!.key,
                            {
                                nutrients: {
                                    calories: 110,
                                    protein_g: 1,
                                    carbs_g: 2,
                                    fat_g: 11,
                                },
                                gramWeight: 15,
                            },
                        ],
                    ]);
                },
            },
        );

        const item = grounded[0]!;
        expect(item.food_provider).toBeNull();
        expect(item.planning_profile?.source_type).toBe("model_estimate");
        expect(item.planning_profile?.profile_status).toBe("resolved");
        expect(item.planning_profile?.serving?.nutrients.calories).toBe(110);
        expect(item.planning_profile?.serving?.grams).toBe(15);
    });
});
