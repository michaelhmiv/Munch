import { expect, test } from "bun:test";

async function source(path: string): Promise<string> {
    return Bun.file(path).text();
}

test("web diary meal cards are compact summary cards; provenance lives in the Meal Sheet (PR #365)", async () => {
    const [html, css, appJs] = await Promise.all([
        source("./public/app.html"),
        source("./public/app-overrides.css"),
        source("./public/app.js"),
    ]);

    // The density pass's card rewrite is gone: no heading replacement
    // with a food count, and no "Log details" / "Source & estimate"
    // disclosures burying description, notes and source badges.
    expect(html).not.toContain("enhanceMealCard");
    expect(html).not.toContain('auditSummary.textContent = "Log details"');
    expect(html).not.toContain('summary.textContent = "Source & estimate"');
    expect(html).not.toContain("heading.textContent = `${rows.length} food");
    expect(css).not.toContain(".meal-card.is-structured");
    // PR #365 (owner-approved 2026-12-01) supersedes the F3 card law:
    // the Today card is a compact summary card — the whole card is one
    // button opening the Meal Sheet, carrying only the meal's name,
    // time, kcal/macros and a one-line items preview. Per-item
    // description detail and provenance moved into the Meal Sheet.
    const cardStart = appJs.indexOf("function mealCard(meal)");
    expect(cardStart).toBeGreaterThan(-1);
    const card = appJs.slice(cardStart, appJs.indexOf("\n}\n", cardStart));
    expect(card).toContain('class="meal-card meal-card-compact"');
    expect(card).toContain('class="meal-summary-card"');
    expect(card).toContain('data-action="view-meal-details"');
    // The card is still named by the meal's own description
    // (mealDisplayName returns it verbatim unless it is the photo
    // placeholder, in which case the meal is named from its items).
    expect(card).toContain(
        '<span class="meal-summary-name">${escapeHtml(mealDisplayName(meal))}</span>',
    );
    expect(card).toContain('class="meal-summary-kcal"');
    expect(card).toContain("formatTime(meal.logged_at)");
    expect(card).toContain('class="meal-summary-items"');
    // No per-item provenance on the card surface anymore.
    expect(card).not.toContain("demo-source-row");
    expect(card).not.toContain("sourceBadge");
    // The naming rule itself is unchanged.
    expect(appJs).toContain(
        "if (description && description !== PHOTO_PLACEHOLDER_DESCRIPTION)",
    );
    // Provenance now lives on the Meal Sheet item row's sub-line.
    expect(appJs).toContain(
        '<span class="item-row-sub">${escapeHtml(portionText)} · ${escapeHtml(mealSheetSourceLabel(item))}</span>',
    );
    expect(css).toContain(".food-audit");
    expect(css).toContain(".settings-index-card");
});

test("logged-meal widget stays compact while retaining food and audit details", async () => {
    const template = await source(
        "./public/widgets/src/templates/meal-logged.html",
    );

    expect(template).toContain("View ${items.length} food");
    expect(template).toContain("Source & estimate");
    expect(template).toContain("Log details");
    expect(template).toContain("originalTitle");
    expect(template).toContain("P ${fmt(meal.protein_g, 1)}g");
    expect(template).not.toContain("Today after this meal");
});

test("meal-review widget exposes approval data first and estimate audit second", async () => {
    const template = await source(
        "./public/widgets/src/templates/meal-review.html",
    );

    expect(template).toContain("Estimate details");
    expect(template).toContain("Original description");
    expect(template).toContain("sourceRows");
    expect(template).toContain("review-flags");
    expect(template).toContain("Needs input");
    expect(template).not.toContain("How Munch estimated this");
});
