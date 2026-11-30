import type { Hono } from "hono";
import { createHouseholdRouter } from "../households/routes.js";
import { getMunchBetterAuth } from "./auth.js";
import { recoverMissingChatGptOAuthClient } from "./chatgpt-client-recovery.js";
import { createBetterAuthConnectRouter } from "./connect-routes.js";
import { createMobileAuthRouter } from "./mobile-routes.js";
import { createOAuthContinuationRouter } from "./oauth-continuation-routes.js";
import { createPasswordRouter } from "./password-routes.js";
import { createReviewerRouter } from "./reviewer-routes.js";
import { createSignInMethodsRouter } from "./sign-in-methods-routes.js";

export function registerBetterAuthRoutes(app: Hono): void {
    app.route("/", createOAuthContinuationRouter());
    app.route("/", createBetterAuthConnectRouter());
    app.route("/", createSignInMethodsRouter());
    app.route("/", createMobileAuthRouter());
    app.route("/", createPasswordRouter());
    app.route("/", createReviewerRouter());
    app.route("/", createHouseholdRouter());
    app.get("/api/auth/oauth2/authorize", async (c) => {
        await recoverMissingChatGptOAuthClient(c.req.raw);
        const response = await getMunchBetterAuth().handler(c.req.raw);
        const reqUrl = new URL(c.req.url);
        const location = response.headers.get("location");
        let redirectTarget: string | null = null;
        let redirectError: string | null = null;
        let redirectErrorDescription: string | null = null;
        if (location) {
            try {
                const locUrl = new URL(location, reqUrl.origin);
                redirectTarget = `${locUrl.origin}${locUrl.pathname}`;
                redirectError = locUrl.searchParams.get("error");
                redirectErrorDescription =
                    locUrl.searchParams.get("error_description");
            } catch {
                redirectTarget = "unparseable";
            }
        }
        console.log("[oauth2/authorize]", {
            status: response.status,
            clientId: reqUrl.searchParams.get("client_id"),
            scope: reqUrl.searchParams.get("scope"),
            resource: reqUrl.searchParams.get("resource"),
            redirectUri: reqUrl.searchParams.get("redirect_uri"),
            responseType: reqUrl.searchParams.get("response_type"),
            codeChallengeMethod: reqUrl.searchParams.get(
                "code_challenge_method",
            ),
            redirectTarget,
            redirectError,
            redirectErrorDescription,
        });
        return response;
    });
    app.on(["GET", "POST"], "/api/auth/*", (c) =>
        getMunchBetterAuth().handler(c.req.raw),
    );
}
