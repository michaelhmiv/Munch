import { App } from "@capacitor/app";
import {
    CapacitorBarcodeScanner,
    CapacitorBarcodeScannerAndroidScanningLibrary,
    CapacitorBarcodeScannerCameraDirection,
    CapacitorBarcodeScannerTypeHintALLOption,
} from "@capacitor/barcode-scanner";
import { Camera } from "@capacitor/camera";
// MediaTypeSelection.Video = 1 in @capacitor/camera (CJS dist omits the TS enum export).
const MEDIA_TYPE_VIDEO = 1;
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
    getMunchPlatformKind,
    installOfflineBanner,
    isConnectivityError,
    isOffline,
    LINK_PROMPT_NATIVE_HEADER,
    notifyAuthenticationRequired,
    requestJson,
    resolveMunchApiUrl,
    SESSION_EXPIRED_PRESERVED_MESSAGE,
    setBeforeAuthenticationRequired,
    setMunchPlatformAdapter,
    triggerAuthenticationRequired,
} from "../public/app-api.js";
import {
    installedAppRoute,
    installedLoginHref,
    installedRouteFromUrl,
} from "./navigation.js";

const API_BASE_URL = "https://munch.business";
const LOGIN_PATH = "/mobile-login.html";
const FOREGROUND_SESSION_RECHECK_MS = 5 * 60 * 1000;

const MunchSecureSession = registerPlugin("MunchSecureSession");
const MunchPlayBilling = registerPlugin("MunchPlayBilling");
const MunchGoogleSignIn = registerPlugin("MunchGoogleSignIn");
const MunchAppleSignIn = registerPlugin("MunchAppleSignIn");
const MunchAds = registerPlugin("MunchAds");
window.MunchAds = Object.freeze({
    setBannerVisible(options) {
        return MunchAds.setBannerVisible(options);
    },
    showPrivacyOptions() {
        return MunchAds.showPrivacyOptions();
    },
});
// Composer wave C2 (approved 2026-11-11): the meal composer's single
// search row carries a scanner icon instead of the typed barcode
// field + Look up button. app.js feature-detects this bridge exactly
// like MunchAds; the scan itself is the same Capacitor path the
// Pantry page uses (scanInstalledBarcode below).
window.MunchScan = Object.freeze({
    scanBarcode() {
        return scanInstalledBarcode();
    },
});
let backgroundedAt = null;
let foregroundSessionCheck = null;
const mobileAuthCallbacks = new Map();

async function storedToken() {
    try {
        const result = await MunchSecureSession.getToken();
        return typeof result?.token === "string" && result.token.length > 0
            ? result.token
            : null;
    } catch {
        return null;
    }
}

async function clearStoredToken() {
    try {
        await MunchSecureSession.clearToken();
    } catch {
        // A missing native plugin is treated as a signed-out state. The Android
        // build registers this plugin before BridgeActivity starts.
    }
}

async function replaceStoredToken(token) {
    if (typeof token !== "string" || !token) return;
    try {
        await MunchSecureSession.setToken({ token });
    } catch {
        // Keep the existing session in memory/storage if token refresh storage
        // fails. A later authenticated API request will still validate it.
    }
}

// Cross-provider collision prompt — native pending record (2026-11-12).
// The web records the attempted provider in the server-set
// munch_link_prompt cookie, but this runtime's transport is bearer
// tokens with credentials omitted from a packaged origin, so that
// cookie can never reach the packaged app's session-bound requests.
// The record therefore lives in the native secure store instead
// (MunchSecureSession's encrypted pending-link-prompt slot), with the
// same semantics as the cookie: the attempted provider's id, a
// 30-minute TTL, cleared the moment the prompt is answered. It is not
// a credential and proves nothing — after the original-method
// sign-in, the app shell presents it to GET
// /api/app/sign-in-methods/link-prompt as the
// LINK_PROMPT_NATIVE_HEADER hint, and the server still offers the
// prompt only when that provider is genuinely unlinked for the
// signed-in account; confirming runs the session-bound Amendment I
// link with a fresh native ID token (nativeProviderIdToken below).
const LINK_PROMPT_PROVIDER_IDS = ["google", "apple"];
const LINK_PROMPT_TTL_MS = 30 * 60 * 1000;

