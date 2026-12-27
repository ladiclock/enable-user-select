/**
 * @fileoverview Retrieves the captured page HTML from local storage
 * and renders it safely inside an isolated iframe.
 */

document.addEventListener("DOMContentLoaded", () => {
    const key = `capture_${new URLSearchParams(location.search).get("id")}`;
    chrome.storage.local.get(key, (stored) => {
        const data = stored[key] || {};
        const frame = document.getElementById("clean-frame");

        if (data.title) document.title = `Clean View: ${data.title}`;
        else document.title = "Clean View";

        if (data.html) {
            frame.srcdoc = data.html;
            chrome.storage.local.remove(key);
        } else {
            frame.srcdoc = `
                <div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, "Open Sans", "Helvetica Neue", sans-serif; padding: 2rem; text-align: center;">
                    <h2>No content found</h2>
                    <p>Please return to the original page and try capturing it again.</p>
                </div>
            `;
        }
    });
});
