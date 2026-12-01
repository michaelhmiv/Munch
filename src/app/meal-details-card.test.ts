import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const PUBLIC = join(import.meta.dir, "..", "..", "public");

/**
 * Regression guards for the Unified Meal Sheet (PR #365,
 * owner-approved 2026-12-01). This supersedes the 2026-11-22 slim
 * card + swipe tray design (PR #359): tapping a meal card now opens
 * the Meal Sheet, items are tappable rows that expand an inline
 * editor, meal metadata is edited through the sheet's Edit info
 * form, and there is NO swipe tray in meal details (the composer's
 * swipe-to-remove is a different surface and stays — it is guarded
 * in public/composer-log-food.test.ts).
 */
describe("Unified Meal Sheet (PR #365, owner-approved 2026-12-01)", () => {
    test("meal surfaces route into the Unified Meal Sheet", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        expect(appJs).toContain("async function openMealSheet(");
        // The old entry points are thin delegations to the sheet —
        // there is no separate meal editor or details renderer.
        const detailsStart = appJs.indexOf(
            "async function openMealDetails(id)",
        );
        expect(detailsStart).toBeGreaterThan(-1);
        expect(appJs.slice(detailsStart, detailsStart + 120)).toContain(
            "await openMealSheet(id)",
        );
        const editStart = appJs.indexOf("async function editMeal(id)");
        expect(editStart).toBeGreaterThan(-1);
        expect(appJs.slice(editStart, editStart + 120)).toContain(
            "await openMealSheet(id",
        );
    });

    test("items render as tappable rows: portion + source on the sub-line, kcal on the right", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        expect(appJs).toContain('class="item-row-toggle"');
        expect(appJs).toContain('data-action="meal-sheet-toggle-item"');
        expect(appJs).toContain(
            '<span class="item-row-sub">${escapeHtml(portionText)} · ${escapeHtml(mealSheetSourceLabel(item))}</span>',
        );
        expect(appJs).toContain('class="item-row-kcal"');
        expect(appJs).toContain('class="item-row-chev"');
    });

    test("tapping an item expands its inline editor with Save item / Replace / Remove", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        expect(appJs).toContain(
            '<form class="item-edit-drawer" data-meal-sheet-item-form',
        );
        expect(appJs).toContain(">Save item</button>");
        expect(appJs).toContain('data-action="meal-sheet-open-replace"');
        expect(appJs).toContain('data-action="meal-sheet-remove-item"');
    });

    test("no swipe tray is rendered in meal details", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        // No template emits the PR #359 tray markup anymore. (Bare
        // identifiers survive in unreachable legacy handlers; the
        // guard is on the rendered class attributes.)
        expect(appJs).not.toContain('class="swipe-wrap"');
        expect(appJs).not.toContain('class="swipe-action swipe-edit"');
        expect(appJs).not.toContain('class="swipe-action swipe-remove"');
        expect(appJs).not.toContain('class="meal-detail-item-card');
        expect(appJs).not.toContain('class="portion-inline"');
        expect(appJs).not.toContain('class="confidence-inline"');
    });

    test("photo-derived estimates are labelled Photo estimate", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        // The badge label rule (snapshot-driven) still exists…
        expect(appJs).toContain(
            'item?.sourceSnapshot?.resolution_layer === "meal_photo_grounding"',
        );
        expect(appJs).toContain('return "Photo estimate"');
        // …and the sheet's own source label names model estimates
        // from a photo as Photo estimate.
        expect(appJs).toContain(
            'if (item.sourceType === "model_estimate") return "Photo estimate";',
        );
    });

    test("item Remove confirms inline inside the sheet, then deletes the item", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        const removeStart = appJs.indexOf(
            'if (action === "meal-sheet-remove-item")',
        );
        expect(removeStart).toBeGreaterThan(-1);
        const removeHandler = appJs.slice(removeStart, removeStart + 700);
        expect(removeHandler).toContain("showInlineConfirm(button, {");
        expect(removeHandler).toContain(
            'confirmAction: "confirm-meal-sheet-remove-item"',
        );
        const confirmStart = appJs.indexOf(
            'if (action === "confirm-meal-sheet-remove-item")',
        );
        expect(confirmStart).toBeGreaterThan(-1);
        const confirmHandler = appJs.slice(confirmStart, confirmStart + 700);
        expect(confirmHandler).toContain(
            "`/api/app/meals/${encodeURIComponent(mealId)}/items/${encodeURIComponent(itemId)}`",
        );
        expect(confirmHandler).toContain('method: "DELETE"');
    });

    test("meal metadata edits through the sheet's Edit info form (Save info)", async () => {
        const appJs = await Bun.file(join(PUBLIC, "app.js")).text();
        expect(appJs).toContain('data-action="meal-sheet-toggle-meta"');
        expect(appJs).toContain('"Edit info"');
        expect(appJs).toContain(
            '<form id="edit-meal-form" class="auth-form meal-sheet-meta-drawer"',
        );
        expect(appJs).toContain(">Save info</button>");
    });

    test("sheet CSS: meta drawer and item editor styles exist", async () => {
        const css = await Bun.file(join(PUBLIC, "app-overrides.css")).text();
        expect(css).toContain(".meal-sheet-meta-drawer");
        expect(css).toContain(".item-edit-drawer");
        expect(css).toContain(".item-row-toggle");
    });
});