async function recordPendingLinkPrompt(provider) {
    if (!LINK_PROMPT_PROVIDER_IDS.includes(provider)) return;
    try {
        await MunchSecureSession.setPendingLinkPrompt({
            value: JSON.stringify({ provider, recordedAt: Date.now() }),
        });
    } catch {
        // A missing native store or a storage failure loses only the
        // automatic prompt: the collision error still names the
        // original-method path, and Settings linking remains available
        // after sign-in.
    }
}

export async function pendingNativeLinkPrompt() {
    let raw;
    try {
        const stored = await MunchSecureSession.getPendingLinkPrompt();
        raw = stored?.value;
    } catch {
        return null;
    }
    if (typeof raw !== "string" || !raw) return null;
    let record;
    try {
        record = JSON.parse(raw);
    } catch {
        record = null;
    }
    const provider = record?.provider;
    const recordedAt = record?.recordedAt;
    if (
        !LINK_PROMPT_PROVIDER_IDS.includes(provider) ||
        typeof recordedAt !== "number" ||
        recordedAt > Date.now() ||
        Date.now() - recordedAt > LINK_PROMPT_TTL_MS
    ) {
        await clearPendingNativeLinkPrompt();
        return null;
    }
    return provider;
}

export async function clearPendingNativeLinkPrompt() {
    try {
        await MunchSecureSession.clearPendingLinkPrompt();
    } catch {
        // Best-effort: an expired or answered record the plugin cannot
        // clear is still bounded by the TTL check on every read.
    }
}

export function installedReturnRoute(value) {
    return installedAppRoute(value) || "/app";
}

export function currentInstalledAppRoute() {
    return installedReturnRoute(`${location.pathname}${location.search}`);
}

export function installedLoginUrl(returnTo = currentInstalledAppRoute()) {
    return installedLoginHref(returnTo);
}

function moveToLogin(returnTo = currentInstalledAppRoute()) {
    const href = installedLoginHref(returnTo);
    if (location.pathname === LOGIN_PATH) {
        history.replaceState({}, "", href);
        return;
    }
    location.replace(href);
}

function navigateInstalledRoute(route, replace = false) {
    const safeRoute = installedAppRoute(route);
    if (!safeRoute) return null;
    if (replace) history.replaceState({}, "", safeRoute);
    else history.pushState({}, "", safeRoute);
    window.dispatchEvent(new PopStateEvent("popstate"));
    return safeRoute;
}

setMunchPlatformAdapter({
    kind: "mobile",
    apiBaseUrl: API_BASE_URL,
    getAccessToken: storedToken,
    async onAuthenticationRequired() {
        const returnTo = currentInstalledAppRoute();
        await clearStoredToken();
        moveToLogin(returnTo);
    },
});

export {
    getMunchPlatformKind,
    installOfflineBanner,
    isConnectivityError,
    isOffline,
    LINK_PROMPT_NATIVE_HEADER,
    notifyAuthenticationRequired,
    requestJson,
    resolveMunchApiUrl,
    SESSION_EXPIRED_PRESERVED_MESSAGE,
    setBeforeAuthenticationRequired,
    triggerAuthenticationRequired,
};

export async function hasStoredSession() {
    return Boolean(await storedToken());
}

export async function restoreInstalledEntryRoute(explicitRoute) {
    try {
        const launch = await App.getLaunchUrl();
        const authenticatedRoute = await completeMobileMagicLink(launch?.url);
        if (authenticatedRoute) {
            return navigateInstalledRoute(authenticatedRoute, true);
        }
        const launchedRoute = installedRouteFromUrl(launch?.url);
        if (launchedRoute) return navigateInstalledRoute(launchedRoute, true);
    } catch {
        // A missing launch URL is a normal app start.
    }

    const requested = installedAppRoute(explicitRoute);
    if (requested) return navigateInstalledRoute(requested, true);

    return installedAppRoute(`${location.pathname}${location.search}`);
}

