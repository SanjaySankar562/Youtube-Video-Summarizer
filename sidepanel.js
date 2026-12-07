// Side panel logic: shows the key setup or the chat, gets the transcript (or lets Gemini watch the video when there is none), asks Gemini and shows the answers.
"use strict";

// ---------- Fixed texts and limits ----------

const TRANSCRIPT_ERRORS = {
  NO_TRANSCRIPT: "This video doesn't have a transcript (no captions), so it can't be summarised.",
  TRANSCRIPT_UNREADABLE:
    "This video has captions, but I couldn't load them. Refresh the YouTube page and try again.",
  NOT_VIDEO: "Open a YouTube video first.",
};
const PAGE_UNREACHABLE = "I couldn't talk to the YouTube page. Refresh it and try again.";
const TRANSCRIPT_FAILED = "Something went wrong while reading the transcript. Refresh the YouTube page and try again.";
const GENERIC_ERROR = "Something went wrong. Please try again.";
const KEY_ERROR = "Gemini did not accept your API key. Copy it again from Google AI Studio and fix it in Settings.";
const NETWORK_ERROR = "I couldn't reach Gemini. Check your internet connection and try again.";
const EMPTY_TEXT = "Summarise a video, then ask follow-up questions about it right here.";
const LONG_VIDEO_NOTE = "This video is long, so only the first part of the transcript was used.";
const MAX_HISTORY = 24; // how many recent messages we send to Gemini
const MAX_WATCH_SECONDS = 2 * 60 * 60; // Gemini watches at most the first 2 hours of a video

// What we ask Gemini to write while it watches a video that has no captions.
const VIDEO_NOTES_PROMPT = [
  "Watch this whole video and write detailed notes about it, so that someone who has not seen it can answer questions about it later.",
  "- Start with one line saying what kind of video it is and which language is spoken.",
  "- Then go through the video in order. Start each part on a new line with its timestamp, like [12:34] (use [1:02:03] after the first hour).",
  "- For each part, write what is said (translated into English if it is in another language), who is speaking or appearing, and what happens on screen.",
  "- Include on-screen text, names, numbers, and anything funny or important.",
  "- Write plain text only, with no markdown symbols such as ** or #.",
  "- Keep it under about 3,000 words.",
].join("\n");

// How the instructions for Gemini change depending on what it has to work with.
const SOURCES = {
  transcript: {
    label: "Transcript:",
    rules: [
      "Answer using the video transcript below. If the answer is not in the transcript, say so plainly instead of guessing.",
      "Reply in the same language the user writes in. For summaries, reply in the language of the transcript.",
    ],
  },
  video: {
    label: "Video notes:",
    rules: [
      "The video has no captions, so below are detailed notes with timestamps that were written while watching it. Answer using these notes. If the answer is not in the notes, say so plainly instead of guessing.",
      "Reply in the same language the user writes in.",
    ],
  },
  description: {
    label: "What is known about the video:",
    rules: [
      "The video has no captions and could not be watched, so you only have its title, channel and description below.",
      "Make clear that your summary is only a guess based on the description, not on the video itself. If something is not in the description, say so instead of guessing.",
      "Reply in the same language the user writes in. If there is little information, keep the summary short and use fewer key points.",
    ],
  },
};

// ---------- Page elements ----------

const el = {
  setupView: document.getElementById("setupView"),
  chatView: document.getElementById("chatView"),
  clearBtn: document.getElementById("clearBtn"),
  settingsBtn: document.getElementById("settingsBtn"),
  keysLink: document.getElementById("keysLink"),
  keyInput: document.getElementById("keyInput"),
  keyError: document.getElementById("keyError"),
  saveKeyBtn: document.getElementById("saveKeyBtn"),
  videoEyebrow: document.getElementById("videoEyebrow"),
  videoTitle: document.getElementById("videoTitle"),
  summariseBtn: document.getElementById("summariseBtn"),
  messages: document.getElementById("messages"),
  composer: document.getElementById("composer"),
  questionInput: document.getElementById("questionInput"),
  sendBtn: document.getElementById("sendBtn"),
  footer: document.getElementById("footer"),
};

// ---------- State (what the panel remembers) ----------

