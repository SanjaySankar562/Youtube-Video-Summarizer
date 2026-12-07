# YouTube Video Summariser

A Chrome extension that summarises the YouTube video you're watching with Google's Gemini AI, then lets you keep asking questions about it in a side panel.

- **Summarise any video.** It reads the video's transcript (captions). If a video has no captions, Gemini watches the video itself (sound and pictures) and writes notes to work from. If Gemini can't watch it either (for example, an unlisted video), you get a clearly labelled guess based on the title and description.
- **Chat about it.** Ask follow-up questions in the side panel. Answers come from the transcript or notes, and Gemini says so when something isn't in the video.
- **Your key stays with you.** You paste your own free Gemini API key. It's saved only in your browser (`chrome.storage.local`) and is never written into any file.
- **No build step.** Plain HTML, CSS and JavaScript, Manifest V3. Light and dark themes.

## Install

1. Download this repository (green **Code** button → **Download ZIP**) and extract it.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the extracted folder (the one with `manifest.json` in it).
4. Pin the extension from Chrome's puzzle-piece menu.

## Use

1. Get a free API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (**Create API key**).
2. Open a YouTube video and click the extension's button. The side panel opens on the right.
3. Paste your key and click **Save key**.
4. Click **Summarise**, then ask follow-up questions in the box at the bottom.

You can change the key or the Gemini model with the gear button (Settings).

## Good to know

- Watching videos without captions uses Gemini's YouTube video feature, which is in preview. It only works for public videos, and the free tier allows about 8 hours of YouTube video per day. Each video is watched once; follow-up questions use the saved notes.
- Videos longer than 2 hours are watched only up to the 2-hour mark.
- If a tab was open before you installed the extension, refresh it first.

## Files

| File | What it does |
|---|---|
| `manifest.json` | Tells Chrome about the extension and its permissions |
| `background.js` | Makes the toolbar button open the side panel |
| `shared.js` | Shared helpers: YouTube link checks, settings storage, logging |
| `content.js` | Runs on YouTube pages and gets the transcript (or basic facts about the video) |
| `sidepanel.html` / `.css` / `.js` | The side panel: key setup, video card and chat |
| `options.html` / `.css` / `.js` | The Settings page |
| `fonts/` | The Inter font ([SIL Open Font License](fonts/LICENSE.txt)) |