function randomBase64Url(byteLength = 32) {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (const value of bytes) binary += String.fromCharCode(value);
    return btoa(binary)
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
}

async function sha256Base64Url(value) {
    const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value),
    );
    let binary = "";
    for (const byte of new Uint8Array(digest)) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary)
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
}

const CONNECTIVITY_MESSAGE =
    "Can't reach Munch right now. Check your connection and try again.";

async function jsonRequest(path, body) {
    let response;
    try {
        response = await fetch(new URL(path, API_BASE_URL), {
            method: "POST",
            credentials: "omit",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
        });
    } catch {
        throw new Error(CONNECTIVITY_MESSAGE);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(
            payload?.message ||
                payload?.error ||
                `The sign-in request failed (${response.status})`,
        );
    }
    return payload;
}

export async function requestMobileMagicLink(email, returnTo = "/app") {
    const normalizedEmail = String(email || "")
        .trim()
        .toLowerCase();
    if (!normalizedEmail || normalizedEmail.length > 320) {
        throw new Error("Enter a valid email address");
    }

    const state = randomBase64Url();
    const codeVerifier = randomBase64Url();
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const route = installedReturnRoute(returnTo);
    await MunchSecureSession.setPendingAuth({
        value: JSON.stringify({
            state,
            codeVerifier,
            returnTo: route,
        }),
    });

    const callbackURL = new URL("/mobile/auth/handoff/complete", API_BASE_URL);
    callbackURL.searchParams.set("state", state);
    callbackURL.searchParams.set("code_challenge", codeChallenge);

    try {
        await jsonRequest("/api/auth/sign-in/magic-link", {
            email: normalizedEmail,
            name: "Munch user",
            callbackURL: `${callbackURL.pathname}${callbackURL.search}`,
            newUserCallbackURL: `${callbackURL.pathname}${callbackURL.search}`,
            errorCallbackURL: "/connect/error",
        });
    } catch (error) {
        await MunchSecureSession.clearPendingAuth();
        throw error;
    }
}

async function googleSignInConfig() {
    let response;
    try {
        response = await fetch(
            new URL("/mobile/auth/google-config", API_BASE_URL),
            {
                method: "GET",
                credentials: "omit",
                headers: { Accept: "application/json" },
            },
        );
    } catch {
        throw new Error(CONNECTIVITY_MESSAGE);
    }
    const payload = await response.json().catch(() => ({}));
    // Per-platform config (Amendment G): the endpoint's top-level
    // fields describe the packaged Android flow — Credential Manager
    // takes the web client ID as its server client ID — while the
    // iOS block hands out the iOS client ID the GIDSignIn plugin
    // configures with, plus the web client ID as its serverClientID.
    // Each platform reads only its own block, so a platform whose
    // OAuth client does not exist yet stays honestly unconfigured
    // here instead of borrowing the other platform's readiness.
    if (Capacitor.getPlatform() === "ios") {
        const ios = payload.platforms?.ios;
        if (
            !response.ok ||
            !ios?.configured ||
            !ios.clientId ||
            !ios.webClientId
        ) {
            throw new Error("Google sign-in is not configured yet");
        }
        return {
            platform: "ios",
            clientId: ios.clientId,
            serverClientId: ios.webClientId,
        };
    }
    if (!response.ok || !payload.configured || !payload.webClientId) {
        throw new Error("Google sign-in is not configured yet");
    }
    return { platform: "android", webClientId: payload.webClientId };
}

async function requestGoogleIdToken() {
    const config = await googleSignInConfig();
    const nonce = randomBase64Url();
    const credential =
        config.platform === "ios"
            ? await MunchGoogleSignIn.signIn({
                  clientId: config.clientId,
                  serverClientId: config.serverClientId,
                  nonce,
              })
            : await MunchGoogleSignIn.signIn({
                  webClientId: config.webClientId,
                  nonce,
              });
    if (typeof credential?.idToken !== "string" || !credential.idToken) {
        throw new Error("Google did not return a sign-in token");
    }
    return { idToken: credential.idToken, nonce };
}

