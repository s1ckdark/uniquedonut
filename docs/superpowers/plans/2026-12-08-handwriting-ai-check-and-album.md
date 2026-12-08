# Handwriting: AI Letter Check + Writing Album Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an advisory Cloudflare Workers AI letter check (`POST /api/handwriting/check`) and a D1-backed best-writing album (`GET/POST /api/handwriting/album`, `GET /api/handwriting/album/image`) to `/handwriting`, keeping local form scoring unchanged and instant.

**Architecture:** Pure validation, prompt building, AI response parsing, letter summarization, album validation, and rate/daily-cap guards live under `src/lib/` with `node:test` coverage. Canvas drawing is extracted from `WritingSheet.tsx` into `src/components/handwriting-art.ts` so both the live sheet (with per-cell ✓/✗ badges) and the offscreen paper PNG renderer share the exact same cell-unit geometry. Three Next.js App Router route handlers talk to `env.AI` (`@cf/google/gemma-4-26b-a4b-it`) and `env.DB` (D1 `handwriting_album` + `handwriting_days`), while `ScoreCard`, `AlbumPanel`, and `src/app/handwriting/page.tsx` wire the instant-grade → async letter check → best-score album save flow.

**Tech Stack:** Next.js 16.2.2 App Router, React 19.2.4, TypeScript (strict), Tailwind CSS v4, `@opennextjs/cloudflare` (Workers AI + D1 bindings), Node built-in `node:test` with `tsx`.

**Global Constraints:**
- `npm test` runs `node --test --import tsx 'src/lib/**/*.test.ts'` — `tsx` strips types without checking them, so run `npx tsc --noEmit -p tsconfig.json` after every task.
- Whole-repo `npm run lint` is red at baseline — lint only touched files with `npx eslint -f json <files> | node -e '...'`.
- Edit `src/` files ONLY with Write/Edit tools (never Bash writes into `src/`).
- Avoid `Math.random`, `.exec(`, `eval`, and template-interpolated SQL strings; pass all SQL values through `prepare().bind()`.
- D1 reads `BLOB` columns as `number[]` (or `Uint8Array`/`ArrayBuffer` depending on runtime) — always normalize with `toPngBytes`.
- Keep `src/app/handwriting/page.tsx` at or below its current 457 lines.
- Do NOT push to origin unless Dave explicitly asks.

---

### File Map

| File | Action | Responsibility |
| --- | --- | --- |
| `src/lib/feature-flags.ts` | Modify | Add `HANDWRITING_AI_ENABLED = true` |
| `src/lib/feature-flags.test.ts` | Modify | Test `HANDWRITING_AI_ENABLED` |
| `src/lib/api-guards.ts` | Create | `D1Database` types, `clientIp`, `slidingWindow`, `utcDay`, `HANDWRITING_DAYS_SQL`, `bumpDaily` |
| `src/lib/api-guards.test.ts` | Create | Unit tests for `slidingWindow`, `bumpDaily`, `clientIp`, `utcDay` |
| `src/lib/handwriting-ai.ts` | Create | `CHECK_MODEL`, `CHECK_DAILY_CAP`, `CHECK_TIMEOUT_MS`, `PNG_MAX_CHARS`, `validatePracticeRows`, `isPngDataUrl`, `pngDataUrlToBytes`, `buildCheckInput`, `readCheckResult`, `summarizeLetters` |
| `src/lib/handwriting-ai.test.ts` | Create | Unit tests for all AI check pure helpers |
| `src/lib/handwriting-album.ts` | Create | `ALBUM_DAILY_CAP`, `ALBUM_MAX_ROWS`, `ALBUM_MIN_TOTAL`, `HANDWRITING_ALBUM_SQL`, `isGalleryId`, `validateAlbumEntry`, `toPngBytes`, `formatAlbumDate` |
| `src/lib/handwriting-album.test.ts` | Create | Unit tests for album validation, BLOB normalization, Seoul date formatting |
| `src/components/handwriting-art.ts` | Create | `SCREEN_PALETTE`, `PAPER_PALETTE`, `drawStroke`, `drawGuide` (with ✓/✗ badges), `renderPaper`, `renderCheckPng`, `renderAlbumPng` |
| `src/components/WritingSheet.tsx` | Modify | Use `handwriting-art`; add `check` prop for cell badges |
| `src/app/api/handwriting/check/route.ts` | Create | `POST` AI letter check route (flag, validation, IP/day caps, 20s deadline, retry once) |
| `src/app/api/handwriting/album/route.ts` | Create | `GET` album list + `POST` best-score upsert route |
| `src/app/api/handwriting/album/image/route.ts` | Create | `GET` album PNG binary route |
| `src/components/ScoreCard.tsx` | Create | Result card with `🏆 최고 점수!`, 4 form criteria, `🔤 글자` row, album save notice |
| `src/components/AlbumPanel.tsx` | Create | Album grid panel, lazy images, `?g=` link copy button |
| `src/app/handwriting/page.tsx` | Modify | State & flow: `bestTotal`, gallery store + `?g=` adoption, grade → check → album save |

---

### Task 1: Feature Flag (`HANDWRITING_AI_ENABLED`)

**Files:**
- Modify: `src/lib/feature-flags.ts`
- Modify: `src/lib/feature-flags.test.ts`

- [ ] **Step 1: Write the failing test in `src/lib/feature-flags.test.ts`**

Add `HANDWRITING_AI_ENABLED` to the import and append one test at the bottom of `src/lib/feature-flags.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AI_LESSON_ENABLED,
  HANDWRITING_AI_ENABLED,
  visibleGinoContents,
} from "./feature-flags";
```

```ts
test("HANDWRITING_AI_ENABLED: defaults to true as a boolean kill switch", () => {
  assert.equal(typeof HANDWRITING_AI_ENABLED, "boolean");
  assert.equal(HANDWRITING_AI_ENABLED, true);
});
```

- [ ] **Step 2: Run the test to confirm RED**

Run: `node --test --import tsx src/lib/feature-flags.test.ts`
Expected: FAIL (`AssertionError [ERR_ASSERTION]: 'undefined' == 'boolean'`).

- [ ] **Step 3: Add `HANDWRITING_AI_ENABLED` to `src/lib/feature-flags.ts`**

```ts
// 기능 보류 스위치. 꺼져 있으면 허브 카드가 빠지고 페이지·API는 404를 돌려준다.
// 다시 켜려면 true로 바꾼 뒤 배포한다.
export const AI_LESSON_ENABLED: boolean = false; // AI 학습지(/ai-lesson) — 2026-12-08 보류

// 글씨 연습 AI 글자 확인 스위치. 끄면 /api/handwriting/check가 404를 돌려주고
// 페이지에서 글자 확인 줄을 숨긴다. 글씨 앨범은 그대로 동작한다.
export const HANDWRITING_AI_ENABLED: boolean = true;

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

- [ ] **Step 4: Run test, type-check, and lint**

Run:
```bash
npm test && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/feature-flags.ts src/lib/feature-flags.test.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all tests pass, tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/feature-flags.ts src/lib/feature-flags.test.ts
git commit -m "feat(handwriting): add HANDWRITING_AI_ENABLED feature flag"
```

---

### Task 2: API Guards (`src/lib/api-guards.ts`)

**Files:**
- Create: `src/lib/api-guards.ts`
- Create: `src/lib/api-guards.test.ts`

- [ ] **Step 1: Write the failing test in `src/lib/api-guards.test.ts`**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  utcDay,
  type D1Database,
  type D1PreparedStatement,
} from "./api-guards";

/** 단위 테스트용 메모리 D1 스텁 — handwriting_days의 두 열만 흉내 낸다. */
function fakeDaysDb(): { db: D1Database; rows: Map<string, { ai: number; album: number }> } {
  const rows = new Map<string, { ai: number; album: number }>();
  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      let bound: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          bound = values;
          return stmt;
        },
        async run() {
          if (query.includes("CREATE TABLE")) return { success: true };
          const day = String(bound[0]);
          const cur = rows.get(day) ?? { ai: 0, album: 0 };
          if (query.includes("SET ai = ai + 1")) cur.ai += 1;
          else if (query.includes("SET album = album + 1")) cur.album += 1;
          rows.set(day, cur);
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          const day = String(bound[0]);
          const cur = rows.get(day);
          if (!cur) return null;
          if (query.includes("SELECT ai AS count")) return { count: cur.ai } as T;
          if (query.includes("SELECT album AS count")) return { count: cur.album } as T;
          return null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
  };
  return { db, rows };
}

test("slidingWindow: allows up to limit inside the window and blocks the next", () => {
  const hits = new Map<string, number[]>();
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 1000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 2000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 3000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 4000), false);
  // another key has its own budget
  assert.equal(slidingWindow(hits, "2.2.2.2", 3, 60_000, 4000), true);
});

test("slidingWindow: forgets timestamps once they fall outside windowMs", () => {
  const hits = new Map<string, number[]>();
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 1000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 5000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 9999), false);
  // at t = 11000, the hit from t = 1000 has expired (11000 - 1000 >= 10000)
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 11_000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 11_001), false);
});

test("bumpDaily: increments only the requested column and reports when over cap", async () => {
  const { db, rows } = fakeDaysDb();
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), false);
  // album column on the same day is untouched
  assert.equal(await bumpDaily(db, "album", 1, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "album", 1, "2026-12-08"), false);
  assert.deepEqual(rows.get("2026-12-08"), { ai: 3, album: 2 });
});

test("clientIp: prefers cf-connecting-ip, falls back to first x-forwarded-for, else unknown", () => {
  const r1 = new Request("https://example.com", {
    headers: { "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" },
  });
  assert.equal(clientIp(r1), "9.9.9.9");
  const r2 = new Request("https://example.com", {
    headers: { "x-forwarded-for": " 1.1.1.1 , 2.2.2.2 " },
  });
  assert.equal(clientIp(r2), "1.1.1.1");
  assert.equal(clientIp(new Request("https://example.com")), "unknown");
});

test("utcDay: formats YYYY-MM-DD in UTC", () => {
  assert.equal(utcDay(new Date("2026-12-08T23:59:59Z")), "2026-12-08");
});
```

