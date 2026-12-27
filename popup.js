/**
 * @fileoverview Handles UI interactions within the extension popup.
 */

document.addEventListener("DOMContentLoaded", () => {
    // ==========================================
    // 1. INITIALIZATION & i18n
    // ==========================================

    document.documentElement.lang = chrome.i18n.getUILanguage();
    document.documentElement.dir = chrome.i18n.getMessage("@@bidi_dir");

    document.querySelectorAll("[data-i18n]").forEach((element) => {
        const localizedMessage = chrome.i18n.getMessage(element.getAttribute("data-i18n"));
        if (localizedMessage) element.textContent = localizedMessage;
    });

    const $ = (id) => document.getElementById(id);
    const ui = {
        checkbox: $("main-toggle"),
        hostname: $("site-host"),
        aggressiveBox: $("aggressive-toggle"),
        globalRow: $("global-aggressive-row"),
        globalBox: $("global-aggressive-toggle"),
        menu: $("menu-select"),
        captureBtn: $("capture-btn"),
    };

    // ==========================================
    // 2. SETTINGS
    // ==========================================

    let key = null; // "site:<hostname>", null on browser pages
    let own = {};
    let enabled = true;
    let globalAggressive = false;

    function render() {
        const siteOn = enabled && key !== null;
        ui.checkbox.checked = enabled;
        ui.aggressiveBox.checked = globalAggressive || own.aggressive === true;
        ui.aggressiveBox.disabled = !siteOn || globalAggressive;
        ui.globalRow.hidden = !globalAggressive;
        ui.globalBox.checked = globalAggressive;
        ui.menu.value = own.menu || "off";
        ui.menu.disabled = !siteOn;
        [ui.aggressiveBox, ui.menu].forEach((el) => el.closest(".row").classList.toggle("disabled", el.disabled));
    }

    function saveSite(changes) {
        own = { ...own, ...changes };
        delete own.disabled; // Left over from the removed "Enable on this site" switch.
        if (!own.aggressive) delete own.aggressive;
        if (own.menu === "off") delete own.menu;
        if (Object.keys(own).length) chrome.storage.sync.set({ [key]: own });
        else chrome.storage.sync.remove(key);
        render();
    }

    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        if (tab?.url?.startsWith("http")) {
            const { hostname } = new URL(tab.url);
            key = `site:${hostname}`;
            ui.hostname.textContent = hostname;
            ui.hostname.title = hostname;
            ui.hostname.hidden = false;
        }
        const keys = ["userSelectEnabled", "aggressiveMode"].concat(key || []);
        chrome.storage.sync.get(keys, (data) => {
            enabled = data.userSelectEnabled !== false;
            globalAggressive = data.aggressiveMode === true;
            own = (key && data[key]) || {};
            render();
        });
    });

    ui.checkbox.addEventListener("change", () => {
        enabled = ui.checkbox.checked;
        chrome.storage.sync.set({ userSelectEnabled: enabled });
        render();
    });
    ui.globalBox.addEventListener("change", () => {
        globalAggressive = ui.globalBox.checked;
        chrome.storage.sync.set({ aggressiveMode: globalAggressive });
        render();
    });
    ui.aggressiveBox.addEventListener("change", () => saveSite({ aggressive: ui.aggressiveBox.checked }));
    ui.menu.addEventListener("change", () => saveSite({ menu: ui.menu.value }));

    // ==========================================
    // 3. PAGE CAPTURE LOGIC
    // ==========================================

    if (ui.captureBtn) {
        ui.captureBtn.addEventListener("click", async () => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

            if (!tab?.id) return alert("No active tab found.");
            if (!tab.url || !tab.url.startsWith("http")) {
                return alert("Cannot capture internal browser pages (e.g., chrome:// or Chrome Web Store).");
            }

            chrome.tabs.sendMessage(tab.id, { action: "PING" }, { frameId: 0 }, async () => {
                if (chrome.runtime.lastError) {
                    try {
                        await chrome.scripting.executeScript({
                            target: { tabId: tab.id },
                            files: ["content.js"],
                        });
                        setTimeout(() => executeCapture(tab), 150);
                    } catch (err) {
                        console.warn("Script injection failed. Switching to raw background fetch...", err);
                        fallbackToRawFetch(tab);
                    }
                } else executeCapture(tab);
            });
        });
    }

    function executeCapture(tab) {
        chrome.tabs.sendMessage(tab.id, { action: "CAPTURE_CLEAN_PAGE" }, { frameId: 0 }, (response) => {
            if (chrome.runtime.lastError || !response?.html) return fallbackToRawFetch(tab);
            openViewer(response.html, response.title || tab.title);
        });
    }

    function fallbackToRawFetch(tab) {
        chrome.runtime.sendMessage({ action: "FETCH_RAW_PAGE", url: tab.url }, (response) => {
            if (response?.html) openViewer(response.html, tab.title || "Captured Page");
            else alert("Could not capture page content via script or background fetch.");
        });
    }

    function openViewer(html, title) {
        chrome.runtime.sendMessage({ action: "OPEN_VIEWER", html, title }, (response) => {
            if (!response?.ok) alert(`Could not open the copy. ${response?.error || ""}`);
        });
    }
});
