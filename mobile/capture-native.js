import {
    chooseInstalledPhoto,
    chooseInstalledPhotos,
    chooseInstalledVideo,
    recordInstalledVideo,
    takeInstalledPhoto,
} from "./mobile-runtime.js";

/**
 * Photo-flow P8: ONE native enhancer for the shared capture control.
 *
 * Every capture point in the app renders the same control
 * (public/photo-capture.js): Take photo / Choose from library buttons
 * over a hidden file input (and Record video / Choose video for
 * [data-video-capture]). On the web those buttons drive the input
 * (camera via capture="environment"). Packaged, this module upgrades
 * every [data-photo-capture] and [data-video-capture] control in place:
 * it flags the control data-native-capture="true" (which disables the
 * web click wiring) and drives @capacitor/camera instead — then hands
 * the captured files to the control's own input, so every existing
 * consumer works unchanged.
 */

const PENDING_KEY = "munch.pendingCapture";
// Contract constants mirrored from public/photo-capture.js.
const PHOTO_CAPTURE_CHANGE_EVENT = "photo-capture:change";
const VIDEO_CAPTURE_CHANGE_EVENT = "video-capture:change";
const PHOTO_CAPTURE_CANCEL_EVENT = "photo-capture:cancel";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LOCAL_VIDEO_BYTES = 250 * 1024 * 1024;

function imageExtension(result) {
    const format = String(result?.metadata?.format || "jpeg").toLowerCase();
    if (format === "jpg" || format === "jpeg") return "jpg";
    if (format === "png" || format === "webp") return format;
    return "jpg";
}

function mimeType(result, blob) {
    if (blob.type?.startsWith("image/")) return blob.type;
    const format = imageExtension(result);
    return format === "jpg" ? "image/jpeg" : `image/${format}`;
}

function videoExtension(result, blob) {
    const type = String(blob?.type || "").toLowerCase();
    if (type.includes("webm")) return "webm";
    if (type.includes("quicktime") || type.includes("mov")) return "mov";
    const format = String(result?.metadata?.format || "").toLowerCase();
    if (format === "mov" || format === "webm" || format === "mp4") {
        return format;
    }
    return "mp4";
}

function videoMimeType(result, blob) {
    if (blob?.type?.startsWith("video/")) return blob.type;
    const ext = videoExtension(result, blob);
    if (ext === "mov") return "video/quicktime";
    if (ext === "webm") return "video/webm";
    return "video/mp4";
}