const state = {
  videoId: null, // id of the video we are chatting about
  title: "", // its title
  source: "transcript", // what Gemini reads: "transcript", "video" (its own notes) or "description" (a guess)
  transcript: "", // the text Gemini reads (the transcript, the video notes, or the description)
  history: [], // the chat: [{ role: "user" | "assistant", content }]
  busy: false, // true while we wait for YouTube or Gemini
};

let currentTab = null; // the tab that is open in this window right now
let pendingEl = null; // the "three dots" waiting line

// ---------- Small helpers ----------

// "(3) My video - YouTube" -> "My video"
function cleanTitle(title) {
  return String(title || "")
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*-\s*YouTube\s*$/, "")
    .trim();
}

function errorText(error) {
  return (error && error.message) || GENERIC_ERROR;
}

function scrollToBottom() {
  el.messages.scrollTop = el.messages.scrollHeight;
}

// Makes the message box grow with the text, up to 140px tall.
function autoGrow() {
  const box = el.questionInput;
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight, 140) + "px";
}

// ---------- Drawing the screen ----------

// Shows the setup view (no key yet) or the chat view (key saved).
async function renderView() {
  let settings;
  try {
    settings = await YTS.getSettings();
  } catch (error) {
    YTS.log("Could not read the settings:", error);
    return;
  }
  const hasKey = Boolean(settings.apiKey);
  el.setupView.hidden = hasKey;
  el.chatView.hidden = !hasKey;
  el.clearBtn.hidden = !hasKey;
  el.footer.textContent = "Gemini · " + settings.model;
}

function renderVideoCard() {
  const tabUrl = currentTab ? currentTab.url : "";
  const tabVideoId = YTS.isYouTubeVideoUrl(tabUrl) ? YTS.getVideoId(tabUrl) : null;
  const isNewVideo = Boolean(tabVideoId) && tabVideoId !== state.videoId;

  if (isNewVideo) {
    el.videoEyebrow.textContent = "Now watching";
    el.videoTitle.textContent = cleanTitle(currentTab.title) || "YouTube video";
  } else if (state.videoId) {
    el.videoEyebrow.textContent = "Chatting about";
    el.videoTitle.textContent = state.title;
  } else {
    el.videoEyebrow.textContent = "No video";
    el.videoTitle.textContent = "Open a YouTube video to begin";
  }

  // The Summarise button only appears for a video we are not already chatting about.
  el.summariseBtn.hidden = !isNewVideo;
  el.summariseBtn.disabled = state.busy;
}

function renderComposer() {
  const canChat = Boolean(state.videoId) && !state.busy;
  el.questionInput.disabled = !canChat;
  el.questionInput.placeholder = state.videoId
    ? "Ask about the video…"
    : "Summarise a video to start chatting";
  el.sendBtn.disabled = !canChat || !el.questionInput.value.trim();
  el.clearBtn.disabled = state.busy;
}

function renderAll() {
  renderVideoCard();
  renderComposer();
}

function setBusy(isBusy) {
  state.busy = isBusy;
  renderAll();
}

// ---------- Messages ----------

function showEmptyState() {
  const empty = document.createElement("p");
  empty.className = "empty";
  empty.textContent = EMPTY_TEXT;
  el.messages.replaceChildren(empty);
}

// Adds something to the messages area (above the waiting line, if it is showing).
function addToMessages(node) {
  const empty = el.messages.querySelector(".empty");
  if (empty) empty.remove();

  if (pendingEl && pendingEl.isConnected) {
    el.messages.insertBefore(node, pendingEl);
  } else {
    el.messages.appendChild(node);
  }
  scrollToBottom();
  return node;
}

// role is "user" or "assistant". textContent keeps AI text as plain text (never as HTML).
function addMessage(role, text) {
  const message = document.createElement("div");
  message.className = role === "user" ? "msg msg-user" : "msg msg-assistant";
  message.textContent = text;
  return addToMessages(message);
}

function addNote(text, isError) {
  const note = document.createElement("p");
  note.className = isError ? "note note-error" : "note";
  note.textContent = text;
  return addToMessages(note);
}

