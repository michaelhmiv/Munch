import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const appJs = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const appPatchesJs = readFileSync(
    new URL("./app-patches.js", import.meta.url),
    "utf8",
);

function escapeHtml(value: unknown): string {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

function chunkBetween(startMarker: string, endMarker: string): string {
    const start = appJs.indexOf(startMarker);
    const end = appJs.indexOf(endMarker);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return appJs.slice(start, end);
}

describe("Unified Meal Sheet (Phase 1)", () => {
    test("app-patches.js no longer hijacks edit-meal", () => {
        expect(appPatchesJs).not.toContain('action === "edit-meal"');
        expect(appPatchesJs).not.toContain('["edit-meal", "add-weight"]');
    });

    test("renders zero open item forms by default and expands only the tapped item", () => {
        const sheetChunk = chunkBetween(
            "const MEAL_SHEET_PRIMARY_NUTRIENTS =",
            "async function openMealSheet(",
        );
        let lastSheet: Record<string, string> | null = null;
        const context: Record<string, unknown> = {
            escapeHtml,
            number: (v: unknown, digits = 0) =>
                String(Number(Number(v ?? 0).toFixed(digits))),
            formatTime: () => "12:30 PM",
            mealDisplayName: (m: { description?: string }) =>
                m.description || "Meal",
            confidenceLabel: () => "",
            openSheet: (spec: Record<string, string>) => {
                lastSheet = spec;
            },
            searchMealSheetFoods: () => {},
        };
        runInNewContext(
            `${sheetChunk}\nthis.__mealSheet = mealSheet;\nthis.__renderMealSheet = renderMealSheet;`,
            context,
        );

        const state = context.__mealSheet as {
            meal: unknown;
            expandedItemId: string | null;
            editingMeta: boolean;
            pickerMode: string | null;
        };
        const render = context.__renderMealSheet as () => void;

        state.meal = {
            id: "m1",
            description: "Chicken rice bowl",
            mealType: "lunch",
            loggedAt: "2026-11-29T12:30:00Z",
            calories: 640,
            proteinG: 48,
            carbsG: 52,
            fatG: 22,
            items: [
                {
                    id: "i1",
                    name: "Chicken breast",
                    quantity: 1,
                    portionLabel: "6 oz",
                    sourceType: "usda",
                    nutrients: {
                        calories: 280,
                        protein_g: 42,
                        carbs_g: 0,
                        fat_g: 6,
                    },
                },
                {
                    id: "i2",
                    name: "Jasmine rice",
                    quantity: 1,
                    portionLabel: "1 cup",
                    sourceType: "usda",
                    nutrients: {
                        calories: 205,
                        protein_g: 4,
                        carbs_g: 45,
                        fat_g: 0.4,
                    },
                },
            ],
        };

        // Default collapsed state: zero open item forms, no always-open food search
        render();
        expect(lastSheet).not.toBeNull();
        expect(lastSheet!.body).toContain("Chicken breast");
        expect(lastSheet!.body).toContain("Jasmine rice");
        expect(lastSheet!.body).not.toContain("data-meal-sheet-item-form");
        expect(lastSheet!.body).not.toContain("meal-sheet-food-search");
        expect(lastSheet!.footer).toContain(
            'data-action="meal-sheet-open-add"',
        );

        // Tap item 1: only item 1's edit drawer renders
        state.expandedItemId = "i1";
        render();
        const formMatches =
            lastSheet!.body.match(/data-meal-sheet-item-form/g) ?? [];
        expect(formMatches).toHaveLength(1);
        expect(lastSheet!.body).toContain('data-item-id="i1"');
        expect(lastSheet!.body).toContain("More nutrients &amp; source");

        // On-demand add picker: renders Search/Manual tabs only when opened
        state.pickerMode = "add";
        render();
        expect(lastSheet!.tabs).toContain("Search foods");
        expect(lastSheet!.tabs).toContain("Manual entry");
        expect(lastSheet!.body).toContain("meal-sheet-food-search");
    });

    test("Today meal cards are compact tappable summaries and Water/Weight details include Edit/Delete", () => {
        expect(appJs).toContain('class="meal-summary-card"');
        expect(appJs).toContain('data-action="edit-water"');
        expect(appJs).toContain('data-action="delete-water"');
        expect(appJs).toContain('data-action="edit-weight"');
        expect(appJs).toContain('data-action="delete-weight"');
        expect(appJs).toContain("pendingDraftsStrip(data.drafts)");
    });
});
