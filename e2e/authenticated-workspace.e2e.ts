import { expect, test, type Page } from "@playwright/test";

// Page identity is asserted through the chrome that survived the
// header-band removal (Michael's order, PR #229): the shell no longer
// renders a per-page <h1>, so a landed route is proven by the tab
// title app.js still sets per route plus the nav link the shell marks
// current. Exactly one current link is visible at any width: the
// sidebar copy on desktop, the bottom-nav copy (or its More stand-in
// for sidebar-only routes) on mobile.
function visibleCurrentNav(page: Page, routes: string[]) {
    return page.locator(
        routes
            .map(
                (route) =>
                    `[data-route="${route}"][aria-current="page"]:visible`,
            )
            .join(", "),
    );
}

test("protects private data and supports the core website journey", async ({
    page,
}) => {
    test.setTimeout(120_000);
    const email = process.env.MUNCH_REVIEWER_EMAIL;
    const password = process.env.MUNCH_REVIEWER_PASSWORD;
    if (!email || !password) {
        throw new Error(
            "MUNCH_REVIEWER_EMAIL and MUNCH_REVIEWER_PASSWORD are required",
        );
    }

    const anonymousResponse = await page.request.get("/api/app/bootstrap");
    expect(anonymousResponse.status()).toBe(401);

    await page.goto("/account/password?return_to=%2Fapp");
    await page.getByLabel("Username or email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);

    const bootstrapResponse = page.waitForResponse((response) => {
        return new URL(response.url()).pathname === "/api/app/bootstrap";
    });
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/app\/?$/);
    expect((await bootstrapResponse).status()).toBe(200);
    await expect(page).toHaveTitle(/^Today — Munch$/);
    await expect(visibleCurrentNav(page, ["today"])).toHaveCount(1);
    // No-filler law (addendum 9): Today's old subtitle only restated
    // the obvious and is deleted. The header instead carries the
    // calendar icon — Today's only day navigation (today-navigation
    // brief item 1).
    await expect(
        page.getByText("Your structured nutrition record for this day."),
    ).toHaveCount(0);
    await expect(page.locator('[data-action="open-calendar"]')).toBeVisible();

    if ((page.viewportSize()?.width ?? 0) > 768) {
        await page
            .getByRole("navigation", { name: "Application navigation" })
            .getByRole("link", { name: /Meal Plan/ })
            .click();
    } else {
        // PR #365: the mobile tab for the plan surface is "Kitchen"
        // (the hub that carries Plan | Recipes | Pantry | Cooks).
        await page
            .getByRole("navigation", { name: "Mobile navigation" })
            .getByRole("link", { name: /Kitchen/ })
            .click();
    }

    await expect(page).toHaveURL(/\/app\/plan$/);
    await expect(page).toHaveTitle(/^Meal Plan — Munch$/);
    // The current marker sits on the sidebar Plan link on desktop
    // and on the mobile Kitchen tab (data-route="kitchen") on phone
    // widths — exactly one is visible at either width.
    await expect(visibleCurrentNav(page, ["plan", "kitchen"])).toHaveCount(1);

    await page.goto("/app/settings/billing");
    await expect(page).toHaveTitle(/^Plan & billing — Munch$/);
    await expect(visibleCurrentNav(page, ["settings", "more"])).toHaveCount(1);
    // De-credit slice (Amendments C+D): no credits balance or price
    // list, and AI features are free — the billing page carries the
    // AI features group framed as included for every account.
    await expect(page.getByText("AI task credits")).toHaveCount(0);
    await expect(page.getByText("Balance this month")).toHaveCount(0);
    await expect(
        page.getByRole("heading", { name: "AI features" }),
    ).toBeVisible();
    await expect(page.getByText("Included for everyone")).toBeVisible();
    await page.screenshot({
        path: "test-results/settings-plan-billing.png",
        fullPage: true,
    });

    // T8: the Insights destination retired — its URL lands on Trends,
    // with the Trends title and the Trends nav link marked current.
    await page.goto("/app/insights");
    await expect(page).toHaveURL(/\/app\/trends$/);
    await expect(page).toHaveTitle(/^Trends — Munch$/);
    // PR #365: Trends is a Progress-hub section — the current marker
    // sits on the sidebar Trends link on desktop and on the mobile
    // Progress tab (data-route="progress") on phone widths.
    await expect(visibleCurrentNav(page, ["trends", "progress"])).toHaveCount(
        1,
    );
    await expect
        .poll(() =>
            page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        )
        .toBe(true);
});

