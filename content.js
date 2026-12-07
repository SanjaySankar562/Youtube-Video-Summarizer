// YouTube page script: runs inside YouTube pages and reads the open video's transcript (captions), or basic facts about the video if there is none, when the side panel asks.
(function () {
  "use strict";

  // The side panel may add this file to the page a second time. If it is already running, stop here.
  if (globalThis.__ytsContentLoaded) return;
  globalThis.__ytsContentLoaded = true;

  YTS.log("content script ready");

  // The side panel sends { type: "GET_TRANSCRIPT" } and waits for our answer.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "GET_TRANSCRIPT") return false;
    getTranscript().then(sendResponse);
    return true; // tells Chrome we will answer later (asynchronously)
  });

  // ---------- Main job ----------

  async function getTranscript() {
    try {
      const url = location.href;
      const videoId = YTS.getVideoId(url);
      if (!videoId || !YTS.isYouTubeVideoUrl(url)) return { ok: false, error: "NOT_VIDEO" };

      const title = document.title.replace(/\s*-\s*YouTube\s*$/, "").trim();
      let sawCaptions = false; // did we ever see that the video has captions?
      let info = null; // facts about the video (length, description...) the side panel uses when there is no transcript

      // Ways 1 and 2: get YouTube's player data, read the list of caption tracks, then download the best one.
      const playerSources = [
        { name: "watch page", getPlayer: () => playerFromWatchPage(videoId) },
        { name: "player API", getPlayer: () => playerFromPlayerApi(videoId) },
      ];

      for (const source of playerSources) {
        try {
          const player = await source.getPlayer();
          if (!info) info = videoInfoFrom(player);
          const tracks = captionTracksFrom(player);
          if (!tracks.length) {
            YTS.log(source.name + ": no caption tracks found");
            continue;
          }
          sawCaptions = true;
          const transcript = await downloadTrack(pickBestTrack(tracks));
          if (transcript) {
            YTS.log("Transcript loaded using the " + source.name);
            return { ok: true, title, videoId, transcript };
          }
          YTS.log(source.name + ": the caption file had no text");
        } catch (error) {
          YTS.log(source.name + " failed:", error);
        }
      }

      // Way 3: read YouTube's own transcript panel on the page.
      try {
        const panel = await readTranscriptPanel();
        if (panel.found) sawCaptions = true;
        if (panel.text) {
          YTS.log("Transcript loaded from the on-page transcript panel");
          return { ok: true, title, videoId, transcript: panel.text };
        }
        YTS.log("transcript panel: no text found");
      } catch (error) {
        YTS.log("transcript panel failed:", error);
      }

      // No transcript. Also send what we know about the video, so the side panel can
      // let Gemini watch it instead, or at least make a guess from the description.
      return {
        ok: false,
        error: sawCaptions ? "TRANSCRIPT_UNREADABLE" : "NO_TRANSCRIPT",
        title,
        videoId,
        info,
      };
    } catch (error) {
      YTS.log("Unexpected error while getting the transcript:", error);
      return { ok: false, error: "ERROR" };
    }
  }

  // ---------- Way 1: the watch page ----------

  async function playerFromWatchPage(videoId) {
    const response = await fetch("https://www.youtube.com/watch?v=" + encodeURIComponent(videoId), {
      credentials: "include",
    });
    if (!response.ok) throw new Error("HTTP " + response.status);

    const html = await response.text();
    const marker = "ytInitialPlayerResponse = {";
    const start = html.indexOf(marker);
    if (start === -1) throw new Error("player data not found in the page");

    const openBrace = start + marker.length - 1;
    return JSON.parse(cutOutJsonObject(html, openBrace));
  }

  // Starting at an opening "{", finds the matching "}" and returns the text in between (inclusive).
  // Braces inside "strings" are ignored, and so are escaped quotes like \".
  function cutOutJsonObject(text, openIndex) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = openIndex; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return text.slice(openIndex, i + 1);
      }
    }
    throw new Error("player data was cut off");
  }

  // ---------- Way 2: YouTube's player service (as the Android app) ----------

  async function playerFromPlayerApi(videoId) {
    const response = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: { clientName: "ANDROID", clientVersion: "20.10.38" } },
        videoId,
      }),
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }

  // ---------- Shared by ways 1 and 2 ----------

  // Basic facts about the video, or null if the player data doesn't have them.
  function videoInfoFrom(player) {
    const details = player?.videoDetails;
    if (!details) return null;
    const microformat = player?.microformat?.playerMicroformatRenderer || {};
    return {
      lengthSeconds: Number(details.lengthSeconds) || 0,
      channel: String(details.author || ""),
      description: String(details.shortDescription || "").trim().slice(0, 5000),
      isPrivate: Boolean(details.isPrivate),
      isUnlisted: Boolean(microformat.isUnlisted),
    };
  }

  function captionTracksFrom(player) {
    const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    return Array.isArray(tracks) ? tracks.filter((track) => track && track.baseUrl) : [];
  }

  // Best track: hand-made English, then auto-generated English, then any hand-made, then the first one.
  function pickBestTrack(tracks) {
    const isEnglish = (track) => /^en/i.test(track.languageCode || "");
    const isAuto = (track) => track.kind === "asr"; // "asr" = automatic speech recognition

    return (
      tracks.find((track) => isEnglish(track) && !isAuto(track)) ||
      tracks.find((track) => isEnglish(track) && isAuto(track)) ||
      tracks.find((track) => !isAuto(track)) ||
      tracks[0]
    );
  }

  // Downloads a caption track as JSON and turns it into one block of text ("" if there is none).
  async function downloadTrack(track) {
    const url = new URL(track.baseUrl, "https://www.youtube.com");
    url.searchParams.set("fmt", "json3");

    const response = await fetch(url.toString(), { credentials: "include" });
    if (!response.ok) throw new Error("HTTP " + response.status);

    const body = await response.text();
    if (!body.trim()) return "";

    const data = JSON.parse(body);
    const lines = [];
    for (const event of data.events || []) {
      const line = (event.segs || []).map((seg) => seg.utf8 || "").join("");
      if (line.trim()) lines.push(line);
    }
    return collapseSpaces(lines.join(" "));
  }

  // ---------- Way 3: YouTube's on-page transcript panel ----------

  async function readTranscriptPanel() {
    const SEGMENTS = "ytd-transcript-segment-renderer .segment-text";
    let segments = document.querySelectorAll(SEGMENTS);
    let found = segments.length > 0;

    if (!segments.length) {
      // Open the video description first ("...more"), where the "Show transcript" button lives.
      const expandButton = document.querySelector("#description-inline-expander #expand");
      if (expandButton) {
        expandButton.click();
        await sleep(400);
      }

      const transcriptButton = document.querySelector(
        "ytd-video-description-transcript-section-renderer button"
      );
      if (!transcriptButton) return { found: false, text: "" };

      found = true;
      transcriptButton.click();

      // Wait for the panel to fill in: check up to 20 times, every 300 ms.
      for (let i = 0; i < 20 && !segments.length; i++) {
        await sleep(300);
        segments = document.querySelectorAll(SEGMENTS);
      }
    }

    const text = collapseSpaces(Array.from(segments, (segment) => segment.textContent).join(" "));
    return { found, text };
  }

  // ---------- Small helpers ----------

  function collapseSpaces(text) {
    return text.replace(/\s+/g, " ").trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
})();