/**
 * Fresh provider ID token for the packaged app's session-bound link
 * (Settings -> Sign-in methods -> Link and the collision prompt's
 * confirm leg): Google linking completes in place with a native token
 * on both platforms (Credential Manager on Android, GIDSignIn on iOS),
 * and Apple linking completes in place with ASAuthorization on iOS.
 * The web consent redirect the shared shell falls back to cannot
 * complete against a bearer session, so on Android (where Apple has no
 * native bridge) we refuse honestly instead of bouncing the WebView.
 */
export async function nativeProviderIdToken(provider) {
    if (provider === "google") {
        const { idToken } = await requestGoogleIdToken();
        return idToken;
    }
    if (provider === "apple") {
        if (Capacitor.getPlatform() !== "ios") {
            throw new Error(
                "Sign in with Apple can only be linked from an iOS device or on the web at munch.business.",
            );
        }
        const { idToken } = await requestAppleIdToken();
        return idToken;
    }
    return null;
}

export async function signInWithGoogle() {
    const { idToken, nonce } = await requestGoogleIdToken();

    const response = await fetch(
        new URL("/api/auth/sign-in/social", API_BASE_URL),
        {
            method: "POST",
            credentials: "omit",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                provider: "google",
                idToken: { token: idToken, nonce },
                callbackURL: "/app",
            }),
        },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        // Cross-provider collision (2026-11-12): the Google identity's
        // email belongs to an existing account that signs in another
        // way. Never the raw "account not linked" — record the attempt
        // as a pending link prompt (the native equivalent of the web's
        // link-conflict cookie), so once the user is in with their
        // original method the app shell asks whether to add Google to
        // that same account, at sign-in, not buried in Settings.
        if (payload?.code === "OAUTH_LINK_ERROR") {
            await recordPendingLinkPrompt("google");
            throw new Error(
                "This email already has a Munch account with a different sign-in method. Sign in with that method first (for example, your email link or Apple) — once you're in, we'll ask whether you'd like to add Google as another way to sign in to the same account.",
            );
        }
        throw new Error(
            payload?.message || payload?.error || "Google sign-in failed",
        );
    }
    const token = response.headers.get("set-auth-token");
    if (!token) {
        throw new Error("Munch did not return an installed-app session token");
    }
    await MunchSecureSession.setToken({ token });
    await MunchSecureSession.clearPendingAuth();
    return payload;
}

export async function isGoogleSignInAvailable() {
    try {
        await googleSignInConfig();
        return true;
    } catch {
        return false;
    }
}

async function appleSignInConfig() {
    let response;
    try {
        response = await fetch(
            new URL("/mobile/auth/apple-config", API_BASE_URL),
            {
                method: "GET",
                credentials: "omit",
                headers: { Accept: "application/json" },
            },
        );
    } catch {
        throw new Error(CONNECTIVITY_MESSAGE);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.configured) {
        throw new Error("Apple sign-in is not configured yet");
    }
    return payload;
}

async function requestAppleIdToken() {
    await appleSignInConfig();
    const nonce = randomBase64Url();
    // The native plugin puts the SHA-256 hex of this nonce on the
    // ASAuthorization request; the raw nonce travels in the idToken
    // body, and the server's Apple verifier accepts the token's nonce
    // claim when it matches either form (see MunchAppleSignInPlugin).
    const credential = await MunchAppleSignIn.signIn({ nonce });
    if (typeof credential?.idToken !== "string" || !credential.idToken) {
        throw new Error("Apple did not return a sign-in token");
    }
    return { idToken: credential.idToken, nonce };
}

