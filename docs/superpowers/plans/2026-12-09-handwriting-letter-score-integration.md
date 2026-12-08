# Handwriting: Letter Accuracy Score & Album Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fold AI letter verification (`ok / total`) into the final handwriting score (`Math.round(formTotal * (ok / total))`), hold best-score recording and album saving until AI confirms the letters, show a provisional form-only score on AI failure/offline, and reject unverified or sub-65 album writes at the server boundary.

**Architecture:** Add pure `combineScore` and `effectiveTip` helpers in `src/lib/handwriting-ai.ts`, tighten `validateAlbumEntry` in `src/lib/handwriting-album.ts` (minimum total 65; optional `requireLetters` flag enforced by `POST /api/handwriting/album` when `HANDWRITING_AI_ENABLED` is true), update `ScoreCard` to display checking / verified / provisional / AI-off states distinctly, and defer `recordGradeBest` + `postAlbumEntry` in `src/app/handwriting/page.tsx` until AI check succeeds (preserving synchronous album PNG capture at grade time).

**Tech Stack:** Next.js 16.2.2 App Router, React 19.2.4, TypeScript (strict), Tailwind CSS v4, `@opennextjs/cloudflare` (Workers AI + D1), `node:test` + `tsx`.

## Global Constraints

- Run `npx tsc --noEmit -p tsconfig.json` after every task (`npm test` strips types via `tsx`).
- Lint only touched files (`npx eslint -f json <files>`).
- Edit `src/` ONLY via Write/Edit tools; no `Math.random`, `.exec(`, `eval`, or interpolated SQL.
- Keep `src/app/handwriting/page.tsx` ≤ 457 lines.
- Do NOT push unless Dave explicitly asks.

---

### Task 1: Pure `combineScore` and `effectiveTip` (`src/lib/handwriting-ai.ts`)

**Files:**
- Modify: `src/lib/handwriting-ai.ts`
- Modify: `src/lib/handwriting-ai.test.ts`

**Interfaces:**
- Consumes: `PRAISE`, `starsFor` from `./handwriting`; `LetterSummary` from `./handwriting-ai`.
- Produces:
  - `WRONG_LETTER_TIP = "본보기 글자와 같은 모양으로 써보세요 ✏️"`
  - `combineScore(formTotal: number, summary: LetterSummary): { total: number; stars: 1 | 2 | 3 }`
  - `effectiveTip(formTip: string, summary: LetterSummary | null): string`

- [ ] **Step 1: Write failing tests in `src/lib/handwriting-ai.test.ts`**

```ts
test("combineScore: scales form total by letter accuracy and recomputes stars", () => {
  const mk = (ok: number, total: number) => ({ ok, total, cells: [] });
  assert.deepEqual(combineScore(90, mk(2, 2)), { total: 90, stars: 3 });
  assert.deepEqual(combineScore(90, mk(1, 2)), { total: 45, stars: 1 });
  assert.deepEqual(combineScore(100, mk(0, 2)), { total: 0, stars: 1 });
  assert.deepEqual(combineScore(92, mk(8, 9)), { total: 82, stars: 2 });
  assert.deepEqual(combineScore(90, mk(0, 0)), { total: 0, stars: 1 });
});

test("effectiveTip: never praises wrong letters and falls back to form tip otherwise", () => {
  const mk = (ok: number, total: number) => ({ ok, total, cells: [] });
  assert.equal(effectiveTip(PRAISE, mk(2, 2)), PRAISE);
  assert.equal(effectiveTip(PRAISE, mk(1, 2)), WRONG_LETTER_TIP);
  assert.equal(effectiveTip("가로획은 수평으로", mk(0, 2)), WRONG_LETTER_TIP);
  assert.equal(effectiveTip("가로획은 수평으로", mk(8, 9)), "가로획은 수평으로");
  assert.equal(effectiveTip(PRAISE, null), PRAISE);
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `node --test --import tsx src/lib/handwriting-ai.test.ts`
Expected: FAIL (`combineScore is not a function`).

- [ ] **Step 3: Implement `WRONG_LETTER_TIP`, `combineScore`, and `effectiveTip` in `src/lib/handwriting-ai.ts`**

```ts
import { PRAISE, starsFor } from "./handwriting";

export const WRONG_LETTER_TIP = "본보기 글자와 같은 모양으로 써보세요 ✏️";

