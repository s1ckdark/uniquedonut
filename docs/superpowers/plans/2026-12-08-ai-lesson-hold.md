# AI Lesson Hold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put `/ai-lesson` on hold — hub card hidden, page and API answer 404 — behind one switch (`AI_LESSON_ENABLED = false`), keeping all code so a flip + deploy brings it back.

**Architecture:** One new pure lib (`src/lib/feature-flags.ts`) owns the switch and a `visibleGinoContents` filter; the `/gino` hub maps over that filter. The client lesson page moves to a colocated `AiLessonClient.tsx` and a new server `page.tsx` calls `notFound()` while the switch is off. The route handler returns 404 as its first statement, before reading the body or touching Cloudflare.

**Tech Stack:** Next.js 16.2.2 App Router (`notFound()` from `next/navigation`), node:test + tsx, Cloudflare D1 / Workers AI (untouched).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-08-ai-lesson-hold-design.md`
- Files under `src/` are changed only with the Write/Edit tools — the Mimosa hook blocks Bash commands that write into `src/`.
- `npm test` = `node --test --import tsx 'src/lib/**/*.test.ts'` — tests only run from `src/lib/`.
- `package.json` `build` stays `next build` (never point it at opennextjs).
- Next.js is 16.2.2; the bundled docs in `node_modules/next/dist/docs/` are the source of truth, not memory.
- The switch is typed `boolean` (not the literal `false`) so the code behind the gates stays reachable to TypeScript.
- Nothing is deleted: `src/lib/lesson.ts` + tests, `ContentQuiz`'s `injected` prop, the `ai-lesson` emoji in `topicEmoji`, D1 table `ai_lesson_days`, and the `ginoContents` registry entry all stay.
- Do not push — Dave says push explicitly.

---

### Task 1: Switch + hub card (TDD)

**Files:**
- Create: `src/lib/feature-flags.ts`
- Create: `src/lib/feature-flags.test.ts`
- Modify: `src/app/gino/page.tsx:2,44`
- Modify: `src/data/gino.ts:125-132` (comment only)

**Interfaces:**
- Produces: `AI_LESSON_ENABLED: boolean`; `visibleGinoContents<T extends { slug: string }>(contents: readonly T[], aiLessonEnabled?: boolean): T[]`

- [ ] **Step 1: Write the failing test** — `src/lib/feature-flags.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_LESSON_ENABLED, visibleGinoContents } from "./feature-flags";

const CARDS = [
  { slug: "camping", name: "종합 챌린지" },
  { slug: "ai-lesson", name: "AI 학습지" },
  { slug: "memory", name: "기억력 챌린지" },
];

test("visibleGinoContents: switch off drops only the AI lesson card and keeps the order", () => {
  const visible = visibleGinoContents(CARDS, false);
  assert.deepEqual(
    visible.map((c) => c.slug),
    ["camping", "memory"],
  );
});

test("visibleGinoContents: switch on keeps every card", () => {
  assert.deepEqual(visibleGinoContents(CARDS, true), CARDS);
});