export async function signInWithApple() {
    const { idToken, nonce } = await requestAppleIdToken();

    const response = await fetch(
        new URL("/api/auth/sign-in/social", API_BASE_URL),
        {
            method: "POST",
            credentials: "omit",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                provider: "apple",
                idToken: { token: idToken, nonce },
                callbackURL: "/app",
            }),
        },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        // Cross-provider collision (2026-11-12): mirror Google's
        // OAUTH_LINK_ERROR handling so an Apple identity colliding
        // with an existing account records the pending link prompt
        // instead of surfacing raw server copy.
        if (payload?.code === "OAUTH_LINK_ERROR") {
            await recordPendingLinkPrompt("apple");
            throw new Error(
                "This email already has a Munch account with a different sign-in method. Sign in with that method first (for example, your email link or Google) — once you're in, we'll ask whether you'd like to add Apple as another way to sign in to this same account.",
            );
        }
        throw new Error(
            payload?.message || payload?.error || "Apple sign-in failed",
        );
    }
    const token = response.headers.get("set-auth-token");
    if (!token) {
        throw new Error("Munch did not return an installed-app session token");
    }
    await MunchSecureSession.setToken({ token });
    await MunchSecureSession.clearPendingAuth();
    return payload;
}

export async function isAppleSignInAvailable() {
    // The native ASAuthorization flow exists only in the packaged iOS
    // app; on Android the plugin is absent and this must read as
    // unavailable without even consulting the server config.
    try {
        if (Capacitor.getPlatform() !== "ios") return false;
        await appleSignInConfig();
        return true;
    } catch {
        return false;
    }
}

function mobileAuthCallback(value) {
    try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" &&
            parsed.hostname === "munch.business" &&
            parsed.pathname === "/mobile/auth/callback"
            ? parsed
            : null;
    } catch {
        return null;
    }
}

async function completeMobileMagicLink(value) {
    const callback = mobileAuthCallback(value);
    if (!callback) return null;
    const cached = mobileAuthCallbacks.get(value);
    if (cached) return cached;

    const completion = (async () => {
        const code = callback.searchParams.get("code") || "";
        const state = callback.searchParams.get("state") || "";
        const stored = await MunchSecureSession.getPendingAuth();
        let pending;
        try {
            pending = JSON.parse(stored?.value || "{}");
        } catch {
            pending = {};
        }
        if (
            !code ||
            !state ||
            state !== pending.state ||
            typeof pending.codeVerifier !== "string"
        ) {
            throw new Error("This sign-in link is not waiting on this device");
        }

        const result = await jsonRequest("/mobile/auth/handoff/exchange", {
            code,
            codeVerifier: pending.codeVerifier,
        });
        if (typeof result?.token !== "string" || !result.token) {
            throw new Error("Munch did not complete the installed-app sign-in");
        }
        await MunchSecureSession.setToken({ token: result.token });
        await MunchSecureSession.clearPendingAuth();
        return installedReturnRoute(pending.returnTo);
    })();
    mobileAuthCallbacks.set(value, completion);
    return completion;
}

function redirectAfterMobileAuth(route) {
    const safeRoute = installedReturnRoute(route);
    location.replace(`/index.html?route=${encodeURIComponent(safeRoute)}`);
}

export async function signOutInstalledSession() {
    const token = await storedToken();
    try {
        if (token) {
            await fetch(new URL("/api/auth/sign-out", API_BASE_URL), {
                method: "POST",
                credentials: "omit",
                headers: {
                    Accept: "application/json",
                    Authorization: `Bearer ${token}`,
                },
            });
        }
    } finally {
        await clearStoredToken();
        // A pending link prompt belongs to the collision that recorded
        // it, not to whoever signs in next on this device.
        await clearPendingNativeLinkPrompt();
    }
}

async function validateForegroundSession() {
    if (location.pathname === LOGIN_PATH) return;
    const token = await storedToken();
    if (!token) {
        await notifyAuthenticationRequired({
            reason: "missing_token",
            path: "/api/auth/get-session",
            method: "GET",
        });
        return;
    }

    try {
        const response = await fetch(
            new URL("/api/auth/get-session", API_BASE_URL),
            {
                method: "GET",
                credentials: "omit",
                headers: {
                    Accept: "application/json",
                    Authorization: `Bearer ${token}`,
                },
            },
        );
        if (
            !response.ok &&
            response.status !== 401 &&
            response.status !== 403
        ) {
            return;
        }
        const session = response.ok
            ? await response.json().catch(() => null)
            : null;
        if (!response.ok || !session?.session || !session?.user) {
            await notifyAuthenticationRequired({
                reason: "unauthorized",
                path: "/api/auth/get-session",
                method: "GET",
            });
            return;
        }
        const refreshedToken = response.headers.get("set-auth-token");
        if (refreshedToken && refreshedToken !== token) {
            await replaceStoredToken(refreshedToken);
        }
    } catch {
        // Network transitions are normal when an app returns to foreground.
        // Existing credentials remain in place and the next API call can retry.
    }
}