async function fileFromNativeResult(result, label) {
    if (!result?.webPath) {
        throw new Error("The captured image was unavailable.");
    }
    const response = await fetch(result.webPath);
    if (!response.ok) throw new Error("The captured image could not be read.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("The captured image was empty.");
    if (blob.size > MAX_IMAGE_BYTES) {
        throw new Error("Image exceeds the 8 MB limit.");
    }
    return new File(
        [blob],
        `${label}-${Date.now()}.${imageExtension(result)}`,
        {
            type: mimeType(result, blob),
            lastModified: Date.now(),
        },
    );
}

async function videoFileFromNativeResult(result, label) {
    if (!result?.webPath) {
        throw new Error("The captured video was unavailable.");
    }
    const response = await fetch(result.webPath);
    if (!response.ok) throw new Error("The captured video could not be read.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("The captured video was empty.");
    if (blob.size > MAX_LOCAL_VIDEO_BYTES) {
        throw new Error(
            "Video is too large to process. Try a shorter clip under 60 seconds.",
        );
    }
    const ext = videoExtension(result, blob);
    return new File([blob], `${label}-${Date.now()}.${ext}`, {
        type: videoMimeType(result, blob),
        lastModified: Date.now(),
    });
}

function controlInput(control) {
    return control.querySelector(
        "input.photo-capture-input, input.video-capture-input",
    );
}

function surfaceStatus(control, message) {
    const input = controlInput(control);
    let target = null;
    if (input?.id === "meal-photo-file") {
        target = document.getElementById("meal-photo-status");
    } else if (
        input?.id === "pantry-photo" ||
        input?.id === "pantry-video" ||
        input?.id === "receipt-photo"
    ) {
        target = document.getElementById("status");
    }
    if (target) target.textContent = message;
}

function notifyCaptureCancelled(control) {
    control.dispatchEvent(
        new CustomEvent(PHOTO_CAPTURE_CANCEL_EVENT, {
            bubbles: true,
            detail: { control },
        }),
    );
}

function deliverFiles(control, files, { append = false } = {}) {
    const input = controlInput(control);
    if (!input || !files.length) return false;
    const transfer = new DataTransfer();
    if (append) {
        for (const file of input.files ?? []) transfer.items.add(file);
    }
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    const line = control.querySelector("[data-capture-files]");
    if (line) {
        line.textContent =
            input.files.length === 1
                ? input.files[0].name
                : `${input.files.length} files selected`;
    }
    const eventName = input.classList.contains("video-capture-input")
        ? VIDEO_CAPTURE_CHANGE_EVENT
        : PHOTO_CAPTURE_CHANGE_EVENT;
    control.dispatchEvent(
        new CustomEvent(eventName, {
            bubbles: true,
            detail: { control, files: [...input.files] },
        }),
    );
    return true;
}

function afterDelivery(control) {
    const input = controlInput(control);
    const reviewSelector = control.dataset.captureReviewButton;
    if (reviewSelector) {
        document.querySelector(reviewSelector)?.click();
    }
    if (input?.id === "meal-photo-file") {
        // Photo-flow audit (2026-11-12): delivery now submits the
        // estimate automatically — there is no Estimate button to
        // point at anymore.
        surfaceStatus(control, "Photo added.");
    }
}

function rememberPending(control) {
    const input = controlInput(control);
    if (!input?.id) return;
    try {
        sessionStorage.setItem(
            PENDING_KEY,
            JSON.stringify({
                controlId: input.id,
                isVideo: input.classList.contains("video-capture-input"),
            }),
        );
    } catch {
        // sessionStorage can be unavailable; restore is best-effort.
    }
}

function forgetPending() {
    try {
        sessionStorage.removeItem(PENDING_KEY);
    } catch {
        // Best-effort only.
    }
}

async function captureFrom(control, action) {
    const input = controlInput(control);
    if (!input) return;
    const isVideo =
        action === "record-video" ||
        action === "library-video" ||
        input.classList.contains("video-capture-input");
    const multiple = !isVideo && input.hasAttribute("multiple");
    rememberPending(control);
    surfaceStatus(
        control,
        action === "record-video"
            ? "Opening video camera…"
            : action === "library-video"
              ? "Opening video library…"
              : action === "camera"
                ? "Opening camera…"
                : "Opening photo library…",
    );
    try {
        const files = [];
        if (isVideo) {
            const result =
                action === "record-video"
                    ? await recordInstalledVideo()
                    : await chooseInstalledVideo();
            if (result) {
                files.push(
                    await videoFileFromNativeResult(result, "pantry-video"),
                );
            }
        } else if (action === "camera") {
            const result = await takeInstalledPhoto();
            if (result) files.push(await fileFromNativeResult(result, "photo"));
        } else if (multiple) {
            const results = await chooseInstalledPhotos();
            const fetched = await Promise.all(
                (results ?? []).map((result) =>
                    fileFromNativeResult(result, "photo"),
                ),
            );
            files.push(...fetched);
        } else {
            const result = await chooseInstalledPhoto();
            if (result) files.push(await fileFromNativeResult(result, "photo"));
        }
        if (!files.length) {
            surfaceStatus(control, "");
            notifyCaptureCancelled(control);
            return;
        }
        if (deliverFiles(control, files, { append: multiple })) {
            afterDelivery(control);
        }
    } catch (error) {
        const message = String(
            error?.message ||
                error ||
                (isVideo ? "Video capture failed." : "Image capture failed."),
        );
        if (/cancel/i.test(message)) {
            surfaceStatus(control, "");
            notifyCaptureCancelled(control);
            return;
        }
        if (
            (action === "camera" || action === "record-video") &&
            /permission|denied|not allowed|unavailable/i.test(message)
        ) {
            surfaceStatus(
                control,
                isVideo
                    ? "Camera isn't available — pick a video from your library instead."
                    : "Camera isn't available — pick the photo from your library instead.",
            );
            await captureFrom(control, isVideo ? "library-video" : "library");
            return;
        }
        surfaceStatus(control, message);
    } finally {
        forgetPending();
    }
}

function enhanceControl(control) {
    if (!(control instanceof HTMLElement)) return;
    if (control.dataset.nativeCapture === "true") return;
    if (!controlInput(control)) return;
    control.dataset.nativeCapture = "true";
    control.addEventListener("click", (event) => {
        const button = event.target?.closest?.("[data-capture-action]");
        if (!button || !control.contains(button)) return;
        event.preventDefault();
        const action = button.dataset.captureAction || "library";
        void captureFrom(control, action);
    });
}

function enhanceAll() {
    document
        .querySelectorAll("[data-photo-capture], [data-video-capture]")
        .forEach((control) => enhanceControl(control));
}

// The runtime restores a camera result after the OS killed the app
// mid-capture and forwards it as this event; deliver it to the
// control that started the capture.
window.addEventListener("munch:camera-restored", async (event) => {
    let pending = null;
    try {
        pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    } catch {
        pending = null;
    }
    if (!pending?.controlId || !event.detail) return;
    const input = document.getElementById(pending.controlId);
    const control = input?.closest?.(
        "[data-photo-capture], [data-video-capture]",
    );
    try {
        if (control) {
            const file = pending.isVideo
                ? await videoFileFromNativeResult(event.detail, "pantry-video")
                : await fileFromNativeResult(event.detail, "photo");
            if (
                deliverFiles(control, [file], {
                    append: !pending.isVideo && input.hasAttribute("multiple"),
                })
            ) {
                afterDelivery(control);
            }
        }
    } catch (error) {
        if (control) {
            surfaceStatus(
                control,
                String(error?.message || "Unable to restore captured media."),
            );
        }
    } finally {
        forgetPending();
    }
});

enhanceAll();
new MutationObserver(enhanceAll).observe(document.documentElement, {
    childList: true,
    subtree: true,
});
