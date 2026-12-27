/**
 * @fileoverview Content script: unlocks text selection and, per site, the browser's context menu.
 * Injected at document_start so its event listeners are registered before the page's own.
 */
(() => {
    if (window.__enableUserSelect) return;
    window.__enableUserSelect = true;

    const STYLES = `*, *::before, *::after, html, body {
        -webkit-user-select: text !important;
        -moz-user-select: text !important;
        user-select: text !important;
    }`;

    // Keeps the selection highlight visible on pages that make it transparent.
    const HIGHLIGHT_STYLES = `*::selection {
        background-color: Highlight !important;
        color: HighlightText !important;
    }`;

    const state = { enabled: false, aggressive: false, menu: "off" };
    const style = document.createElement("style");
    style.id = "userSelectBase";

    const shadowStyles = new Map(); // ShadowRoot -> injected <style>
    let observer = null;
    let site = null;

    const isAggressive = () => state.enabled && state.aggressive;
    const blockSelectionHandlers = (e) => {
        if (isAggressive()) e.stopImmediatePropagation();
    };
    const blockMenuHandlers = (e) => {
        if (state.enabled && (state.menu === "always" || (state.menu === "shift" && e.shiftKey))) {
            e.stopImmediatePropagation();
        }
    };
    // Hide Select All / Copy / Cut / Paste shortcuts from the page, so it cannot cancel them.
    const blockShortcutHandlers = (e) => {
        if (!isAggressive() || e.altKey || !(e.ctrlKey || e.metaKey)) return;
        const isClipboardKey = ["KeyA", "KeyC", "KeyV", "KeyX"].includes(e.code) || /^[acvx]$/i.test(e.key);
        if (isClipboardKey || e.code === "Insert") e.stopImmediatePropagation();
    };
    // Some pages clear the selection as soon as the mouse is released. Other releases are left alone.
    const protectSelection = (e) => {
        const selection = window.getSelection();
        if (isAggressive() && !selection.isCollapsed && selection.containsNode(e.composedPath()[0], true)) {
            e.stopImmediatePropagation();
        }
    };
    // Only drags of selected text or images, so drag-and-drop interfaces keep working.
    const blockDragHandlers = (e) => {
        if (!isAggressive()) return;
        const target = e.composedPath()[0];
        const selection = window.getSelection();
        const draggingSelection = !selection.isCollapsed && selection.containsNode(target, true);
        if (draggingSelection || target.nodeName === "IMG") e.stopImmediatePropagation();
    };

    ["copy", "cut", "paste", "select", "selectstart"].forEach((evt) =>
        window.addEventListener(evt, blockSelectionHandlers, true),
    );
    window.addEventListener("keydown", blockShortcutHandlers, true);
    ["mouseup", "pointerup"].forEach((evt) => window.addEventListener(evt, protectSelection, true));
    window.addEventListener("dragstart", blockDragHandlers, true);
    window.addEventListener("contextmenu", blockMenuHandlers, true);

    // ==========================================
    // Invisible overlays and pointer-events: none
    // ==========================================

    const patched = new Map(); // element -> its original inline pointer-events
    let scanned = new WeakSet();

    function setPointerEvents(el, value) {
        if (!patched.has(el)) {
            patched.set(el, [
                el.style.getPropertyValue("pointer-events"),
                el.style.getPropertyPriority("pointer-events"),
            ]);
        }
        el.style.setProperty("pointer-events", value, "important");
    }

    function restorePointerEvents() {
        patched.forEach(([value, priority], el) => el.style.setProperty("pointer-events", value, priority));
        patched.clear();
        scanned = new WeakSet();
    }

    const hasOwnText = (el) =>
        Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== "");

    // An empty, see-through, positioned <div> or <span> lying on top of some text.
    function isOverlay(el, x, y) {
        if (!["DIV", "SPAN"].includes(el.nodeName) || el.children.length || el.textContent.trim()) return false;
        if (el.shadowRoot || el.isContentEditable || el.hasAttribute("role")) return false;
        const css = getComputedStyle(el);
        if (css.position !== "absolute" && css.position !== "fixed") return false;
        if (css.cursor === "pointer") return false;
        const seeThrough =
            css.opacity === "0" ||
            (css.backgroundImage === "none" && /^(transparent|rgba\(.*, 0\))$/.test(css.backgroundColor));
        return seeThrough && document.elementsFromPoint(x, y).some((other) => other !== el && hasOwnText(other));
    }

    // Text with pointer-events: none is never an event target, so look for it from its container.
    function enableTextInside(container) {
        if (scanned.has(container) || !container.querySelectorAll) return;
        scanned.add(container);
        const elements = container.querySelectorAll("*");
        for (let i = 0; i < Math.min(elements.length, 500); i++) {
            const el = elements[i];
            if (!hasOwnText(el)) continue;
            const css = getComputedStyle(el);
            // Positioned ones are usually watermarks or tooltips, which would then cover the real content.
            if (css.pointerEvents !== "none" || css.position === "absolute" || css.position === "fixed") continue;
            if (css.visibility !== "hidden" && css.opacity !== "0") setPointerEvents(el, "auto");
        }
    }

    // Runs on hover, so the page is already unlocked by the time the mouse button goes down.
    const uncover = (e) => {
        if (!isAggressive()) return;
        const target = e.composedPath()[0];
        if (target.nodeType !== Node.ELEMENT_NODE) return;
        if (isOverlay(target, e.clientX, e.clientY)) setPointerEvents(target, "none");
        else enableTextInside(target);
    };
    ["pointerover", "pointerdown", "contextmenu"].forEach((evt) => window.addEventListener(evt, uncover, true));

    function unlockShadow(node) {
        const root = node.shadowRoot;
        if (root) {
            if (!shadowStyles.has(root)) {
                const st = style.cloneNode(true);
                st.removeAttribute("id");
                shadowStyles.set(root, st);
                // "select" does not leave the shadow root, so it needs its own listener.
                root.addEventListener("select", blockSelectionHandlers, true);
            }
            const st = shadowStyles.get(root);
            st.textContent = style.textContent;
            if (!st.isConnected) root.appendChild(st);
            root.childNodes.forEach(unlockShadow);
        }
        node.childNodes.forEach(unlockShadow);
    }

    function injectStyle() {
        const parent = document.head || document.documentElement;
        if (parent && !style.isConnected) parent.appendChild(style);
    }

    function apply() {
        observer?.disconnect();
        observer = null;
        style.remove();
        shadowStyles.forEach((st) => st.remove());
        restorePointerEvents();

        if (!state.enabled) return;
        style.textContent = state.aggressive ? `${STYLES}\n${HIGHLIGHT_STYLES}` : STYLES;
        injectStyle();

        if (state.aggressive && document.documentElement) {
            unlockShadow(document.documentElement);
            observer = new MutationObserver((mutations) => {
                injectStyle();
                for (const m of mutations) {
                    m.addedNodes.forEach((n) => n.nodeType === Node.ELEMENT_NODE && unlockShadow(n));
                }
            });
            observer.observe(document.documentElement, { childList: true, subtree: true });
        }
    }

    function load() {
        const key = `site:${site}`;
        chrome.storage.sync.get(["userSelectEnabled", "aggressiveMode", key], (data) => {
            const own = data[key] || {};
            state.enabled = data.userSelectEnabled !== false;
            state.aggressive = data.aggressiveMode === true || own.aggressive === true;
            state.menu = own.menu || "off";
            apply();
        });
    }

    // Frames follow the settings of the site in the address bar, not their own.
    chrome.runtime.sendMessage({ action: "GET_SITE" }, (response) => {
        site = (!chrome.runtime.lastError && response?.site) || location.hostname;
        load();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "sync" || site === null) return;
        if (changes.userSelectEnabled || changes.aggressiveMode || changes[`site:${site}`]) load();
    });

    function generateCleanSnapshot() {
        const clone = document.documentElement.cloneNode(true);

        let base = clone.querySelector("head base");
        if (!base) {
            base = document.createElement("base");
            (clone.querySelector("head") || clone).prepend(base);
        }
        base.href = window.location.href;

        clone.querySelectorAll("script, noscript, iframe").forEach((el) => el.remove());
        clone.querySelectorAll("*").forEach((el) => {
            Array.from(el.attributes).forEach((attr) => {
                if (attr.name.startsWith("on")) el.removeAttribute(attr.name);
            });
            el.style?.setProperty("user-select", "text", "important");
            el.style?.setProperty("-webkit-user-select", "text", "important");
        });

        return "<!DOCTYPE html>" + clone.outerHTML;
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === "PING") sendResponse({ status: "PONG" });
        if (msg.action === "CAPTURE_CLEAN_PAGE") {
            try {
                sendResponse({ html: generateCleanSnapshot(), title: document.title });
            } catch (err) {
                sendResponse({ error: err.message });
            }
        }
    });
})();