- [ ] **Step 2: Run the test to confirm RED**

Run: `node --test --import tsx src/lib/api-guards.test.ts`
Expected: FAIL (`Cannot find module './api-guards'`).

- [ ] **Step 3: Implement `src/lib/api-guards.ts`**

```ts
// API 라우트 공통 보호 장치: IP별 단기 횟수 제한(슬라이딩 윈도우)과
// D1 기반 일일 호출 수 상한. Pure/minimal module — Cloudflare 런타임 타입 의존 없음.

export interface D1Meta {
  changes?: number;
  changed_db?: boolean;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: D1Meta }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export type HandwritingDayColumn = "ai" | "album";

export const HANDWRITING_DAYS_SQL = `CREATE TABLE IF NOT EXISTS handwriting_days (
  day TEXT PRIMARY KEY,
  ai INTEGER NOT NULL DEFAULT 0,
  album INTEGER NOT NULL DEFAULT 0
)`;

const BUMP_SQL: Record<HandwritingDayColumn, string> = {
  ai: `INSERT INTO handwriting_days (day, ai) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET ai = ai + 1`,
  album: `INSERT INTO handwriting_days (day, album) VALUES (?, 1)
          ON CONFLICT(day) DO UPDATE SET album = album + 1`,
};

const READ_SQL: Record<HandwritingDayColumn, string> = {
  ai: "SELECT ai AS count FROM handwriting_days WHERE day = ?",
  album: "SELECT album AS count FROM handwriting_days WHERE day = ?",
};

export function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** windowMs 안에 key의 호출이 limit 미만이면 기록하고 true, 넘으면 false. */
export function slidingWindow(
  hits: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** handwriting_days의 해당 열을 1 올리고, cap 이하이면 true. */
export async function bumpDaily(
  db: Pick<D1Database, "prepare">,
  column: HandwritingDayColumn,
  cap: number,
  day: string = utcDay(),
): Promise<boolean> {
  await db.prepare(HANDWRITING_DAYS_SQL).run();
  await db.prepare(BUMP_SQL[column]).bind(day).run();
  const row = await db.prepare(READ_SQL[column]).bind(day).first<{ count: number }>();
  return (row?.count ?? 0) <= cap;
}
```

- [ ] **Step 4: Run test, type-check, and lint**

Run:
```bash
npm test && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/api-guards.ts src/lib/api-guards.test.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all tests pass, tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api-guards.ts src/lib/api-guards.test.ts
git commit -m "feat(handwriting): add sliding-window and daily-cap API guards"
```

---

### Task 3: AI Letter Check Pure Module (`src/lib/handwriting-ai.ts`)

**Files:**
- Create: `src/lib/handwriting-ai.ts`
- Create: `src/lib/handwriting-ai.test.ts`

- [ ] **Step 1: Write the failing tests in `src/lib/handwriting-ai.test.ts`**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_DAILY_CAP,
  CHECK_MODEL,
  CHECK_TIMEOUT_MS,
  PNG_MAX_CHARS,
  buildCheckInput,
  isPngDataUrl,
  pngDataUrlToBytes,
  readCheckResult,
  summarizeLetters,
  validatePracticeRows,
} from "./handwriting-ai";

// 유효한 1×1 투명 PNG
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function wrapAi(payload: unknown): unknown {
  return {
    choices: [{ message: { content: JSON.stringify(payload) } }],
  };
}

