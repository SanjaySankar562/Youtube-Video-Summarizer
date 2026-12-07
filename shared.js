// Shared helpers for the side panel, the settings page and the YouTube page script: settings storage, YouTube link checks and logging.
(function () {
  "use strict";

  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const MAX_CHARS = 400000; // the most transcript text we send to Gemini
  const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
  const KEYS_URL = "https://aistudio.google.com/apikey";

  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com"];

  // Turns text into a URL object, or null if it is not a valid link.
  function toUrl(url) {
    try {
      return new URL(url);
    } catch (error) {
      return null;
    }
  }

  // Returns the 11-character video id from a YouTube link, or null.
  // Works for youtube.com/watch?v=..., youtu.be/..., /shorts/..., /live/... and /embed/... (also m.youtube.com).
  function getVideoId(url) {
    const link = toUrl(url);
    if (!link) return null;

    const host = link.hostname.toLowerCase();
    const parts = link.pathname.split("/").filter(Boolean);
    let id = null;

    if (host === "youtu.be") {
      id = parts[0];
    } else if (YOUTUBE_HOSTS.includes(host)) {
      if (parts[0] === "watch" && parts.length === 1) {
        id = link.searchParams.get("v");
      } else if (["shorts", "live", "embed"].includes(parts[0])) {
        id = parts[1];
      }
    }

    return id && VIDEO_ID_PATTERN.test(id) ? id : null;
  }

  // True only for normal watch pages (with a valid ?v= id) and Shorts pages.
  function isYouTubeVideoUrl(url) {
    const link = toUrl(url);
    if (!link || !YOUTUBE_HOSTS.includes(link.hostname.toLowerCase())) return false;

    const page = link.pathname.split("/").filter(Boolean)[0];
    if (page !== "watch" && page !== "shorts") return false;

    return getVideoId(url) !== null;
  }

  // console.log with a prefix, so our messages are easy to spot.
  function log(...args) {
    console.log("[YT Summariser]", ...args);
  }

  // Reads the saved settings. The key is stored only in this browser (chrome.storage.local).
  async function getSettings() {
    const stored = await chrome.storage.local.get(["apiKey", "model"]);
    const apiKey = typeof stored.apiKey === "string" ? stored.apiKey : "";
    const model =
      typeof stored.model === "string" && stored.model.trim() ? stored.model.trim() : DEFAULT_MODEL;
    return { apiKey, model };
  }

  async function saveApiKey(key) {
    const cleanKey = String(key || "").trim();
    if (cleanKey) {
      await chrome.storage.local.set({ apiKey: cleanKey });
    } else {
      await chrome.storage.local.remove("apiKey");
    }
  }

  // An empty model name, or the default one, removes the saved value so the default is used.
  async function saveModel(model) {
    const cleanModel = String(model || "").trim().replace(/^models\//, "");
    if (!cleanModel || cleanModel === DEFAULT_MODEL) {
      await chrome.storage.local.remove("model");
    } else {
      await chrome.storage.local.set({ model: cleanModel });
    }
  }

  async function clearApiKey() {
    await chrome.storage.local.remove("apiKey");
  }

  // Everything is shared through one global object. Because the code above sits inside a function,
  // loading this file twice causes no errors.
  globalThis.YTS = {
    DEFAULT_MODEL,
    MAX_CHARS,
    GEMINI_BASE,
    KEYS_URL,
    getVideoId,
    isYouTubeVideoUrl,
    log,
    getSettings,
    saveApiKey,
    saveModel,
    clearApiKey,
  };
})();
