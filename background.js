// Background worker: tells Chrome to open the side panel when you click the extension's toolbar button.
"use strict";

function openPanelOnButtonClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.log("[YT Summariser] Could not set the side panel behaviour:", error));
}

// Run it when the extension is installed or updated...
chrome.runtime.onInstalled.addListener(openPanelOnButtonClick);

// ...and also every time Chrome starts this background worker.
openPanelOnButtonClick();