test("constants match design spec", () => {
  assert.equal(CHECK_MODEL, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(CHECK_DAILY_CAP, 600);
  assert.equal(CHECK_TIMEOUT_MS, 20_000);
  assert.equal(PNG_MAX_CHARS, 400_000);
});

test("validatePracticeRows: accepts [1], [2], [1, 2] only", () => {
  assert.deepEqual(validatePracticeRows([1]), [1]);
  assert.deepEqual(validatePracticeRows([2]), [2]);
  assert.deepEqual(validatePracticeRows([1, 2]), [1, 2]);
  assert.equal(validatePracticeRows([]), null);
  assert.equal(validatePracticeRows([0]), null);
  assert.equal(validatePracticeRows([3]), null);
  assert.equal(validatePracticeRows([1, 1]), null);
  assert.equal(validatePracticeRows([2, 1]), null);
  assert.equal(validatePracticeRows([1, 2, 2]), null);
  assert.equal(validatePracticeRows("1"), null);
});

test("isPngDataUrl & pngDataUrlToBytes: accepts real PNG data URLs and rejects invalid ones", () => {
  assert.equal(isPngDataUrl(TINY_PNG), true);
  const bytes = pngDataUrlToBytes(TINY_PNG);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual(Array.from(bytes.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  assert.equal(isPngDataUrl("data:image/jpeg;base64,/9j/4AAQ"), false);
  assert.equal(isPngDataUrl("data:image/png;base64,AAAA"), false); // PNG 시그니처 아님
  assert.equal(isPngDataUrl("data:image/png;base64,"), false);
  assert.equal(isPngDataUrl("data:image/png;base64,iVBORw0KGgo!!!"), false);
  assert.equal(isPngDataUrl(TINY_PNG, 50), false); // 길이 상한 초과
  assert.equal(isPngDataUrl(null), false);
  assert.equal(pngDataUrlToBytes("data:image/png;base64,AAAA"), null);
});

test("buildCheckInput: carries target text, row wording, image part, and cell-scaled token cap", () => {
  const oneRow = buildCheckInput("꽃씨", [1], TINY_PNG);
  assert.equal(oneRow.temperature, 0);
  assert.deepEqual(oneRow.chat_template_kwargs, { enable_thinking: false });
  assert.equal(oneRow.max_completion_tokens, 96 + 40 * 2);
  assert.equal(oneRow.messages[0].role, "system");
  assert.ok(oneRow.messages[0].content.includes("JSON"));
  const userContent = oneRow.messages[1].content;
  assert.equal(userContent.length, 2);
  assert.equal(userContent[0].type, "text");
  assert.ok(userContent[0].text.includes("본보기: 「꽃씨」"));
  assert.ok(userContent[0].text.includes("그 아래 1줄은 학생이 쓴"));
  assert.deepEqual(userContent[1], { type: "image_url", image_url: { url: TINY_PNG } });
  assert.equal(oneRow.response_format.json_schema.strict, true);

  const twoRows = buildCheckInput("나는 학교에 간다", [1, 2], TINY_PNG);
  assert.equal(twoRows.max_completion_tokens, 96 + 40 * (9 * 2));
  assert.ok(twoRows.messages[1].content[0].text.includes("그 아래 2줄은 학생이 쓴"));
});

test("readCheckResult: accepts a complete answer and maps student rows back to practice rows in order", () => {
  const raw = wrapAi({
    cells: [
      { r: 1, i: 1, verdict: "wrong" },
      { r: 0, i: 0, verdict: "ok" },
      { r: 1, i: 0, verdict: "empty" },
      { r: 0, i: 1, verdict: "ok" },
    ],
  });
  assert.deepEqual(readCheckResult(raw, 2, [1, 2]), [
    { row: 1, col: 0, verdict: "ok" },
    { row: 1, col: 1, verdict: "ok" },
    { row: 2, col: 0, verdict: "empty" },
    { row: 2, col: 1, verdict: "wrong" },
  ]);

  // 연습 줄 2만 보냈을 때: 모델 r=0 → 실제 row=2
  const rowTwoOnly = wrapAi({
    cells: [
      { r: 0, i: 0, verdict: "ok" },
      { r: 0, i: 1, verdict: "wrong" },
    ],
  });
  assert.deepEqual(readCheckResult(rowTwoOnly, 2, [2]), [
    { row: 2, col: 0, verdict: "ok" },
    { row: 2, col: 1, verdict: "wrong" },
  ]);
});

test("readCheckResult: rejects missing cell, duplicate, out of range, bad enum, or non-object", () => {
  // missing one cell
  assert.equal(
    readCheckResult(wrapAi({ cells: [{ r: 0, i: 0, verdict: "ok" }] }), 2, [1]),
    null,
  );
  // duplicate cell
  assert.equal(
    readCheckResult(
      wrapAi({
        cells: [
          { r: 0, i: 0, verdict: "ok" },
          { r: 0, i: 0, verdict: "ok" },
        ],
      }),
      2,
      [1],
    ),
    null,
  );
  // out of range column
  assert.equal(
    readCheckResult(
      wrapAi({
        cells: [
          { r: 0, i: 0, verdict: "ok" },
          { r: 0, i: 2, verdict: "ok" },
        ],
      }),
      2,
      [1],
    ),
    null,
  );
  // out of range row
  assert.equal(
    readCheckResult(
      wrapAi({
        cells: [
          { r: 0, i: 0, verdict: "ok" },
          { r: 1, i: 1, verdict: "ok" },
        ],
      }),
      2,
      [1],
    ),
    null,
  );
  // bad enum
  assert.equal(
    readCheckResult(
      wrapAi({
        cells: [
          { r: 0, i: 0, verdict: "ok" },
          { r: 0, i: 1, verdict: "maybe" },
        ],
      }),
      2,
      [1],
    ),
    null,
  );
  // non-object / broken JSON / empty
  assert.equal(readCheckResult(null, 2, [1]), null);
  assert.equal(readCheckResult("ok", 2, [1]), null);
  assert.equal(readCheckResult({ choices: [{ message: { content: "{broken" } }] }, 2, [1]), null);
  assert.equal(readCheckResult({ choices: [{ message: { content: "[]" } }] }, 2, [1]), null);
});

test("summarizeLetters: counts only written cells, treats empty/missing on inked cells as not ok", () => {
  const verdicts = [
    { row: 1, col: 0, verdict: "ok" as const },
    { row: 1, col: 1, verdict: "empty" as const }, // inked on device, AI said empty → not ok
    { row: 1, col: 2, verdict: "wrong" as const }, // not inked on device → ignored
  ];
  const written = [
    { row: 1, col: 0 },
    { row: 1, col: 1 },
    { row: 2, col: 0 }, // missing from verdicts → not ok
  ];
  const summary = summarizeLetters(verdicts, written);
  assert.equal(summary.ok, 1);
  assert.equal(summary.total, 3);
  assert.deepEqual(summary.cells, [
    { row: 1, col: 0, ok: true },
    { row: 1, col: 1, ok: false },
    { row: 2, col: 0, ok: false },
  ]);

  const allOk = summarizeLetters(
    [
      { row: 1, col: 0, verdict: "ok" },
      { row: 1, col: 1, verdict: "ok" },
    ],
    [
      { row: 1, col: 0 },
      { row: 1, col: 1 },
    ],
  );
  assert.equal(allOk.ok, 2);
  assert.equal(allOk.total, 2);
});
```

- [ ] **Step 2: Run the test to confirm RED**

Run: `node --test --import tsx src/lib/handwriting-ai.test.ts`
Expected: FAIL (`Cannot find module './handwriting-ai'`).

- [ ] **Step 3: Implement `src/lib/handwriting-ai.ts`**

```ts
// 글씨 연습 AI 글자 확인: 프롬프트 조립, 응답 검증, 쓴 칸 기준 요약.
// Pure module — no DOM, no React, no Node-only globals.

export const CHECK_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const CHECK_DAILY_CAP = 600;
export const CHECK_TIMEOUT_MS = 20_000;
export const CHECK_IP_LIMIT = 12;
export const CHECK_IP_WINDOW_MS = 10 * 60_000;
export const PNG_MAX_CHARS = 400_000;

export type PracticeRow = 1 | 2;
export type LetterVerdict = "ok" | "wrong" | "empty";

export interface CellVerdict {
  row: number;
  col: number;
  verdict: LetterVerdict;
}

export interface CheckedCell {
  row: number;
  col: number;
  ok: boolean;
}

export interface LetterSummary {
  ok: number;
  total: number;
  cells: CheckedCell[];
}

export interface CheckModelInput {
  messages: [
    { role: "system"; content: string },
    {
      role: "user";
      content: [
        { type: "text"; text: string },
        { type: "image_url"; image_url: { url: string } },
      ];
    },
  ];
  temperature: number;
  max_completion_tokens: number;
  response_format: {
    type: "json_schema";
    json_schema: {
      name: string;
      strict: true;
      schema: Record<string, unknown>;
    };
  };
  chat_template_kwargs: { enable_thinking: boolean };
}

const PNG_PREFIX = "data:image/png;base64,";
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const SYSTEM_PROMPT =
  "당신은 초등학생의 글씨를 살펴보는 조교입니다. 답은 요구된 JSON 형식으로만 합니다.";

/** 연습 줄 목록 검사: 1 또는 2만, 1~2개, 오름차순, 중복 없음. */
export function validatePracticeRows(value: unknown): PracticeRow[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null;
  const rows: PracticeRow[] = [];
  for (const item of value) {
    if (item !== 1 && item !== 2) return null;
    rows.push(item);
  }
  if (rows.length === 2 && rows[0] >= rows[1]) return null;
  return rows;
}

/** data:image/png;base64,… 문자열을 바이트로 푼다. PNG 시그니처까지 확인. */
export function pngDataUrlToBytes(
  value: unknown,
  maxChars: number = PNG_MAX_CHARS,
): Uint8Array | null {
  if (typeof value !== "string" || value.length > maxChars) return null;
  if (!value.startsWith(PNG_PREFIX)) return null;
  const b64 = value.slice(PNG_PREFIX.length);
  if (b64.length === 0 || b64.length % 4 !== 0 || !BASE64_RE.test(b64)) return null;
  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    return null;
  }
  if (binary.length < PNG_MAGIC.length) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  for (let i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) return null;
  }
  return bytes;
}

export function isPngDataUrl(
  value: unknown,
  maxChars: number = PNG_MAX_CHARS,
): value is string {
  return pngDataUrlToBytes(value, maxChars) !== null;
}

/** Workers AI 비전 모델에 넘길 입력을 만든다. */
export function buildCheckInput(
  text: string,
  rows: readonly PracticeRow[],
  png: string,
): CheckModelInput {
  const cols = Array.from(text).length;
  const cells = cols * rows.length;
  const userText = [
    `이미지는 글씨 연습 종이입니다. 맨 윗줄은 본보기 글자이고, 그 아래 ${rows.length}줄은 학생이 쓴 글씨입니다(학생 줄은 위부터 0번입니다). 칸은 왼쪽부터 0번입니다.`,
    `본보기: 「${text}」`,
    '연습 줄의 모든 칸에 대해, 그 칸에 학생이 쓴 글자가 본보기 글자와 같은 글자인지 판정하세요. verdict는 같은 글자이면 "ok", 다른 글자이거나 알아볼 수 없는 낙서이면 "wrong", 비어 있으면 "empty"입니다. 조금 삐뚤어져도 어떤 글자인지 알 수 있으면 ok입니다. 띄어쓰기 칸은 비어 있으므로 empty입니다.',
  ].join("\n");

  return {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          { type: "text", text: userText },
          { type: "image_url", image_url: { url: png } },
        ],
      },
    ],
    temperature: 0,
    max_completion_tokens: 96 + 40 * cells,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "handwriting_check",
        strict: true,
        schema: {
          type: "object",
          properties: {
            cells: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  r: { type: "integer" },
                  i: { type: "integer" },
                  verdict: { type: "string", enum: ["ok", "wrong", "empty"] },
                },
                required: ["r", "i", "verdict"],
                additionalProperties: false,
              },
            },
          },
          required: ["cells"],
          additionalProperties: false,
        },
      },
    },
    chat_template_kwargs: { enable_thinking: false },
  };
}

function extractPayload(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  let content: unknown;
  if (Array.isArray(r.choices)) {
    const choice = r.choices[0];
    if (choice && typeof choice === "object") {
      const msg = (choice as Record<string, unknown>).message;
      if (msg && typeof msg === "object") {
        content = (msg as Record<string, unknown>).content;
      }
    }
  } else if ("response" in r) {
    content = r.response;
  } else if ("cells" in r) {
    return r;
  }
  if (typeof content === "string") {
    if (content.trim() === "") return null;
    try {
      return JSON.parse(content);
    } catch {
      return null;
    }
  }
  if (typeof content === "object" && content !== null && !Array.isArray(content)) {
    return content;
  }
  return null;
}

