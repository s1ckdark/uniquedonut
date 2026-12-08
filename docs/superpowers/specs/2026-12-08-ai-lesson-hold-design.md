# AI Lesson hold (`/ai-lesson` hidden behind a switch) — Design

**Date:** 2026-12-08
**Status:** Approved (Dave: "학습자료를 생성하는 부분을 보류하자" — hide
everything, keep the code)
**Route:** `/ai-lesson` + `POST /api/ai-lesson` + the `/gino` hub card

## Goal

Put the AI lesson generator on hold. Gino must neither see nor reach it,
and no request may spend Workers AI neurons or write to D1. The code stays
in the repo so the feature comes back by flipping one switch — nothing is
deleted.

## Non-goals

- Removing `src/lib/lesson.ts`, its tests, the `ContentQuiz` `injected`
  prop, or the `ai-lesson` leaderboard emoji. Scores earned under that
  topic still exist in D1 and show on `/gugudan`.
- Dropping D1 table `ai_lesson_days` (production data, harmless).
- Touching the Workers AI binding — `/ai-lab` shares it.
- Clearing the per-device history (`localStorage` key `gino-lessons`).
  It stays, so saved lessons are still there when the feature returns.

## The switch

`src/lib/feature-flags.ts`:

```ts
export const AI_LESSON_ENABLED: boolean = false;
```

One constant, read by all three gates. It is typed `boolean` rather than
left as the literal `false`, so the code behind the gates stays reachable
to TypeScript.

Re-enable = set it to `true` and deploy. No other change.

## Gates

| Surface               | Switch off                      | Switch on          |
| --------------------- | ------------------------------- | ------------------ |
| `/gino` hub           | `ai-lesson` card filtered out   | card listed again  |
| `/ai-lesson`          | 404 via `notFound()`            | lesson screen      |
| `POST /api/ai-lesson` | 404 JSON, request body unread   | generates as before|

### Hub

`visibleGinoContents(contents, aiLessonEnabled = AI_LESSON_ENABLED)` in
`src/lib/feature-flags.ts` returns the list without the `ai-lesson` entry
when the feature is off (15 registry entries → 14 cards).
`src/app/gino/page.tsx` maps over it.

The `ginoContents` registry entry in `src/data/gino.ts` is kept (with a
comment pointing at the switch), so the registry still describes the
feature and the re-enable is a one-line flip.

### Page

`src/app/ai-lesson/page.tsx` is a client component today. It moves to
`src/app/ai-lesson/AiLessonClient.tsx` (unchanged apart from the
component name), and a new server `page.tsx` wraps it:

```tsx
export default function AiLessonPage() {
  if (!AI_LESSON_ENABLED) notFound();
  return <AiLessonClient />;
}
```

This is the pattern the bundled Next 16 docs show for `notFound()` and the
one `src/app/demo/[slug]/page.tsx` already uses. With the switch off the
route is expected to prerender as a 404, so the lesson screen's client
bundle is never downloaded — verified below.

### API

`POST` returns `Response.json({ error: "Not Found" }, { status: 404 })` as
its first statement — before `request.json()` and before the Cloudflare
context is touched, so no AI call and no D1 counter write can happen. The
body is plain English like the handler's other developer-facing errors;
no screen shows it, because the page that would call this API is itself a
404 while the switch is off.

## Testing

- `src/lib/feature-flags.test.ts` (`node:test`, TDD): switch off removes
  only the `ai-lesson` entry and keeps the order; switch on returns every
  entry; the default argument follows `AI_LESSON_ENABLED`; the input list
  is never mutated.
- Dev server (curl): `/ai-lesson` → 404, `POST /api/ai-lesson` → 404, and
  `/gino` no longer contains "AI 학습지".
- `npm run build`: the production build succeeds, and `next start` still
  answers 404 for both routes.