function showPending(label) {
  if (!pendingEl) {
    pendingEl = document.createElement("div");
    pendingEl.className = "pending";

    const dots = document.createElement("span");
    dots.className = "dots";
    for (let i = 0; i < 3; i++) dots.appendChild(document.createElement("span"));

    const text = document.createElement("span");
    text.className = "pending-label";

    pendingEl.append(dots, text);
  }
  pendingEl.querySelector(".pending-label").textContent = label;

  if (!pendingEl.isConnected) {
    const empty = el.messages.querySelector(".empty");
    if (empty) empty.remove();
    el.messages.appendChild(pendingEl);
  }
  scrollToBottom();
}

function hidePending() {
  if (pendingEl) pendingEl.remove();
}

// Forgets the current video and chat.
function resetChat() {
  state.videoId = null;
  state.title = "";
  state.source = "transcript";
  state.transcript = "";
  state.history = [];
  hidePending();
  showEmptyState();
  renderAll();
}

// ---------- The current tab ----------

async function refreshCurrentTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;
  } catch (error) {
    YTS.log("Could not read the current tab:", error);
    currentTab = null;
  }
  renderVideoCard();
}

// ---------- Talking to the YouTube page ----------

async function requestTranscript(tabId) {
  const message = { type: "GET_TRANSCRIPT" };
  let reply;

  try {
    reply = await chrome.tabs.sendMessage(tabId, message);
  } catch (firstError) {
    // Usually this means the tab was open before the extension was installed,
    // so our page script is not there yet. Add it and try once more.
    YTS.log("The page did not answer, adding the page script and trying again:", firstError);
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["shared.js", "content.js"] });
      reply = await chrome.tabs.sendMessage(tabId, message);
    } catch (secondError) {
      YTS.log("Still could not talk to the page:", secondError);
      throw new Error(PAGE_UNREACHABLE);
    }
  }

  if (!reply) throw new Error(PAGE_UNREACHABLE);
  return reply;
}

// ---------- Talking to Gemini ----------

// An error answer from Gemini, keeping its status code and message so we can explain it.
class GeminiError extends Error {
  constructor(status, detail) {
    super("Gemini error " + status);
    this.status = status;
    this.detail = String(detail || "");
  }
}

function isKeyProblem(error) {
  return error instanceof GeminiError && (error.status === 401 || /api[\s_-]?key/i.test(error.detail));
}

async function getKeyAndModel() {
  const settings = await YTS.getSettings();
  if (!settings.apiKey) throw new Error("Add your Gemini API key first (gear button, then Settings).");
  return settings;
}

// Sends one request to Gemini and returns its reply as text.
async function postToGemini(model, apiKey, body) {
  let response;
  let raw;
  try {
    response = await fetch(YTS.GEMINI_BASE + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey, // works for both new "AQ." keys and older "AIza" keys
      },
      body: JSON.stringify(body),
    });
    raw = await response.text();
  } catch (error) {
    YTS.log("Could not reach Gemini:", error);
    throw new Error(NETWORK_ERROR);
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    // Not JSON. We still have the raw text for the error message.
  }

  if (!response.ok) {
    const detail = (data && data.error && data.error.message) || raw || "";
    YTS.log("Gemini error", response.status, detail);
    throw new GeminiError(response.status, detail);
  }

  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .filter((part) => !part.thought)
        .map((part) => part.text || "")
        .join("")
    : "";
  const reply = tidyReply(text);
  if (!reply) throw new Error("Gemini sent an empty answer. Please try again.");
  return reply;
}

// Removes stray markdown symbols in case the model uses them anyway.
function tidyReply(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[*•]\s+/gm, "- ")
    .trim();
}

function geminiErrorText(status, detail, model) {
  if (status === 401 || status === 403 || (status === 400 && /api[\s_-]?key/i.test(detail))) {
    return KEY_ERROR;
  }
  if (status === 404) {
    return `Gemini couldn't find the model "${model}". Change it in Settings.`;
  }
  if (status === 429) {
    return "Gemini says you reached its free limit or sent too many requests. Wait a minute and try again.";
  }
  return `Gemini error (${status}). ${String(detail).slice(0, 200)}`.trim();
}

// Explains why Gemini could not watch a video, in one or two sentences.
function watchErrorText(error) {
  if (!(error instanceof GeminiError)) return errorText(error);
  if (error.status === 429) {
    return "Gemini says you reached its free limit (about 8 hours of YouTube video a day) or sent too many requests. Wait a while and try again.";
  }
  const detail = error.detail ? `Gemini said: "${error.detail.slice(0, 160)}" ` : "";
  return `${detail}(error ${error.status}).`;
}