/** 모델 응답이 모든 칸을 빠짐·중복·범위 이탈 없이 답했을 때만 받는다. */
export function readCheckResult(
  raw: unknown,
  cols: number,
  rows: readonly PracticeRow[],
): CellVerdict[] | null {
  const parsed = extractPayload(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const items = (parsed as Record<string, unknown>).cells;
  const expected = cols * rows.length;
  if (!Array.isArray(items) || items.length !== expected) return null;

  const seen = new Set<string>();
  const out: CellVerdict[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const c = item as Record<string, unknown>;
    const r = c.r;
    const i = c.i;
    const verdict = c.verdict;
    if (typeof r !== "number" || !Number.isInteger(r) || r < 0 || r >= rows.length) return null;
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= cols) return null;
    if (verdict !== "ok" && verdict !== "wrong" && verdict !== "empty") return null;
    const key = `${r},${i}`;
    if (seen.has(key)) return null;
    seen.add(key);
    out.push({ row: rows[r], col: i, verdict });
  }
  if (seen.size !== expected) return null;
  out.sort((a, b) => a.row - b.row || a.col - b.col);
  return out;
}

/** 기기에서 글씨가 있다고 판정된 칸만 센다. AI가 empty라거나 빠진 칸은 틀린 것으로 본다. */
export function summarizeLetters(
  verdicts: readonly CellVerdict[],
  written: ReadonlyArray<{ row: number; col: number }>,
): LetterSummary {
  const byCell = new Map<string, LetterVerdict>();
  for (const v of verdicts) byCell.set(`${v.row},${v.col}`, v.verdict);
  let ok = 0;
  const cells: CheckedCell[] = written.map(({ row, col }) => {
    const isOk = byCell.get(`${row},${col}`) === "ok";
    if (isOk) ok += 1;
    return { row, col, ok: isOk };
  });
  return { ok, total: written.length, cells };
}
```

- [ ] **Step 4: Run test, type-check, and lint**

Run:
```bash
npm test && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/handwriting-ai.ts src/lib/handwriting-ai.test.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all tests pass, tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting-ai.ts src/lib/handwriting-ai.test.ts
git commit -m "feat(handwriting): add AI letter check prompt, parser, and summary helpers"
```

---

### Task 4: Writing Album Pure Module (`src/lib/handwriting-album.ts`)

**Files:**
- Create: `src/lib/handwriting-album.ts`
- Create: `src/lib/handwriting-album.test.ts`

- [ ] **Step 1: Write the failing tests in `src/lib/handwriting-album.test.ts`**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALBUM_DAILY_CAP,
  ALBUM_MAX_ROWS,
  ALBUM_MIN_TOTAL,
  formatAlbumDate,
  isGalleryId,
  toPngBytes,
  validateAlbumEntry,
} from "./handwriting-album";

const UUID = "550e8400-e29b-41d4-a716-446655440000";
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("album constants match design spec", () => {
  assert.equal(ALBUM_DAILY_CAP, 300);
  assert.equal(ALBUM_MAX_ROWS, 5_000);
  assert.equal(ALBUM_MIN_TOTAL, 65);
});

test("isGalleryId: accepts UUID strings and rejects anything else", () => {
  assert.equal(isGalleryId(UUID), true);
  assert.equal(isGalleryId(UUID.toUpperCase()), true);
  assert.equal(isGalleryId("not-a-uuid"), false);
  assert.equal(isGalleryId(""), false);
  assert.equal(isGalleryId(null), false);
  assert.equal(isGalleryId(`${UUID} `), false);
});

test("validateAlbumEntry: accepts valid entries and derives stars from total", () => {
  const r3 = validateAlbumEntry({
    gallery: UUID,
    text: "  꽃씨  ",
    total: 92,
    letters: "2/2",
    png: TINY_PNG,
  });
  assert.equal(r3.ok, true);
  if (r3.ok) {
    assert.equal(r3.entry.gallery, UUID);
    assert.equal(r3.entry.text, "꽃씨");
    assert.equal(r3.entry.total, 92);
    assert.equal(r3.entry.stars, 3);
    assert.equal(r3.entry.letters, "2/2");
    assert.ok(r3.entry.pngBytes.length > 8);
  }

  // total 65 → 2 stars, letters null
  const r2 = validateAlbumEntry({
    gallery: UUID,
    text: "사과",
    total: 65,
    letters: null,
    png: TINY_PNG,
  });
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.entry.stars, 2);
    assert.equal(r2.entry.letters, null);
  }

  // total 40 → 1 star (even if caller tries to pass stars: 3)
  const r1 = validateAlbumEntry({
    gallery: UUID,
    text: "사과",
    total: 40,
    stars: 3,
    letters: null,
    png: TINY_PNG,
  });
  assert.equal(r1.ok, true);
  if (r1.ok) assert.equal(r1.entry.stars, 1);
});

test("validateAlbumEntry: rejects invalid gallery, text, total, letters, or png", () => {
  const base = { gallery: UUID, text: "꽃씨", total: 80, letters: "2/2", png: TINY_PNG };
  assert.equal(validateAlbumEntry(null).ok, false);
  assert.equal(validateAlbumEntry({ ...base, gallery: "bad" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, text: "" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, text: "가".repeat(13) }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: -1 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: 101 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: 80.5 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, letters: "3/2" }).ok, false); // n > m
  assert.equal(validateAlbumEntry({ ...base, letters: "0/0" }).ok, false); // m = 0
  assert.equal(validateAlbumEntry({ ...base, letters: "bad" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, png: "data:image/png;base64,AAAA" }).ok, false);
});

test("toPngBytes: normalizes D1 BLOB shapes (number[], Uint8Array, ArrayBuffer)", () => {
  const raw = [0x89, 0x50, 0x4e, 0x47];
  assert.deepEqual(Array.from(toPngBytes(raw) ?? []), raw);
  assert.deepEqual(Array.from(toPngBytes(new Uint8Array(raw)) ?? []), raw);
  assert.deepEqual(Array.from(toPngBytes(new Uint8Array(raw).buffer) ?? []), raw);
  assert.equal(toPngBytes(null), null);
  assert.equal(toPngBytes([]), null);
});

test("formatAlbumDate: formats UTC ISO timestamps in Asia/Seoul time", () => {
  // 2026-12-08T16:30:00Z == 2026-12-09 01:30 KST
  const formatted = formatAlbumDate("2026-12-08T16:30:00Z");
  assert.ok(formatted.includes("12") && formatted.includes("9"), `got: ${formatted}`);
  assert.equal(formatAlbumDate("not-a-date"), "");
});
```

- [ ] **Step 2: Run the test to confirm RED**

Run: `node --test --import tsx src/lib/handwriting-album.test.ts`
Expected: FAIL (`Cannot find module './handwriting-album'`).

- [ ] **Step 3: Implement `src/lib/handwriting-album.ts`**

```ts
// 글씨 앨범: 갤러리 열쇠·저장 항목 검증, D1 BLOB 정규화, 서울 시각 표기.
// Pure module — no DOM, no React.

import { PRACTICE_ROWS, TARGET_MAX, normalizeTarget, starsFor } from "./handwriting";
import { PNG_MAX_CHARS, pngDataUrlToBytes } from "./handwriting-ai";

export const ALBUM_DAILY_CAP = 300;
export const ALBUM_MAX_ROWS = 5_000;
export const ALBUM_MIN_TOTAL = 65;
export const ALBUM_IP_LIMIT = 30;
export const ALBUM_IP_WINDOW_MS = 60 * 60_000;
export const ALBUM_LIST_LIMIT = 200;

export const HANDWRITING_ALBUM_SQL = `CREATE TABLE IF NOT EXISTS handwriting_album (
  gallery TEXT NOT NULL,
  text TEXT NOT NULL,
  total INTEGER NOT NULL,
  stars INTEGER NOT NULL,
  letters TEXT,
  png BLOB NOT NULL,
  updated TEXT NOT NULL,
  PRIMARY KEY (gallery, text)
)`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LETTERS_RE = /^(\d+)\/(\d+)$/;
const MAX_CELLS = TARGET_MAX * PRACTICE_ROWS.length;

export interface ValidatedAlbumEntry {
  gallery: string;
  text: string;
  total: number;
  stars: 1 | 2 | 3;
  letters: string | null;
  pngBytes: Uint8Array;
}

export type AlbumValidation =
  | { ok: true; entry: ValidatedAlbumEntry }
  | { ok: false; error: string };

export function isGalleryId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function parseLetters(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const match = value.match(LETTERS_RE);
  if (!match) return { ok: false };
  const n = Number(match[1]);
  const m = Number(match[2]);
  if (String(n) !== match[1] || String(m) !== match[2]) return { ok: false };
  if (m < 1 || m > MAX_CELLS || n < 0 || n > m) return { ok: false };
  return { ok: true, value: `${n}/${m}` };
}

export function validateAlbumEntry(body: unknown): AlbumValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "invalid body" };
  }
  const b = body as Record<string, unknown>;
  if (!isGalleryId(b.gallery)) {
    return { ok: false, error: "invalid gallery" };
  }
  const target = typeof b.text === "string" ? normalizeTarget(b.text) : null;
  if (!target) {
    return { ok: false, error: "invalid text" };
  }
  if (
    typeof b.total !== "number" ||
    !Number.isInteger(b.total) ||
    b.total < 0 ||
    b.total > 100
  ) {
    return { ok: false, error: "invalid total" };
  }
  const letters = parseLetters(b.letters);
  if (!letters.ok) {
    return { ok: false, error: "invalid letters" };
  }
  const pngBytes = pngDataUrlToBytes(b.png, PNG_MAX_CHARS);
  if (!pngBytes) {
    return { ok: false, error: "invalid png" };
  }
  return {
    ok: true,
    entry: {
      gallery: b.gallery,
      text: target.text,
      total: b.total,
      stars: starsFor(b.total),
      letters: letters.value,
      pngBytes,
    },
  };
}

/** D1에서 꺼낸 BLOB은 런타임에 따라 number[] / Uint8Array / ArrayBuffer로 온다. */
export function toPngBytes(blob: unknown): Uint8Array | null {
  if (blob instanceof Uint8Array) return blob.length > 0 ? new Uint8Array(blob) : null;
  if (blob instanceof ArrayBuffer) {
    return blob.byteLength > 0 ? new Uint8Array(blob.slice(0)) : null;
  }
  if (Array.isArray(blob) && blob.length > 0) {
    return new Uint8Array(blob as number[]);
  }
  return null;
}

const SEOUL_DATE = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export function formatAlbumDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return SEOUL_DATE.format(date);
}
```