test("visibleGinoContents: defaults to AI_LESSON_ENABLED and never mutates the input", () => {
  assert.deepEqual(visibleGinoContents(CARDS), visibleGinoContents(CARDS, AI_LESSON_ENABLED));
  assert.deepEqual(
    CARDS.map((c) => c.slug),
    ["camping", "ai-lesson", "memory"],
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test 2>&1 | grep -v "^ok" | tail -40`
Expected: exit code 1 — `src/lib/feature-flags.test.ts` fails with `Cannot find module './feature-flags'`; every other file passes.

- [ ] **Step 3: Write minimal implementation** — `src/lib/feature-flags.ts`

```ts
// 기능 보류 스위치. 꺼져 있으면 허브 카드가 빠지고 페이지·API는 404를 돌려준다.
// 다시 켜려면 true로 바꾼 뒤 배포한다.
export const AI_LESSON_ENABLED: boolean = false; // AI 학습지(/ai-lesson) — 2026-12-08 보류

/** 허브에 보여 줄 콘텐츠. AI 학습지가 보류 중이면 목록에서 뺀다. */
export function visibleGinoContents<T extends { slug: string }>(
  contents: readonly T[],
  aiLessonEnabled: boolean = AI_LESSON_ENABLED,
): T[] {
  return aiLessonEnabled
    ? [...contents]
    : contents.filter((content) => content.slug !== "ai-lesson");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test 2>&1 | tail -12`
Expected: `# fail 0`, and the three `visibleGinoContents` tests listed as `ok`.

- [ ] **Step 5: Start the dev server and see the hub still shows the card (RED)**

Run (background, from the project dir): `npm run dev`
Then wait for readiness and check:

```bash
for i in $(seq 1 20); do curl -s -o /dev/null -m 10 http://localhost:3000/gino && break; sleep 1; done
curl -s -m 60 http://localhost:3000/gino | grep -c "AI 학습지"
```

Expected: a number ≥ 1 (the card is still listed).

- [ ] **Step 6: Wire the hub to the filter**

`src/app/gino/page.tsx` — add the import and map over the filtered list:

```tsx
import Link from "next/link";
import { ginoContents } from "@/data/gino";
import { visibleGinoContents } from "@/lib/feature-flags";
import Sprinkles from "@/components/Sprinkles";
```

```tsx
          {visibleGinoContents(ginoContents).map((item) => (
```

`src/data/gino.ts` — point at the switch from the registry entry (entry itself unchanged):

```ts
  {
    slug: "ai-lesson",
    // 보류 중 — 보여 주는지는 src/lib/feature-flags.ts의 AI_LESSON_ENABLED가 정한다
    name: "AI 학습지",
```

- [ ] **Step 7: Verify the hub hides the card (GREEN)**

Run: `curl -s -m 60 http://localhost:3000/gino | grep -c "AI 학습지"; curl -s -m 60 http://localhost:3000/gino | grep -c "종합 챌린지"`
Expected: `0` then `1` (AI card gone, the neighbouring card still there).

- [ ] **Step 8: Lint the touched files**

Run: `npx eslint src/lib/feature-flags.ts src/lib/feature-flags.test.ts src/app/gino/page.tsx src/data/gino.ts`
Expected: no output.

- [ ] **Step 9: Commit**

```bash
git add src/lib/feature-flags.ts src/lib/feature-flags.test.ts src/app/gino/page.tsx src/data/gino.ts
git commit -m "feat(gino): hold AI lesson behind a switch and hide its hub card"
```

---

### Task 2: Page gate (server wrapper + `notFound()`)

**Files:**
- Move: `src/app/ai-lesson/page.tsx` → `src/app/ai-lesson/AiLessonClient.tsx`
- Create: `src/app/ai-lesson/page.tsx`

**Interfaces:**
- Consumes: `AI_LESSON_ENABLED` from Task 1.
- Produces: default export `AiLessonPage` (server component) of `/ai-lesson`; default export `AiLessonClient` (client component) of `AiLessonClient.tsx`.

- [ ] **Step 1: See the page still renders (RED)**

Run: `curl -s -o /dev/null -w '%{http_code}\n' -m 60 http://localhost:3000/ai-lesson`
Expected: `200`.

- [ ] **Step 2: Move the client page**

Run: `git mv src/app/ai-lesson/page.tsx src/app/ai-lesson/AiLessonClient.tsx`

If the Mimosa hook blocks that Bash command: create `src/app/ai-lesson/AiLessonClient.tsx` with the Write tool instead, using the exact current content of `page.tsx` with the two lines of Step 3 already renamed, then overwrite `page.tsx` with Step 4. In that case confirm with `git add -A src/app/ai-lesson && git diff --cached -M --stat` that git shows `page.tsx => AiLessonClient.tsx` with only ~2 changed lines, and unstage again with `git reset -q src/app/ai-lesson`.

- [ ] **Step 3: Rename the moved component**

Read `src/app/ai-lesson/AiLessonClient.tsx:73` first (Edit needs a fresh read of the new path), then:

```tsx
export default function AiLessonClient() {
```

(replacing `export default function AiLessonPage() {`; the `"use client"` line and all imports stay — every import is an alias import, so the move changes nothing else).

- [ ] **Step 4: Write the server wrapper** — `src/app/ai-lesson/page.tsx`

```tsx
import { notFound } from "next/navigation";
import AiLessonClient from "./AiLessonClient";
import { AI_LESSON_ENABLED } from "@/lib/feature-flags";

// AI 학습지는 보류 중이다(2026-12-08). 스위치를 켜면 학습지 화면을 그린다.
export default function AiLessonPage() {
  if (!AI_LESSON_ENABLED) notFound();
  return <AiLessonClient />;
}
```

- [ ] **Step 5: Verify the page is a 404 (GREEN)**

Run:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -m 60 http://localhost:3000/ai-lesson
curl -s -m 60 http://localhost:3000/ai-lesson | grep -c "궁금한 주제를 적으면"
```

Expected: `404`, then `0` (the not-found page, not the lesson screen).

- [ ] **Step 6: Lint the folder**

Run: `npx eslint src/app/ai-lesson`
Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add -A src/app/ai-lesson
git commit -m "feat(ai-lesson): gate the lesson page behind the switch with a server wrapper"
```

---

### Task 3: API gate (404 before anything else)

**Files:**
- Modify: `src/app/api/ai-lesson/route.ts:10-11,92-94`

**Interfaces:**
- Consumes: `AI_LESSON_ENABLED` from Task 1.

- [ ] **Step 1: See the handler still runs (RED)**

An empty body proves the handler is reached without calling the model or writing to D1.

Run: `curl -s -o /dev/null -w '%{http_code}\n' -m 60 -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:3000/api/ai-lesson`
Expected: `400` (the topic-validation error).

- [ ] **Step 2: Add the guard**

`src/app/api/ai-lesson/route.ts` — add the import after the `@/lib/lesson` import:

```ts
import { AI_LESSON_ENABLED } from "@/lib/feature-flags";
```

Extend the header comment (after the two safeguard bullets):

```ts
//
// AI_LESSON_ENABLED가 꺼져 있으면(보류 중) 본문도 읽지 않고 404로 끝낸다.
```

First statement of `POST`:

```ts
export async function POST(request: Request) {
  // 보류 중 — 모델을 부르지도, 횟수를 세지도 않는다.
  if (!AI_LESSON_ENABLED) {
    return Response.json({ error: "Not Found" }, { status: 404 });
  }
  let body: Record<string, unknown>;
```

- [ ] **Step 3: Verify the API is a 404 for any body (GREEN)**

Run:

```bash
curl -s -w '\n%{http_code} %{time_total}s\n' -m 60 -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:3000/api/ai-lesson
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' -m 60 -X POST -H 'Content-Type: application/json' -d '{"topic":"화산"}' http://localhost:3000/api/ai-lesson
```

Expected: `{"error":"Not Found"}` + `404`, and `404` again for a valid topic — both well under a second (no model call, which takes 7–21 s).

- [ ] **Step 4: Lint the route**

Run: `npx eslint src/app/api/ai-lesson/route.ts`
Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/ai-lesson/route.ts
git commit -m "feat(ai-lesson): answer 404 from the lesson API while on hold"
```

---

### Task 4: Production-build and browser verification

**Files:** none (verification only)

- [ ] **Step 1: Whole-repo checks**

Run: `npm test 2>&1 | tail -8 && npm run lint`
Expected: `# fail 0`; lint prints nothing.

- [ ] **Step 2: Production build**

Run: `npm run build 2>&1 | tail -45`
Expected: "Compiled successfully", no type errors, and the route table still lists `/ai-lesson` and `POST /api/ai-lesson`. (`next dev` writes to `.next/dev`, so the running dev server is not disturbed.)

- [ ] **Step 3: Confirm the 404 was baked in**

Run: `grep -o '"/ai-lesson":{[^}]*}' .next/prerender-manifest.json; grep -o '"notFoundRoutes":\[[^]]*\]' .next/prerender-manifest.json`
Expected: `/ai-lesson` appears in `routes` or `notFoundRoutes` (informational — Step 4 is the real check).

- [ ] **Step 4: Serve the production build and probe it**

Run (background): `npx next start -p 3100`
Then:

```bash
for i in $(seq 1 20); do curl -s -o /dev/null -m 5 http://localhost:3100/gino && break; sleep 1; done
curl -s -o /dev/null -w 'page %{http_code}\n' http://localhost:3100/ai-lesson
curl -s -o /dev/null -w 'api %{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{"topic":"화산"}' http://localhost:3100/api/ai-lesson
curl -s -o /dev/null -w 'hub %{http_code}\n' http://localhost:3100/gino
curl -s http://localhost:3100/gino | grep -c "AI 학습지"
```

Expected: `page 404`, `api 404`, `hub 200`, `0`. Stop the server afterwards (TaskStop / kill the `next start` PID found with `lsof -nP -iTCP:3100 -sTCP:LISTEN`).

If `next start` fails to boot for a reason unrelated to this change (e.g. the OpenNext dev init in `next.config.ts`), say so, and rely on Steps 2–3 plus the deploy-time smoke test instead of hiding it.

- [ ] **Step 5: Browser check on the dev server**

Open `http://localhost:3000/gino` — the grid has 14 cards (15 registry entries minus the held one) and no "AI 학습지" card. Open `http://localhost:3000/ai-lesson` — the 404 page. Take one screenshot of the hub as evidence.

- [ ] **Step 6: Wrap up**

`git status --short` shows only the untracked `.mimosa/` and `.video_agent/`; `git log --oneline -5` shows the two docs commits and three feature commits on top of `0cc945f`. End with a summary and ask "push할까요?" — do not push.