function buildSystemPrompt() {
  const source = SOURCES[state.source] || SOURCES.transcript;
  return [
    "You are the assistant inside a Chrome extension that summarises YouTube videos and answers questions about them.",
    ...source.rules,
    "Write plain text only. Do not use markdown symbols such as ** or #.",
    'Be concise. For lists, put each item on its own line starting with "- ".',
    'When asked to summarise, give a one-sentence overview, then 4 to 8 key points as "- " lines, then one short takeaway line.',
    "",
    "Video title: " + state.title,
    "",
    source.label,
    state.transcript,
  ].join("\n");
}

// The latest messages only, always starting with a user message.
function recentHistory() {
  const recent = state.history.slice(-MAX_HISTORY);
  while (recent.length && recent[0].role !== "user") recent.shift();
  return recent;
}

// Sends the chat to Gemini and returns its reply as text.
async function askGemini() {
  const { apiKey, model } = await getKeyAndModel();

  const body = {
    systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
    contents: recentHistory().map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    })),
  };

  try {
    return await postToGemini(model, apiKey, body);
  } catch (error) {
    if (error instanceof GeminiError) throw new Error(geminiErrorText(error.status, error.detail, model));
    throw error;
  }
}

// Gives Gemini the YouTube link so it can watch the video (sound and pictures) and write notes about it.
async function watchVideoWithGemini(videoId, lengthSeconds) {
  const { apiKey, model } = await getKeyAndModel();

  const videoPart = { fileData: { fileUri: "https://www.youtube.com/watch?v=" + videoId } };
  let note = "This video has no captions, so Gemini watched it instead.";
  if (lengthSeconds > MAX_WATCH_SECONDS) {
    videoPart.videoMetadata = { startOffset: "0s", endOffset: MAX_WATCH_SECONDS + "s" };
    note = "This video has no captions, so Gemini watched it instead. It is very long, so Gemini only watched the first 2 hours.";
  }

  const body = {
    contents: [{ role: "user", parts: [videoPart, { text: VIDEO_NOTES_PROMPT }] }],
    // Low picture quality uses about a third of the tokens, so long videos still fit.
    generationConfig: { mediaResolution: "MEDIA_RESOLUTION_LOW" },
  };

  let notes;
  try {
    notes = await postToGemini(model, apiKey, body);
  } catch (error) {
    // If this model doesn't accept the low-quality setting, try once more without it.
    if (!(error instanceof GeminiError) || error.status !== 400 || isKeyProblem(error)) throw error;
    YTS.log("Gemini refused the request, trying again without the low-quality setting");
    delete body.generationConfig;
    notes = await postToGemini(model, apiKey, body);
  }
  return { source: "video", text: notes, note };
}

// There is no transcript: let Gemini watch the video, or as a last resort guess from the title and description.
async function materialWithoutTranscript(result) {
  const info = result.info || {};
  let whyNotWatched;

  if (info.isPrivate || info.isUnlisted) {
    whyNotWatched = "This video has no captions and isn't public, and Gemini can only watch public videos.";
  } else {
    showPending("No captions, so Gemini is watching the video… this can take a minute");
    try {
      return await watchVideoWithGemini(result.videoId, info.lengthSeconds || 0);
    } catch (error) {
      YTS.log("Gemini could not watch the video:", error);
      if (isKeyProblem(error)) throw new Error(KEY_ERROR); // a guess would fail the same way
      whyNotWatched = "This video has no captions, and Gemini couldn't watch it. " + watchErrorText(error);
    }
  }

  // Last resort: a guess from the title and description.
  if (!info.description) throw new Error(whyNotWatched + " So it can't be summarised.");
  return {
    source: "description",
    text: [
      "Title: " + cleanTitle(result.title),
      "Channel: " + (info.channel || "unknown"),
      "",
      "Description:",
      info.description,
    ].join("\n"),
    note: whyNotWatched + " This summary is only a guess based on the title and description.",
  };
}

// ---------- Actions ----------

