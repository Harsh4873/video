# Video

Paste a YouTube link and its transcript to read what's in the video:

- **Summary**: the point of the video, the key points, and its chapters.
- **Chapters**: what each part says, plus any on-screen details mentioned in the transcript or your notes.
- **Idea map**: the concepts laid out left to right in the order the video builds them, with typed links between them.
- **Claims**: numbers, facts, opinions and predictions, each linked to the second it is said.

Every time stamp seeks the embedded player, and the timeline under the player follows along as it plays.

Live at [harsh.bet/video](https://harsh.bet/video/).

## How it works

The page is static. Paste the transcript from YouTube (or upload a `.txt`, `.srt`, or `.vtt` file) and the browser sends it straight to TAMU AI (`https://chat-api.tamu.ai/openai`), matching `harsh.bet/research/`. Nothing is scraped from YouTube and there is no backend.

Each visitor uses their own personal TAMU AI key ([how to get a key](https://docs.tamus.ai/docs/prod/api-tool/create-and-test-api-key/)). Signed in with Google Sync (shared Firebase `pickledgerpro` owner vault), the key syncs through `recall_credentials/{uid}` alongside `harsh.bet/research/` across devices. Signed out, the key stays in the current tab only. Requests go straight to `chat-api.tamu.ai` and prefer Opus 5.6, then Opus 5.5, then the highest available Opus model unless another model is chosen.

Use **Paste transcript**, drag and drop a `.txt`, `.srt`, or `.vtt` file, or install the built-in **Copy YouTube Transcript** bookmarklet to grab transcripts in one click without running a paid backend proxy. Without a key, **Copy prompt** copies the formatted prompt and transcript to paste into [TAMU Chat](https://tamu.ai/).

Results are cached in `localStorage` per video, so reopening a video is instant.

## Local checks

```bash
npm ci
npm test
npm run typecheck
npm run build
```

`npm run dev` starts a local server.

## Layout

| File | Purpose |
| --- | --- |
| `src/youtube.ts` | Link parsing and time formatting |
| `src/tamu.ts` | Transcript parsing, prompt, TAMU AI API calls, Opus model selection, and error messages |
| `src/model.ts` | Types and normalisation of the model output |
| `src/graph.ts` | Deterministic layout for the idea map |
| `src/render.ts` | Overview, storyboard, map, claims and timeline views |
| `src/player.ts` | YouTube IFrame player wrapper |
| `src/store.ts` | Key, model and cached results in `localStorage` |
| `src/demo.ts` | Hand-written sample for trying the layout without a key |