test("meal composer logs a food through its portion picker", async ({
    page,
}) => {
    test.setTimeout(120_000);
    const email = process.env.MUNCH_REVIEWER_EMAIL;
    const password = process.env.MUNCH_REVIEWER_PASSWORD;
    if (!email || !password) {
        throw new Error(
            "MUNCH_REVIEWER_EMAIL and MUNCH_REVIEWER_PASSWORD are required",
        );
    }

    await page.goto("/account/password?return_to=%2Fapp");
    await page.getByLabel("Username or email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/app\/?$/);
    await expect(page).toHaveTitle(/^Today — Munch$/);

    // PR #365: the Today header's primary action is labelled
    // "Log meal" (the same data-action="add-meal" entry point).
    await page.locator('[data-action="add-meal"]').click();

    // Composer wave C1–C6 pins (approved 2026-11-11): no typed
    // barcode field, no Look up button, no leading Meal name field;
    // the totals strip pins the top of the composer and the Find
    // foods pane precedes the Selected pane in DOM order.
    const dialog = page.locator("#app-dialog");
    await expect(dialog.locator("#meal-food-barcode")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Look up" })).toHaveCount(
        0,
    );
    await expect(dialog.locator('input[name="description"]')).toHaveCount(0);
    await expect(dialog.locator(".meal-composer-strip")).toBeVisible();
    await expect(
        dialog.getByRole("button", { name: "Scan barcode" }),
    ).toBeVisible();
    const composerOrder = await dialog.evaluate((root) => {
        const strip = root.querySelector(".meal-composer-strip");
        const findFoods = [...root.querySelectorAll("h3")].find(
            (heading) => heading.textContent === "Find foods",
        );
        const selected = root.querySelector("#meal-selected-items");
        const precedes = (a: Element | undefined, b: Element | null) =>
            Boolean(
                a &&
                b &&
                a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
            );
        return {
            stripFirst: precedes(strip as Element, findFoods ?? null),
            findFirst: precedes(findFoods, selected),
        };
    });
    expect(composerOrder).toEqual({ stripFirst: true, findFirst: true });

    const searchInput = page.locator("#meal-food-search");
    await searchInput.fill("milk");

    // Verified results come from the live providers in this lane, so
    // assertions stay on the picker contract, not a specific food:
    // a result row appears, picking it opens the portion dropdown,
    // and the dropdown's options carry real portion labels. Live
    // providers occasionally answer a search with an empty pool
    // (rate limits, circuit breakers), so re-issue the search a few
    // times before treating "no results" as a failure.
    // Scope to verified provider results (data-key="candidate:…"):
    // the desktop and mobile lanes share the reviewer account, so a
    // sibling lane's logged meal can appear under "Recent foods" —
    // recent rows reuse a snapshot and carry no portion dropdown.
    const result = page
        .locator('[data-action="select-meal-option"][data-key^="candidate:"]')
        .first();
    let picked = false;
    for (let attempt = 0; attempt < 3 && !picked; attempt++) {
        if (attempt > 0) {
            await searchInput.fill("");
            await searchInput.fill("milk");
        }
        picked = await result
            .waitFor({ state: "visible", timeout: 20_000 })
            .then(() => true)
            .catch(() => false);
    }
    expect(picked, "food search returned at least one result").toBe(true);
    await result.click();

    // PR #365: the composer is tabbed — picking a food files it
    // under the Selected tab and stays on Find foods; the
    // portion/quantity editor lives in the Selected pane.
    await page
        .locator('[data-action="composer-tab"][data-tab="selected"]')
        .click();

    const portionSelect = page.locator('[data-composer-field="portion_id"]');
    await expect(portionSelect).toBeVisible({ timeout: 30_000 });
    // C4's successor: the new food's quantity/unit editor is the
    // Selected pane's content — visible and editable in place (the
    // old focus pin belonged to the single-pane composer).
    await expect(
        page.locator('[data-composer-field="quantity"]'),
    ).toBeVisible();
    // C6: the pinned strip carries the meal's running totals.
    await expect(page.locator("#meal-composer-totals")).toContainText("kcal");
    // Read the options in one evaluate: probing for an option that
    // may not exist with a waiting locator would burn the test budget.
    const options = await portionSelect.evaluate((select) =>
        [...(select as HTMLSelectElement).options].map((option) => ({
            value: option.value,
            text: option.textContent ?? "",
        })),
    );
    expect(options.length).toBeGreaterThan(0);
    expect(options.at(-1)?.text).toContain("Custom portion");
    // Prefer the "1 cup" option when the picked food offers one (the
    // brief's milk flow); otherwise keep the natural first option.
    const cupOption = options.find((option) => /1 cup/i.test(option.text));
    if (cupOption) await portionSelect.selectOption(cupOption.value);
    await expect(page.locator(".meal-composer-macros")).toContainText("kcal", {
        timeout: 15_000,
    });

    // C6: tapping the strip expands the breakdown inline — the meal
    // total is there, and the composer underneath survives the peek
    // (the form is still open and submittable afterwards).
    await page.locator(".meal-composer-strip").click();
    const breakdown = page.locator("#meal-composer-breakdown");
    await expect(breakdown).toBeVisible();
    await expect(breakdown).toContainText("Meal total");
    await expect(page.locator("#meal-form")).toBeVisible();

    await page.locator('#meal-form button[type="submit"]').click();
    await expect(page.locator("#toast-region")).toContainText("Meal logged.", {
        timeout: 30_000,
    });
});
