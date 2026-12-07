// Settings page logic: shows whether a key is saved, saves a new key and the model name, and can remove the key.
"use strict";

const form = document.getElementById("settingsForm");
const apiKeyInput = document.getElementById("apiKey");
const keyStatus = document.getElementById("keyStatus");
const removeKeyBtn = document.getElementById("removeKey");
const keysLink = document.getElementById("keysLink");
const modelInput = document.getElementById("model");
const saveStatus = document.getElementById("saveStatus");

keysLink.href = YTS.KEYS_URL;
modelInput.placeholder = YTS.DEFAULT_MODEL;

// Shows whether a key is saved. The key itself is never shown.
async function showKeyStatus() {
  const settings = await YTS.getSettings();
  keyStatus.textContent = settings.apiKey
    ? "A key is saved. Type a new one only if you want to replace it."
    : "No key saved yet.";
  removeKeyBtn.disabled = !settings.apiKey;
  return settings;
}

function setStatus(text, isError) {
  saveStatus.textContent = text;
  saveStatus.classList.toggle("error", Boolean(isError));
}

// "Save settings": save a newly typed key (if any) and the model name.
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const newKey = apiKeyInput.value.trim();
    if (newKey) await YTS.saveApiKey(newKey);
    await YTS.saveModel(modelInput.value);
    apiKeyInput.value = "";

    const settings = await showKeyStatus();
    modelInput.value = settings.model;

    if (settings.apiKey) setStatus("Saved.", false);
    else setStatus("Saved, but there is no API key yet. Add one above.", true);
  } catch (error) {
    YTS.log("Could not save the settings:", error);
    setStatus("Couldn't save. Please try again.", true);
  }
});

// "Remove key": delete the saved key from this browser.
removeKeyBtn.addEventListener("click", async () => {
  try {
    await YTS.clearApiKey();
    await showKeyStatus();
    setStatus("Key removed.", false);
  } catch (error) {
    YTS.log("Could not remove the key:", error);
    setStatus("Couldn't remove the key. Please try again.", true);
  }
});

// If the key is changed somewhere else (for example in the side panel), update the status line.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.apiKey) showKeyStatus();
});

// Fill in the form when the page opens.
showKeyStatus()
  .then((settings) => {
    modelInput.value = settings.model;
  })
  .catch((error) => YTS.log("Could not load the settings:", error));