WAIT — check line 49 of `handwriting-album.ts`! `LETTERS_RE.exec(value)` contains `.exec(` which Mimosa flags as a potential false positive! Use `value.match(LETTERS_RE)` instead so Mimosa stays completely quiet!

- [ ] **Step 4: Run test, type-check, and lint**

Run:
```bash
npm test && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/handwriting-album.ts src/lib/handwriting-album.test.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all tests pass, tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting-album.ts src/lib/handwriting-album.test.ts
git commit -m "feat(handwriting): add album validation, BLOB helper, and Seoul date format"
```

---

### Task 5: Extract Sheet Drawing & Offscreen Paper Renderer (`src/components/handwriting-art.ts`, `src/components/WritingSheet.tsx`)

**Files:**
- Create: `src/components/handwriting-art.ts`
- Modify: `src/components/WritingSheet.tsx`

- [ ] **Step 1: Create `src/components/handwriting-art.ts`**

Move `drawStroke` and `drawGuide` from `WritingSheet.tsx`, parameterize with `SheetPalette`, add ✓/✗ letter badges to `drawGuide`, and add `renderPaper`, `renderCheckPng`, and `renderAlbumPng`:

```ts
// 원고지 그리기와 오프스크린 종이 PNG 생성.
// 화면 시트와 AI·앨범용 종이 이미지가 같은 칸 단위·획 굵기를 쓴다.

import {
  FRAME_COLORS,
  PRACTICE_ROWS,
  SHEET_ROWS,
  frameColor,
  type HandwritingResult,
  type HandwritingTarget,
  type Stroke,
} from "@/lib/handwriting";
import {
  PNG_MAX_CHARS,
  type LetterSummary,
  type PracticeRow,
} from "@/lib/handwriting-ai";

export interface SheetPalette {
  background: string | null;
  grid: string;
  guide: string | null;
  model: string;
  ink: string;
}

export const SCREEN_PALETTE: SheetPalette = {
  background: null,
  grid: "rgba(255,255,255,0.28)",
  guide: "rgba(255,255,255,0.10)",
  model: "rgba(254,254,254,0.85)",
  ink: "#FEFEFE",
};

export const PAPER_PALETTE: SheetPalette = {
  background: "#FFFFFF",
  grid: "#c8c8c8",
  guide: null,
  model: "#151515",
  ink: "#151515",
};

const SHEET_FONT = '"Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const PAPER_PAD = 8;
const CHECK_CELL_PX = 96;
const ALBUM_CELL_PRIMARY = 160;
const ALBUM_CELL_FALLBACK = 112;

/** 획 하나를 긋는다. 점 하나면 동그라미, 둘 이상이면 점 사이를 잇는다 — 굵기는 필압. */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  cell: number,
  color: string = SCREEN_PALETTE.ink,
): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.length === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(s[0].x * cell, s[0].y * cell, (s[0].w * cell) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color;
  for (let i = 1; i < s.length; i++) {
    ctx.beginPath();
    ctx.moveTo(s[i - 1].x * cell, s[i - 1].y * cell);
    ctx.lineTo(s[i].x * cell, s[i].y * cell);
    ctx.lineWidth = ((s[i - 1].w + s[i].w) / 2) * cell;
    ctx.stroke();
  }
}

function drawGridAndModel(
  ctx: CanvasRenderingContext2D,
  target: HandwritingTarget,
  cell: number,
  totalRows: number,
  palette: SheetPalette,
): void {
  const cols = target.cells.length;
  const w = cols * cell;
  const h = totalRows * cell;

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    ctx.moveTo(c * cell, 0);
    ctx.lineTo(c * cell, h);
  }
  for (let r = 0; r <= totalRows; r++) {
    ctx.moveTo(0, r * cell);
    ctx.lineTo(w, r * cell);
  }
  ctx.stroke();

  if (palette.guide) {
    ctx.strokeStyle = palette.guide;
    ctx.lineWidth = 1;
    const inset = cell * 0.1;
    ctx.beginPath();
    for (const row of PRACTICE_ROWS) {
      if (row >= totalRows) continue;
      for (let c = 0; c < cols; c++) {
        ctx.rect(c * cell + inset, row * cell + inset, cell - 2 * inset, cell - 2 * inset);
      }
    }
    ctx.stroke();
  }

  ctx.fillStyle = palette.model;
  ctx.font = `${Math.round(cell * 0.72)}px ${SHEET_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  target.cells.forEach((ch, c) => {
    if (ch !== " ") ctx.fillText(ch, (c + 0.5) * cell, cell * 0.54);
  });
}

/** 원고지: 칸 테두리, 연습 줄 가이드, 본보기 글씨, 자리 점수 테두리, AI 글자 배지. */
export function drawGuide(
  ctx: CanvasRenderingContext2D,
  target: HandwritingTarget,
  cell: number,
  result: HandwritingResult | null,
  check: LetterSummary | null = null,
  palette: SheetPalette = SCREEN_PALETTE,
): void {
  const cols = target.cells.length;
  const w = cols * cell;
  const h = SHEET_ROWS * cell;
  ctx.clearRect(0, 0, w, h);
  if (palette.background) {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, w, h);
  }

  drawGridAndModel(ctx, target, cell, SHEET_ROWS, palette);

  for (const c of result?.cells ?? []) {
    ctx.strokeStyle = frameColor(c.placement);
    ctx.lineWidth = 4;
    ctx.strokeRect(c.col * cell + 2, c.row * cell + 2, cell - 4, cell - 4);
  }

  // AI 글자 확인 배지: 쓴 칸 오른쪽 위에 ✓(초록) 또는 ✗(분홍)
  if (check) {
    const r = Math.max(8, Math.round(cell * 0.14));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(r * 1.45)}px sans-serif`;
    for (const c of check.cells) {
      const cx = (c.col + 1) * cell - r - 5;
      const cy = c.row * cell + r + 5;
      ctx.fillStyle = c.ok ? FRAME_COLORS.good : FRAME_COLORS.miss;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1A0A2E";
      ctx.fillText(c.ok ? "✓" : "✗", cx, cy + 0.5);
    }
  }
}

/** 본보기 1줄 + 쓴 연습 줄(1~2줄)을 흰 종이 PNG로 뽑는다. */
export function renderPaper(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
  cell: number,
): string | null {
  const cols = target.cells.length;
  const totalRows = 1 + rows.length;
  const width = cols * cell + PAPER_PAD * 2;
  const height = totalRows * cell + PAPER_PAD * 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = PAPER_PALETTE.background ?? "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(PAPER_PAD, PAPER_PAD);
  drawGridAndModel(ctx, target, cell, totalRows, PAPER_PALETTE);

  // 연습 줄 영역에만 획을 그린다 — 2번 줄만 보낼 때 1번 줄의 작은 점이 본보기를 덮지 않는다
  ctx.beginPath();
  ctx.rect(-PAPER_PAD, cell, width, rows.length * cell + PAPER_PAD);
  ctx.clip();
  if (rows.length === 1 && rows[0] === 2) {
    ctx.translate(0, -cell);
  }
  for (const s of strokes) {
    drawStroke(ctx, s, cell, PAPER_PALETTE.ink);
  }
  ctx.restore();

  return canvas.toDataURL("image/png");
}

/** AI 글자 확인용 96px 종이 PNG. */
export function renderCheckPng(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
): string | null {
  const png = renderPaper(target, strokes, rows, CHECK_CELL_PX);
  return png && png.length <= PNG_MAX_CHARS ? png : null;
}

/** 앨범 저장용 160px 종이 PNG. 용량이 크면 112px로 한 번 줄여 보고, 그래도 넘치면 null. */
export function renderAlbumPng(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
): string | null {
  const primary = renderPaper(target, strokes, rows, ALBUM_CELL_PRIMARY);
  if (primary && primary.length <= PNG_MAX_CHARS) return primary;
  const fallback = renderPaper(target, strokes, rows, ALBUM_CELL_FALLBACK);
  if (fallback && fallback.length <= PNG_MAX_CHARS) return fallback;
  return null;
}
```