async function saveKeyFromSetup() {
  const key = el.keyInput.value.trim();
  if (!key) {
    el.keyError.textContent = "Please paste your API key first.";
    el.keyError.hidden = false;
    el.keyInput.focus();
    return;
  }
  el.keyError.hidden = true;

  try {
    await YTS.saveApiKey(key);
  } catch (error) {
    YTS.log("Could not save the key:", error);
    el.keyError.textContent = "Couldn't save the key. Please try again.";
    el.keyError.hidden = false;
    return;
  }
  el.keyInput.value = "";
  await renderView();
}

async function summarise() {
  if (state.busy) return;

  await refreshCurrentTab();
  const tab = currentTab;
  resetChat();

  if (!tab || !YTS.isYouTubeVideoUrl(tab.url)) {
    addNote(TRANSCRIPT_ERRORS.NOT_VIDEO, true);
    return;
  }

  setBusy(true);
  showPending("Reading the transcript…");

  try {
    const result = await requestTranscript(tab.id);

    // What Gemini will read: the transcript; if there is none, its own notes from watching
    // the video; and as a last resort, the title and description.
    let material;
    if (result.ok) {
      material = { source: "transcript", text: result.transcript, note: "" };
    } else if (result.error === "NO_TRANSCRIPT" || result.error === "TRANSCRIPT_UNREADABLE") {
      material = await materialWithoutTranscript(result);
    } else {
      throw new Error(TRANSCRIPT_ERRORS[result.error] || TRANSCRIPT_FAILED);
    }

    if (material.note) addNote(material.note);
    let text = material.text;
    if (text.length > YTS.MAX_CHARS) {
      text = text.slice(0, YTS.MAX_CHARS);
      addNote(LONG_VIDEO_NOTE);
    }

    state.videoId = result.videoId || YTS.getVideoId(tab.url);
    state.title = cleanTitle(result.title) || cleanTitle(tab.title) || "YouTube video";
    state.source = material.source;
    state.transcript = text;
    state.history = [{ role: "user", content: "Summarise this video." }];

    showPending("Summarising with Gemini…");
    const reply = await askGemini();

    state.history.push({ role: "assistant", content: reply });
    hidePending();
    addMessage("assistant", reply);
  } catch (error) {
    resetChat();
    addNote(errorText(error), true);
  } finally {
    setBusy(false);
  }

  if (state.videoId) el.questionInput.focus();
}

async function sendQuestion() {
  const question = el.questionInput.value.trim();
  if (!question || state.busy || !state.videoId) return;

  const entry = { role: "user", content: question };
  state.history.push(entry);
  const bubble = addMessage("user", question);

  el.questionInput.value = "";
  autoGrow();
  setBusy(true);
  showPending("Thinking…");

  try {
    const reply = await askGemini();
    state.history.push({ role: "assistant", content: reply });
    hidePending();
    addMessage("assistant", reply);
  } catch (error) {
    // Take the question back out, so it can be sent again.
    hidePending();
    const index = state.history.indexOf(entry);
    if (index !== -1) state.history.splice(index, 1);
    bubble.remove();
    el.questionInput.value = question;
    autoGrow();
    addNote(errorText(error), true);
  } finally {
    setBusy(false);
    el.questionInput.focus();
  }
}

// ---------- Buttons, keys and events ----------

el.keysLink.href = YTS.KEYS_URL;
el.keysLink.addEventListener("click", (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: YTS.KEYS_URL });
});

el.saveKeyBtn.addEventListener("click", saveKeyFromSetup);
el.keyInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    saveKeyFromSetup();
  }
});
el.keyInput.addEventListener("input", () => {
  el.keyError.hidden = true;
});

el.settingsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

el.clearBtn.addEventListener("click", () => {
  if (!state.busy) resetChat();
});

el.summariseBtn.addEventListener("click", summarise);

el.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  sendQuestion();
});

// Enter sends, Shift+Enter makes a new line.
el.questionInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    sendQuestion();
  }
});
el.questionInput.addEventListener("input", () => {
  autoGrow();
  renderComposer();
});

// Keep the video card up to date when you switch tabs or a page changes.
chrome.tabs.onActivated.addListener(() => refreshCurrentTab());
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (currentTab && tab.windowId !== currentTab.windowId) return;
  if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") refreshCurrentTab();
});

// If the key or model changes (for example on the Settings page), update the panel.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.apiKey || changes.model)) renderView();
});

// ---------- Start ----------

showEmptyState();
renderAll();
renderView();
refreshCurrentTab();
