/**
 * @fileoverview Background service worker for managing extension state,
 * icon updates, and fallback page fetching.
 */

// ==========================================
// 1. STATE MANAGEMENT
// ==========================================

/**
 * Updates the extension toolbar icon based on the enabled state.
 * @param {boolean} enabled
 */
function updateIcon(enabled) {
    const iconPath = enabled ? "images/icon-48.png" : "images/icon-48-disabled.png";
    chrome.action.setIcon({ path: iconPath });
}

/**
 * Retrieves the main enable toggle state.
 * @param {function} callback
 */
function getUserSelectEnabled(callback) {
    chrome.storage.sync.get("userSelectEnabled", (data) => {
        callback(data.userSelectEnabled !== false);
    });
}

// ==========================================
// 2. EVENT LISTENERS
// ==========================================

const refreshIcon = () => getUserSelectEnabled(updateIcon);
refreshIcon();
chrome.runtime.onStartup.addListener(refreshIcon);
chrome.runtime.onInstalled.addListener(refreshIcon);
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.userSelectEnabled) refreshIcon();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "GET_SITE") {
        const url = sender.tab?.url;
        sendResponse({ site: url ? new URL(url).hostname : null });
        return false;
    }

    if (msg.action === "OPEN_VIEWER") {
        const id = crypto.randomUUID();
        chrome.storage.local.set({ [`capture_${id}`]: { html: msg.html, title: msg.title } }, () => {
            if (chrome.runtime.lastError) return sendResponse({ error: chrome.runtime.lastError.message });
            chrome.tabs.create({ url: `viewer.html?id=${id}` });
            sendResponse({ ok: true });
        });
        return true;
    }

    if (msg.action === "FETCH_RAW_PAGE") {
        fetch(msg.url)
            .then((res) => res.text())
            .then((html) => {
                const baseTag = `<base href="${msg.url}">`;
                const cleanHtml = html.includes("<head>") ? html.replace("<head>", `<head>${baseTag}`) : baseTag + html;

                sendResponse({ html: cleanHtml });
            })
            .catch((err) => sendResponse({ error: err.message }));

        return true;
    }
});