- [ ] **Step 2: Update `src/components/WritingSheet.tsx` to use `handwriting-art` and accept `check`**

Replace the local `INK/GRID/GUIDE/MODEL`, `drawStroke`, and `drawGuide` in `WritingSheet.tsx` with imports from `./handwriting-art`, add `check?: LetterSummary | null` to `WritingSheetProps`, and pass `check` into `drawGuide` (and add `check` to the guide `useEffect` dependency list).

- [ ] **Step 3: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/components/handwriting-art.ts src/components/WritingSheet.tsx | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 4: Commit**

```bash
git add src/components/handwriting-art.ts src/components/WritingSheet.tsx
git commit -m "refactor(handwriting): extract sheet drawing and add paper renderer and letter badges"
```

---

### Task 6: AI Letter Check Route (`src/app/api/handwriting/check/route.ts`)

**Files:**
- Create: `src/app/api/handwriting/check/route.ts`

- [ ] **Step 1: Create `src/app/api/handwriting/check/route.ts`**

```ts
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  type D1Database,
} from "@/lib/api-guards";
import { HANDWRITING_AI_ENABLED } from "@/lib/feature-flags";
import { normalizeTarget } from "@/lib/handwriting";
import {
  CHECK_DAILY_CAP,
  CHECK_IP_LIMIT,
  CHECK_IP_WINDOW_MS,
  CHECK_MODEL,
  CHECK_TIMEOUT_MS,
  PNG_MAX_CHARS,
  buildCheckInput,
  isPngDataUrl,
  readCheckResult,
  validatePracticeRows,
} from "@/lib/handwriting-ai";

// 글씨 연습 AI 글자 확인 — 종이 PNG를 Workers AI(Gemma 4)에 보내고
// 칸별 글자 일치 여부(ok/wrong/empty)만 돌려준다. 점수·별은 건드리지 않는다.

export const dynamic = "force-dynamic";

interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

class TimeoutError extends Error {
  constructor() {
    super("AI check timed out");
  }
}

const hits = new Map<string, number[]>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return Promise.reject(new TimeoutError());
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function POST(request: Request) {
  if (!HANDWRITING_AI_ENABLED) {
    return Response.json({ error: "Not Found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return Response.json({ error: "invalid JSON body" }, { status: 400 });
    }
    body = raw as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const target = typeof body.text === "string" ? normalizeTarget(body.text) : null;
  const rows = validatePracticeRows(body.rows);
  const png = isPngDataUrl(body.png, PNG_MAX_CHARS) ? body.png : null;
  if (!target || !rows || !png) {
    return Response.json({ error: "invalid text, rows, or png" }, { status: 400 });
  }

  let ai: AiBinding | null = null;
  let db: D1Database | null = null;
  try {
    const { env } = await getCloudflareContext();
    const e = env as Record<string, unknown>;
    ai = (e.AI as AiBinding | undefined) ?? null;
    db = (e.DB as D1Database | undefined) ?? null;
  } catch {
    // no Cloudflare context — handled below
  }
  if (!ai) {
    return Response.json({ error: "AI 바인딩(AI)이 이 환경에 없습니다" }, { status: 503 });
  }

  if (!slidingWindow(hits, clientIp(request), CHECK_IP_LIMIT, CHECK_IP_WINDOW_MS)) {
    return Response.json(
      { error: "잠시 많이 확인했어요! 조금 뒤에 다시 해보세요.", reason: "ip" },
      { status: 429 },
    );
  }

  if (db) {
    let underCap: boolean;
    try {
      underCap = await bumpDaily(db, "ai", CHECK_DAILY_CAP);
    } catch {
      underCap = true; // 기록에 실패해도 아이의 요청은 막지 않는다
    }
    if (!underCap) {
      return Response.json(
        { error: "오늘 AI 확인을 다 썼어요. 내일 다시 확인할 수 있어요.", reason: "day" },
        { status: 429 },
      );
    }
  }

  const input = buildCheckInput(target.text, rows, png);
  const deadline = Date.now() + CHECK_TIMEOUT_MS;
  let unusable = 0;

  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return Response.json({ error: "AI 응답이 늦어지고 있어요" }, { status: 503 });
    }
    try {
      const raw = await withTimeout(ai.run(CHECK_MODEL, input), remaining);
      const cells = readCheckResult(raw, target.cells.length, rows);
      if (cells) return Response.json({ cells });
      unusable += 1;
      if (attempt === 1) {
        return Response.json({ error: "AI 응답을 읽지 못했어요" }, { status: 502 });
      }
    } catch (err) {
      if (err instanceof TimeoutError) {
        return Response.json({ error: "AI 응답이 늦어지고 있어요" }, { status: 503 });
      }
      const code = (err as { code?: unknown }).code;
      if (code === 3036) {
        return Response.json(
          { error: "오늘 AI 할당량을 다 썼어요. 내일 다시 확인할 수 있어요.", reason: "day" },
          { status: 429 },
        );
      }
      if (code === 3040 && attempt === 0 && deadline - Date.now() > 0) {
        continue;
      }
      return Response.json({ error: "AI 선생님이 지금 쉬고 있어요" }, { status: 503 });
    }
  }

  return Response.json(
    { error: unusable > 0 ? "AI 응답을 읽지 못했어요" : "AI 선생님이 지금 쉬고 있어요" },
    { status: unusable > 0 ? 502 : 503 },
  );
}
```

- [ ] **Step 2: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/app/api/handwriting/check/route.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 3: Smoke-test validation against the running dev server**

Run:
```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/handwriting/check -H 'content-type: application/json' -d '{"text":"","rows":[1],"png":"bad"}'
```
Expected: `400`.

- [ ] **Step 4: Commit**

```bash
git add src/app/api/handwriting/check/route.ts
git commit -m "feat(handwriting): add POST /api/handwriting/check route"
```

---

### Task 7: Writing Album Routes (`src/app/api/handwriting/album/route.ts`, `src/app/api/handwriting/album/image/route.ts`)

**Files:**
- Create: `src/app/api/handwriting/album/route.ts`
- Create: `src/app/api/handwriting/album/image/route.ts`

- [ ] **Step 1: Create `src/app/api/handwriting/album/route.ts`**