export async function getInstalledPlayBillingConfig() {
    return requestJson("/billing/google-play/config");
}

function storeSubscriptionBlocksNewPurchase(subscription) {
    return subscription?.blocksNewPurchase === true;
}

async function verifyInstalledPlayPurchase(purchaseToken) {
    if (typeof purchaseToken !== "string" || !purchaseToken) {
        throw new Error(
            "Google Play did not return a completed purchase token",
        );
    }
    return requestJson("/billing/google-play/verify", {
        method: "POST",
        body: JSON.stringify({ purchase_token: purchaseToken }),
    });
}

export async function getInstalledPremiumProduct() {
    const config = await getInstalledPlayBillingConfig();
    if (!config.configured) {
        throw new Error("Google Play billing is not configured yet");
    }
    return MunchPlayBilling.getPremiumProduct({
        productId: config.productId,
        basePlanId: config.basePlanId,
    });
}

export async function purchaseInstalledPremium() {
    const config = await getInstalledPlayBillingConfig();
    if (!config.configured) {
        throw new Error("Google Play billing is not configured yet");
    }
    if (storeSubscriptionBlocksNewPurchase(config.currentSubscription)) {
        return {
            state: "already_subscribed",
            provider: config.currentSubscription.provider,
        };
    }
    const result = await MunchPlayBilling.purchasePremium({
        productId: config.productId,
        basePlanId: config.basePlanId,
        obfuscatedAccountId: config.obfuscatedAccountId,
    });
    if (result?.state !== "purchased") return result;
    const verified = await verifyInstalledPlayPurchase(result.purchaseToken);
    return { state: "verified", subscription: verified };
}

export async function restoreInstalledPremium() {
    const config = await getInstalledPlayBillingConfig();
    if (!config.configured) {
        return { state: "unavailable" };
    }
    const result = await MunchPlayBilling.restorePremium({
        productId: config.productId,
    });
    if (result?.state !== "purchased") return result;
    const verified = await verifyInstalledPlayPurchase(result.purchaseToken);
    return { state: "verified", subscription: verified };
}

export async function openInstalledSubscriptionManagement() {
    const config = await getInstalledPlayBillingConfig();
    return MunchPlayBilling.openSubscriptionManagement({
        productId: config.productId,
        packageName: config.packageName,
    });
}

export async function takeInstalledPhoto() {
    return Camera.takePhoto({
        quality: 88,
        targetWidth: 1568,
        targetHeight: 1568,
        correctOrientation: true,
        saveToGallery: false,
        includeMetadata: true,
        editable: "no",
    });
}

export async function chooseInstalledPhoto() {
    const result = await Camera.chooseFromGallery({
        quality: 88,
        targetWidth: 1568,
        targetHeight: 1568,
        correctOrientation: true,
        allowMultipleSelection: false,
        includeMetadata: true,
        editable: "no",
    });
    return result.results?.[0] ?? null;
}

/** Multi-select gallery pick for multi-photo surfaces (cook photos). */
export async function chooseInstalledPhotos() {
    const result = await Camera.chooseFromGallery({
        quality: 88,
        targetWidth: 1568,
        targetHeight: 1568,
        correctOrientation: true,
        allowMultipleSelection: true,
        includeMetadata: true,
        editable: "no",
    });
    return result.results ?? [];
}

/** Native camera video capture for Pantry walkthrough / prep clips. */
export async function recordInstalledVideo() {
    return Camera.recordVideo({
        saveToGallery: false,
        includeMetadata: true,
        isPersistent: false,
    });
}

