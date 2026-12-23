# Video

Paste a YouTube link and read what's in the video:

- **Summary**: the point of the video, the key points, and its chapters.
- **Chapters**: what each part says and what was on screen (slides, code, diagrams).
- **Idea map**: the concepts laid out left to right in the order the video builds them, with typed links between them.
- **Claims**: numbers, facts, opinions and predictions, each linked to the second it is said.

Every time stamp seeks the embedded player, and the timeline under the player follows along as it plays.

Live at [harsh.bet/video](https://harsh.bet/video/).

## How it works

The page is static. The browser sends the public YouTube URL straight to the Gemini API, which watches the video (frames and audio) and returns structured JSON. Nothing is scraped from YouTube and there is no backend.

Each visitor uses their own free Gemini API key from Google AI Studio. The key is stored only in that browser's `localStorage` and is sent only to `generativelanguage.googleapis.com`. No key lives in this repository. The app asks Google which models the key can use and picks the newest Flash model unless the visitor chose another.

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
| `src/gemini.ts` | Prompt, response schema, API calls and error messages |
| `src/model.ts` | Types and normalisation of the model output |
| `src/graph.ts` | Deterministic layout for the idea map |
| `src/render.ts` | Overview, storyboard, map, claims and timeline views |
| `src/player.ts` | YouTube IFrame player wrapper |
| `src/store.ts` | Key, model and cached results in `localStorage` |
| `src/demo.ts` | Hand-written sample for trying the layout without a key |