```ts
import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  type D1Database,
} from "@/lib/api-guards";
import {
  ALBUM_DAILY_CAP,
  ALBUM_IP_LIMIT,
  ALBUM_IP_WINDOW_MS,
  ALBUM_LIST_LIMIT,
  ALBUM_MAX_ROWS,
  HANDWRITING_ALBUM_SQL,
  isGalleryId,
  validateAlbumEntry,
} from "@/lib/handwriting-album";

export const dynamic = "force-dynamic";

const hits = new Map<string, number[]>();

interface AlbumRow {
  text: string;
  total: number;
  stars: number;
  letters: string | null;
  updated: string;
}

async function getDb(): Promise<D1Database | null> {
  try {
    const { env } = await getCloudflareContext();
    return ((env as Record<string, unknown>).DB as D1Database | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const gallery = request.nextUrl.searchParams.get("gallery");
  if (!isGalleryId(gallery)) {
    return Response.json({ error: "invalid gallery" }, { status: 400 });
  }
  const db = await getDb();
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }
  await db.prepare(HANDWRITING_ALBUM_SQL).run();
  const { results } = await db
    .prepare(
      `SELECT text, total, stars, letters, updated
       FROM handwriting_album
       WHERE gallery = ?
       ORDER BY updated DESC
       LIMIT ?`,
    )
    .bind(gallery, ALBUM_LIST_LIMIT)
    .all<AlbumRow>();
  return Response.json({ items: results });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const validated = validateAlbumEntry(body);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const db = await getDb();
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }

  if (!slidingWindow(hits, clientIp(request), ALBUM_IP_LIMIT, ALBUM_IP_WINDOW_MS)) {
    return Response.json(
      { error: "잠시 저장을 많이 했어요. 조금 뒤에 다시 해보세요." },
      { status: 429 },
    );
  }

  let underCap: boolean;
  try {
    underCap = await bumpDaily(db, "album", ALBUM_DAILY_CAP);
  } catch {
    underCap = true; // 기록에 실패해도 저장은 막지 않는다
  }
  if (!underCap) {
    return Response.json({ error: "오늘 앨범 저장 한도를 다 썼어요." }, { status: 429 });
  }

  const { gallery, text, total, stars, letters, pngBytes } = validated.entry;
  await db.prepare(HANDWRITING_ALBUM_SQL).run();

  const cap = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM handwriting_album) AS total_rows,
         EXISTS(SELECT 1 FROM handwriting_album WHERE gallery = ? AND text = ?) AS present`,
    )
    .bind(gallery, text)
    .first<{ total_rows: number; present: number }>();

  if ((cap?.total_rows ?? 0) >= ALBUM_MAX_ROWS && !cap?.present) {
    return Response.json({ error: "앨범 저장 공간이 가득 찼어요." }, { status: 429 });
  }

  const updated = new Date().toISOString();
  const res = await db
    .prepare(
      `INSERT INTO handwriting_album (gallery, text, total, stars, letters, png, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(gallery, text) DO UPDATE SET
         total = excluded.total,
         stars = excluded.stars,
         letters = COALESCE(excluded.letters, handwriting_album.letters),
         png = excluded.png,
         updated = excluded.updated
       WHERE excluded.total >= handwriting_album.total`,
    )
    .bind(gallery, text, total, stars, letters, pngBytes, updated)
    .run();

  if ((res.meta?.changes ?? 0) > 0) {
    return Response.json({ saved: true });
  }
  return Response.json({ saved: false, reason: "not-better" });
}
```

- [ ] **Step 2: Create `src/app/api/handwriting/album/image/route.ts`**

```ts
import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@/lib/api-guards";
import { normalizeTarget } from "@/lib/handwriting";
import {
  HANDWRITING_ALBUM_SQL,
  isGalleryId,
  toPngBytes,
} from "@/lib/handwriting-album";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gallery = request.nextUrl.searchParams.get("gallery");
  const rawText = request.nextUrl.searchParams.get("text");
  const target = typeof rawText === "string" ? normalizeTarget(rawText) : null;
  if (!isGalleryId(gallery) || !target) {
    return Response.json({ error: "invalid parameters" }, { status: 400 });
  }

  let db: D1Database | null = null;
  try {
    const { env } = await getCloudflareContext();
    db = ((env as Record<string, unknown>).DB as D1Database | undefined) ?? null;
  } catch {
    db = null;
  }
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }

  await db.prepare(HANDWRITING_ALBUM_SQL).run();
  const row = await db
    .prepare("SELECT png FROM handwriting_album WHERE gallery = ? AND text = ? LIMIT 1")
    .bind(gallery, target.text)
    .first<{ png: unknown }>();

  const bytes = toPngBytes(row?.png);
  if (!bytes) {
    return new Response("Not Found", { status: 404 });
  }
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
```

- [ ] **Step 3: Type-check, lint, and smoke-test album round-trip on local dev server**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/app/api/handwriting/album/route.ts src/app/api/handwriting/album/image/route.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Then curl-test POST (80 pts → `saved: true`), POST lower (70 pts → `saved: false, reason: "not-better"`), POST higher (90 pts → `saved: true`), GET list, and GET image (`200`, `image/png`, PNG header bytes) with a test UUID.

- [ ] **Step 4: Commit**

```bash
git add src/app/api/handwriting/album/route.ts src/app/api/handwriting/album/image/route.ts
git commit -m "feat(handwriting): add D1 album list, save, and image API routes"
```

---

### Task 8: Result Card Component (`src/components/ScoreCard.tsx`)

**Files:**
- Create: `src/components/ScoreCard.tsx`

- [ ] **Step 1: Create `src/components/ScoreCard.tsx`**

```tsx
"use client";

import {
  FRAME_COLORS,
  frameColor,
  type Criteria,
  type HandwritingResult,
} from "@/lib/handwriting";
import type { LetterSummary } from "@/lib/handwriting-ai";

const ACCENT = "#F9C74F";
const STARS: Record<1 | 2 | 3, string> = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };
const CHEER: Record<1 | 2 | 3, string> = { 1: "다시 해볼까?", 2: "좋아요!", 3: "멋져요!" };
const CRITERIA: Array<{ key: keyof Criteria; label: string }> = [
  { key: "thickness", label: "✏️ 굵기" },
  { key: "levelness", label: "📏 수평" },
  { key: "straightness", label: "📐 직선" },
  { key: "placement", label: "🏠 자리" },
];

export type LetterCheckState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "done"; summary: LetterSummary }
  | { status: "failed" }
  | { status: "offline" }
  | { status: "quota" };

export type AlbumSaveNotice =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "too-large" }
  | { status: "failed" };

interface ScoreCardProps {
  result: HandwritingResult;
  bestStars?: 1 | 2 | 3;
  isNewBest: boolean;
  aiEnabled: boolean;
  letterCheck: LetterCheckState;
  onRetryCheck: () => void;
  albumNotice: AlbumSaveNotice;
}