/** Native gallery video picker for Pantry walkthrough / prep clips. */
export async function chooseInstalledVideo() {
    const result = await Camera.chooseFromGallery({
        mediaType: MEDIA_TYPE_VIDEO,
        allowMultipleSelection: false,
        includeMetadata: true,
    });
    return result.results?.[0] ?? null;
}

export async function scanInstalledBarcode() {
    return CapacitorBarcodeScanner.scanBarcode({
        hint: CapacitorBarcodeScannerTypeHintALLOption.ALL,
        scanInstructions: "Center the food barcode in the frame",
        scanButton: false,
        cameraDirection: CapacitorBarcodeScannerCameraDirection.BACK,
        cancelButtonAccessibilityLabel: "Cancel barcode scan",
        torchButtonOnAccessibilityLabel: "Turn flashlight off",
        torchButtonOffAccessibilityLabel: "Turn flashlight on",
        android: {
            scanningLibrary:
                CapacitorBarcodeScannerAndroidScanningLibrary.MLKIT,
        },
    });
}

// S4 Android back behaviour (standard pattern): an open dialog
// consumes back first; then WebView/SPA history while there is
// somewhere in-app to go; at the shell root (/app, the login page, or
// a top-level packaged page) back exits the app. It never strands the
// user on a dead view and never exits mid-dialog.
App.addListener("backButton", ({ canGoBack }) => {
    const openDialog = document.querySelector("dialog[open]");
    if (openDialog) {
        // Route the close through the dialog's own path: a raw
        // .close() bypasses the close button's handler (animated
        // close, focus restoration) and any cancel listener guarding
        // unsaved work. (From closed PR #342.)
        const closeButton = openDialog.querySelector(
            '[data-action="close-dialog"]',
        );
        if (closeButton instanceof HTMLElement) {
            closeButton.click();
            return;
        }
        const cancelEvent = new Event("cancel", { cancelable: true });
        if (openDialog.dispatchEvent(cancelEvent)) {
            openDialog.close();
        }
        return;
    }
    if (canGoBack) {
        window.history.back();
        return;
    }
    const route = installedAppRoute(location.pathname);
    if (route && route !== "/app") {
        navigateInstalledRoute("/app");
        return;
    }
    void App.exitApp();
});

App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) {
        backgroundedAt = Date.now();
        return;
    }
    const elapsed = backgroundedAt == null ? 0 : Date.now() - backgroundedAt;
    backgroundedAt = null;
    if (elapsed < FOREGROUND_SESSION_RECHECK_MS || foregroundSessionCheck)
        return;
    foregroundSessionCheck = validateForegroundSession().finally(() => {
        foregroundSessionCheck = null;
    });
});

App.addListener("appUrlOpen", ({ url }) => {
    if (mobileAuthCallback(url)) {
        void completeMobileMagicLink(url)
            .then((route) => {
                if (route) redirectAfterMobileAuth(route);
                else moveToLogin(currentInstalledAppRoute());
            })
            .catch(() => {
                void MunchSecureSession.clearPendingAuth();
                const returnTo = encodeURIComponent(currentInstalledAppRoute());
                location.replace(
                    `${LOGIN_PATH}?return_to=${returnTo}&auth_error=handoff`,
                );
            });
        return;
    }
    const route = installedRouteFromUrl(url);
    if (!route) return;
    if (location.pathname === LOGIN_PATH) {
        history.replaceState({}, "", installedLoginHref(route));
        return;
    }
    navigateInstalledRoute(route);
});

App.addListener("appRestoredResult", (event) => {
    if (
        event?.success !== true ||
        event.pluginId !== "Camera" ||
        !["takePhoto", "recordVideo", "chooseFromGallery", "getPhoto"].includes(
            event.methodName,
        )
    ) {
        return;
    }
    const data =
        event.methodName === "chooseFromGallery"
            ? event.data?.results?.[0]
            : event.data;
    if (!data?.webPath) return;
    window.dispatchEvent(
        new CustomEvent("munch:camera-restored", { detail: data }),
    );
});