/** 형태 총점에 글자 정답률(ok/total)을 곱해 최종 점수와 별을 정한다. */
export function combineScore(
  formTotal: number,
  summary: LetterSummary,
): { total: number; stars: 1 | 2 | 3 } {
  if (summary.total <= 0) return { total: 0, stars: 1 };
  const total = Math.round(formTotal * (summary.ok / summary.total));
  return { total, stars: starsFor(total) };
}

/** 글자가 틀렸는데 칭찬 문구가 뜨거나 한 글자도 못 맞혔으면 글자 안내로 바꾼다. */
export function effectiveTip(formTip: string, summary: LetterSummary | null): string {
  if (!summary || summary.ok === summary.total) return formTip;
  if (summary.ok === 0 || formTip === PRAISE) return WRONG_LETTER_TIP;
  return formTip;
}
```

- [ ] **Step 4: Run test, type-check, and lint**

Run:
```bash
node --test --import tsx src/lib/handwriting-ai.test.ts && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/handwriting-ai.ts src/lib/handwriting-ai.test.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all pass, 0 errors, 0 warnings.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting-ai.ts src/lib/handwriting-ai.test.ts
git commit -m "feat(handwriting): add combineScore and effectiveTip for AI letter accuracy"
```

---

### Task 2: Tighten Album Server Validation (`src/lib/handwriting-album.ts`, `src/app/api/handwriting/album/route.ts`)

**Files:**
- Modify: `src/lib/handwriting-album.ts`
- Modify: `src/lib/handwriting-album.test.ts`
- Modify: `src/app/api/handwriting/album/route.ts`

**Interfaces:**
- Produces: `validateAlbumEntry(body: unknown, opts?: { requireLetters?: boolean }): AlbumValidation`
  - Rejects `total < ALBUM_MIN_TOTAL` (65) or `> 100`.
  - When `opts?.requireLetters` is `true`, rejects `letters === null` and rejects `0/m` (requires at least 1 correct letter).
- Consumes: `HANDWRITING_AI_ENABLED` in `src/app/api/handwriting/album/route.ts`, passed as `{ requireLetters: HANDWRITING_AI_ENABLED }`.

- [ ] **Step 1: Update & add failing tests in `src/lib/handwriting-album.test.ts`**

Update the `total: 40` test to verify sub-65 scores are rejected, and add tests for `requireLetters: true` rejecting `letters: null` and `letters: "0/2"` while accepting `"2/2"` and allowing `letters: null` when `requireLetters: false`.

- [ ] **Step 2: Run test to verify RED**

Run: `node --test --import tsx src/lib/handwriting-album.test.ts`
Expected: FAIL (`total: 40` currently accepted, `requireLetters` ignored).

- [ ] **Step 3: Update `validateAlbumEntry` in `src/lib/handwriting-album.ts` and wire `requireLetters: HANDWRITING_AI_ENABLED` in `src/app/api/handwriting/album/route.ts`**

- [ ] **Step 4: Run tests, type-check, and lint**

Run:
```bash
node --test --import tsx src/lib/handwriting-album.test.ts && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/lib/handwriting-album.ts src/lib/handwriting-album.test.ts src/app/api/handwriting/album/route.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: all pass, 0 errors, 0 warnings.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting-album.ts src/lib/handwriting-album.test.ts src/app/api/handwriting/album/route.ts
git commit -m "feat(handwriting): enforce minimum total and verified letters on album saves"
```

---

### Task 3: Update `ScoreCard` for Checking / Verified / Provisional / AI-Off States (`src/components/ScoreCard.tsx`)

**Files:**
- Modify: `src/components/ScoreCard.tsx`

- [ ] **Step 1: Update `ScoreCard.tsx`**
  - Derive display mode from `(aiEnabled, letterCheck)`:
    - `checking`: header `🔍 글자를 확인하고 있어요…`, sub-line `형태 {result.total}점{bestStars ? ... : ""}`, tip holds back `PRAISE` (`"잠깐만요, 글자 모양도 같이 보고 있어요 ✏️"`).
    - `done`: compute `{ total, stars } = combineScore(result.total, letterCheck.summary)`; show `{STARS[stars]} {CHEER[stars]}`, `{total}점`, breakdown `(형태 {result.total} × 글자 {ok}/{total})` when `ok < total`, `🏆 최고 점수!` when `isNewBest`, tip `effectiveTip(result.tip, letterCheck.summary)`.
    - `provisional` (`aiEnabled` and `failed | offline | quota`): show `{STARS[result.stars]} {CHEER[result.stars]}`, `형태 {result.total}점 (임시)`, caption `글자 확인이 끝나야 최고 기록과 앨범에 남아요`, failed row copy `AI 선생님이 지금 쉬고 있어요. 형태 점수만 임시로 보여드려요.` + `다시 확인` button.
    - `!aiEnabled`: form total/stars directly + `🏆 최고 점수!`.

- [ ] **Step 2: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/components/ScoreCard.tsx | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: tsc 0, eslint 0/0.

- [ ] **Step 3: Commit**

```bash
git add src/components/ScoreCard.tsx
git commit -m "feat(handwriting): display checking, verified, and provisional scores in ScoreCard"
```

---

### Task 4: Defer Best Record & Album Save Until AI Confirms Letters (`src/app/handwriting/page.tsx`)

**Files:**
- Modify: `src/app/handwriting/page.tsx`

- [ ] **Step 1: Update `grade()` and `runCheckAndSave()` in `src/app/handwriting/page.tsx`**
  - When `HANDWRITING_AI_ENABLED` is `true`:
    - `grade()` does NOT call `recordGradeBest` upfront; it captures `albumPng = renderAlbumPng(target, strokes, rows)` synchronously (if online and `r.total >= ALBUM_MIN_TOTAL` — since final score can never exceed `r.total`!), sets `result`, `isNewBest = false`, `albumNotice = idle`, and starts `runCheckAndSave`.
    - Inside `runCheckAndSave`, when `requestLetterCheck` returns `status: "done"`:
      - Compute `final = combineScore(snap.result.total, outcome.summary)`.
      - Read fresh `latest = parseSaved(readSavedRaw())` and call `const newBest = recordGradeBest(latest, snap.target.text, final.total, final.stars)`.
      - If `seq` matches: `setIsNewBest(newBest)` and `setLetterCheck(outcome)`.
      - Only if `newBest && final.total >= ALBUM_MIN_TOTAL`: post `snap.albumPng` with `total: final.total` and `letters: "${summary.ok}/${summary.total}"` (if `snap.albumPng === null`, show `too-large`).
    - When `requestLetterCheck` fails/quota or device is offline: do NOT call `recordGradeBest` and do NOT post to album; keep `snap.albumPng` in `gradeSnapRef` (or render it on retry if `grade` happened offline and user later retries online!) so tapping `다시 확인` / re-grading once online can verify, record best, and save!
  - When `HANDWRITING_AI_ENABLED` is `false`: immediately run `recordGradeBest` and post album if online, `newBest`, and `r.total >= ALBUM_MIN_TOTAL`.
  - Confirm `wc -l src/app/handwriting/page.tsx` stays ≤ 457.

- [ ] **Step 2: Run full test suite, type-check, lint, and line-count check**

Run:
```bash
wc -l src/app/handwriting/page.tsx && npm test && npx tsc --noEmit -p tsconfig.json
npx eslint -f json src/app/handwriting/page.tsx src/components/ScoreCard.tsx src/components/handwriting-store.ts | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const e=d.reduce((s,f)=>s+f.errorCount,0), w=d.reduce((s,f)=>s+f.warningCount,0); console.log({errors:e,warnings:w}); if(e||w) process.exit(1);'
```
Expected: `page.tsx` ≤ 457, all unit tests pass, tsc 0, eslint 0/0.

- [ ] **Step 3: Commit**

```bash
git add src/app/handwriting/page.tsx
git commit -m "feat(handwriting): gate best-score and album save on AI letter verification"
```

---

### Task 5: End-to-End Verification (Live AI, Browser, Build, Security)

- [ ] **Step 1: Verify server album gate via curl (`total < 65` → 400, `letters: null` → 400, `letters: "0/2"` → 400)**
- [ ] **Step 2: Verify in isolated Playwright tab**
  - Mocked AI failure (`503`): provisional header (`형태 ...점 (임시)`), caption `글자 확인이 끝나야 최고 기록과 앨범에 남아요`, `bestTotal` untouched, album not saved; click `다시 확인` → verified score recorded + saved.
  - Live Workers AI + local D1:
    1. Synthetic `꽃씨` (`2/2`, 90점) → verified 90점 ⭐⭐⭐, `🏆 최고 점수!`, saved to D1 album.
    2. Two `+` crosses (`0/2`, form 100점) → drops to **0점 ⭐** (`형태 100 × 글자 0/2`), tip is NOT praise, does NOT overwrite 90점 `꽃씨` in `bestTotal` or D1 album!
  - Close isolated tab.
- [ ] **Step 3: Run `npm test`, `npx tsc --noEmit`, `npm run build`, `next start` smoke check, manual diff security scan, and `npm audit`; report and ask "push할까요?" (do NOT push).**