export default function ScoreCard({
  result,
  bestStars,
  isNewBest,
  aiEnabled,
  letterCheck,
  onRetryCheck,
  albumNotice,
}: ScoreCardProps) {
  const showLetters = aiEnabled && letterCheck.status !== "idle";

  return (
    <section
      className="mt-6 rounded-3xl border-2 bg-white/5 p-6"
      style={{ borderColor: `${ACCENT}50` }}
    >
      <p
        className="text-center text-2xl font-black"
        style={{ fontFamily: "'Fredoka', cursive" }}
      >
        {STARS[result.stars]} {CHEER[result.stars]}
      </p>
      <p className="mt-1 flex flex-wrap items-center justify-center gap-2 text-center text-sm font-bold text-white/70">
        <span>
          {result.total}점{bestStars ? ` · 내 최고 ${STARS[bestStars]}` : ""}
        </span>
        {isNewBest && (
          <span
            className="rounded-full border px-2.5 py-0.5 text-xs font-black"
            style={{ borderColor: ACCENT, background: `${ACCENT}20`, color: ACCENT }}
          >
            🏆 최고 점수!
          </span>
        )}
      </p>

      <ul className="mt-4 space-y-2">
        {CRITERIA.map(({ key, label }) => {
          const value = result.criteria[key];
          return (
            <li key={key} className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-sm font-bold">{label}</span>
              {value === null ? (
                <span className="text-xs font-bold text-white/60">
                  🖊 Apple Pencil이 필요해요
                </span>
              ) : (
                <>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/40">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${value}%`, background: frameColor(value) }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-sm">{value}</span>
                </>
              )}
            </li>
          );
        })}

        {showLetters && (
          <li className="border-t border-white/10 pt-2">
            <div className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-sm font-bold">🔤 글자</span>
              {letterCheck.status === "checking" && (
                <span className="text-xs font-bold text-white/70">
                  AI 선생님이 글자를 살펴보고 있어요…
                </span>
              )}
              {letterCheck.status === "done" && (
                <>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/40">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${
                          letterCheck.summary.total > 0
                            ? Math.round(
                                (letterCheck.summary.ok / letterCheck.summary.total) * 100,
                              )
                            : 0
                        }%`,
                        background:
                          letterCheck.summary.ok === letterCheck.summary.total
                            ? FRAME_COLORS.good
                            : letterCheck.summary.ok > 0
                              ? FRAME_COLORS.check
                              : FRAME_COLORS.miss,
                      }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-sm">
                    {letterCheck.summary.ok}/{letterCheck.summary.total}
                  </span>
                </>
              )}
              {letterCheck.status === "offline" && (
                <span className="text-xs font-bold text-white/70">
                  오프라인이라 글자를 확인할 수 없어요
                </span>
              )}
              {letterCheck.status === "quota" && (
                <span className="text-xs font-bold text-white/70">
                  내일 다시 확인할 수 있어요.
                </span>
              )}
              {letterCheck.status === "failed" && (
                <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white/70">
                    AI 선생님이 지금 쉬고 있어요. 형태 점수는 그대로예요.
                  </span>
                  <button
                    type="button"
                    onClick={onRetryCheck}
                    className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white transition hover:border-[#F9C74F] cursor-pointer"
                  >
                    다시 확인
                  </button>
                </div>
              )}
            </div>
            {letterCheck.status === "done" && (
              <p className="mt-1.5 pl-23 text-xs font-bold text-white/80">
                {letterCheck.summary.ok === letterCheck.summary.total
                  ? "글자도 모두 바르게 써졌어요! 🔤"
                  : "✗ 칸은 본보기와 달라요. 다시 써보세요."}
              </p>
            )}
          </li>
        )}
      </ul>

      <p
        className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-center text-sm font-bold"
        style={{ color: ACCENT }}
      >
        {result.tip}
      </p>

      {albumNotice.status === "saved" && (
        <p className="mt-3 text-center text-xs font-bold text-[#6BCB77]">
          🖼 앨범에 남겼어요
        </p>
      )}
      {albumNotice.status === "too-large" && (
        <p className="mt-3 text-center text-xs font-bold text-[#FFB3C9]">
          그림이 너무 커서 앨범에 남기지 못했어요
        </p>
      )}
      {albumNotice.status === "failed" && (
        <p className="mt-3 text-center text-xs font-bold text-[#FFB3C9]">
          앨범에 저장하지 못했어요
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 2: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/components/ScoreCard.tsx | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 3: Commit**

```bash
git add src/components/ScoreCard.tsx
git commit -m "feat(handwriting): add ScoreCard component with letter check and album status"
```

---

### Task 9: Album Panel Component (`src/components/AlbumPanel.tsx`)

**Files:**
- Create: `src/components/AlbumPanel.tsx`

- [ ] **Step 1: Create `src/components/AlbumPanel.tsx`**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { formatAlbumDate } from "@/lib/handwriting-album";

const ACCENT = "#F9C74F";
const STARS: Record<number, string> = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };

export interface AlbumItem {
  text: string;
  total: number;
  stars: number;
  letters: string | null;
  updated: string;
}

interface AlbumPanelProps {
  gallery: string | null;
  refreshKey: number;
  onClose: () => void;
}

interface FetchState {
  key: string;
  items: AlbumItem[];
  error: boolean;
}

export default function AlbumPanel({ gallery, refreshKey, onClose }: AlbumPanelProps) {
  const [retryCount, setRetryCount] = useState(0);
  const fetchKey = gallery ? `${gallery}:${refreshKey}:${retryCount}` : "";
  const [state, setState] = useState<FetchState>({ key: "", items: [], error: false });
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!gallery) return;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/handwriting/album?gallery=${encodeURIComponent(gallery)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("failed"))))
      .then((data: { items?: AlbumItem[] }) => {
        if (!cancelled) {
          setState({
            key: fetchKey,
            items: Array.isArray(data.items) ? data.items : [],
            error: false,
          });
        }
      })
      .catch(() => {
        if (!cancelled && !controller.signal.aborted) {
          setState({ key: fetchKey, items: [], error: true });
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [gallery, fetchKey]);

  const loading = Boolean(gallery) && state.key !== fetchKey;
  const items = gallery && state.key === fetchKey ? state.items : [];
  const error = Boolean(gallery) && state.key === fetchKey && state.error;

  async function copyLink() {
    if (!gallery) return;
    const url = `${window.location.origin}/handwriting?g=${gallery}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // 클립보드 권한이 없으면 조용히 둔다
    }
  }

  return (
    <section
      aria-label="내 글씨 앨범"
      className="mt-5 rounded-3xl border-2 bg-white/5 p-5"
      style={{ borderColor: `${ACCENT}50` }}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-lg font-black" style={{ color: ACCENT }}>
          🖼 내 글씨 앨범
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-bold text-white/70 transition hover:border-[#F9C74F] hover:text-white cursor-pointer"
        >
          닫기 ✕
        </button>
      </div>

      {!gallery ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          아직 앨범이 없어요. ⭐⭐ 이상을 받으면 글씨가 남아요.
        </p>
      ) : loading ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          앨범을 불러오고 있어요…
        </p>
      ) : error ? (
        <div className="py-6 text-center">
          <p className="text-sm font-bold text-[#FFB3C9]">앨범을 불러오지 못했어요.</p>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="mt-3 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-bold text-white transition hover:border-[#F9C74F] cursor-pointer"
          >
            다시 불러오기
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          아직 앨범이 없어요. ⭐⭐ 이상을 받으면 글씨가 남아요.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {items.map((item) => {
            const imageUrl = `/api/handwriting/album/image?gallery=${encodeURIComponent(
              gallery,
            )}&text=${encodeURIComponent(item.text)}&v=${encodeURIComponent(item.updated)}`;
            return (
              <a
                key={item.text}
                href={imageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block overflow-hidden rounded-2xl border border-white/15 bg-black/30 p-3 transition hover:border-[#F9C74F]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt={`${item.text} 글씨 (${item.total}점)`}
                  loading="lazy"
                  className="h-32 w-full rounded-xl bg-white object-contain"
                />
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <p className="truncate text-base font-black text-white">{item.text}</p>
                  <span className="shrink-0 text-xs font-bold text-white/50">
                    {formatAlbumDate(item.updated)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold text-white/80">
                  <span>
                    {STARS[item.stars] ?? "⭐"} {item.total}점
                  </span>
                  {item.letters && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px]">
                      🔤 {item.letters}
                    </span>
                  )}
                </div>
              </a>
            );
          })}
        </div>
      )}

      {gallery && (
        <div className="mt-4 flex justify-end border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={copyLink}
            className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-bold text-white/90 transition hover:border-[#F9C74F] cursor-pointer"
          >
            {copied ? "복사했어요" : "🔗 앨범 링크 복사"}
          </button>
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 2: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/components/AlbumPanel.tsx | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: tsc exits 0, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 3: Commit**

```bash
git add src/components/AlbumPanel.tsx
git commit -m "feat(handwriting): add AlbumPanel component with lazy cards and link copy"
```

---

### Task 10: Wire Page Flow (`src/app/handwriting/page.tsx`)

**Files:**
- Modify: `src/app/handwriting/page.tsx`

- [ ] **Step 1: Update `src/app/handwriting/page.tsx`**

Implement:
- `bestTotal: Record<string, number>` in `Saved` (`gino-handwriting`).
- Separate external store for `GALLERY_KEY = "gino-handwriting-gallery"` (with `ensureGallery()` generating `crypto.randomUUID()` on first save, and `adoptGallery(id)` on `?g=<uuid>` mount that strips `g` from the URL via `history.replaceState` and signals the album panel to open).
- `ScoreCard` and `AlbumPanel` replacing the inline result markup; `🖼 내 글씨 앨범` button next to `✅ 채점 받기`.
- Sequence number (`checkSeqRef`) + 30 s device abort timeout (`CLIENT_CHECK_TIMEOUT_MS = 30_000`) + same-ink re-grade reuse/retry + uncancelled album save on word change + offline guard.
- Keep line count ≤ 457 lines.

- [ ] **Step 2: Run full test suite, type-check, and lint**

Run:
```bash
npm test && npx tsc --noEmit -p tsconfig.json
wc -l src/app/handwriting/page.tsx
npx eslint -f json src/app/handwriting/page.tsx src/components/ScoreCard.tsx src/components/AlbumPanel.tsx src/components/WritingSheet.tsx src/components/handwriting-art.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all tests pass, tsc exits 0, `page.tsx` ≤ 457 lines, `{ errors: 0, warnings: 0 }`.

- [ ] **Step 3: Commit**

```bash
git add src/app/handwriting/page.tsx
git commit -m "feat(handwriting): wire AI letter check and best-score album into practice page"
```

---

### Task 11: End-to-End Verification (Routes, Live AI, Album, Browser, Build)

**Files:** none modified (verification + any bug fixes discovered).

- [ ] **Step 1: Verify API routes against the dev server**
  - Invalid body on `POST /api/handwriting/check` → 400.
  - Temporarily verify `HANDWRITING_AI_ENABLED = false` behavior (via unit test or route check) — confirm route checks flag BEFORE reading body (even malformed body gets 404 when flag is false).
  - Well-formed body with synthetic paper PNG on `POST /api/handwriting/check` → 200 with `{ cells }` (1 entry per cell).
  - `POST /api/handwriting/album` → 400 invalid, 200 `{ saved: true }` for 75, 200 `{ saved: false, reason: "not-better" }` for 70, 200 `{ saved: true }` for 88; `GET /api/handwriting/album` returns item with 88; `GET /api/handwriting/album/image` returns 200 `image/png` starting with PNG magic bytes, 404 for unknown text.

- [ ] **Step 2: Verify in isolated Playwright browser tab**
  - Open isolated tab `http://localhost:3000/handwriting`.
  - Test `🔤 글자` row states (checking, all ok, some wrong, failed with `다시 확인` button, quota/offline via `page.route` interception).
  - Test live Workers AI calls:
    1. Synthetic strokes forming "꽃씨" → accepted (`2/2`, green ✓ badges on sheet, `글자도 모두 바르게 써졌어요! 🔤`).
    2. Wrong word in "꽃씨" cells (e.g. drawing "가나" or scribbles) → marked wrong (pink ✗ badge, `✗ 칸은 본보기와 달라요. 다시 써보세요.`).
  - Test album lifecycle:
    1. New best ≥ 65 → `🏆 최고 점수!` + `🖼 앨범에 남겼어요`.
    2. Lower score does not replace the album entry (`saved: false`, no notice).
    3. Higher score replaces it.
    4. Open `🖼 내 글씨 앨범` → lists item, image loads with `naturalWidth > 0`.
    5. Copy album link → open `/handwriting?g=<uuid>` in a second isolated context (fresh localStorage) → `?g=` removed from URL, album opens with the same picture.
  - Close all isolated tabs when done.

- [ ] **Step 3: Production build & server check**
  - `npm test`
  - `npx tsc --noEmit -p tsconfig.json`
  - `npm run build`
  - Quick `next start` smoke check (HTTP 200 on `/handwriting`, `/gino`)
  - Security review: manual differential review of `git diff origin/main..HEAD` + `npm audit` (since Mimosa MCP scan tools are not exposed).
  - Do NOT push; report all findings (including Mimosa `scanner_no_output` notices, pre-existing Next.js advisory, and iPad-only checks still owed) and ask "push할까요?".
