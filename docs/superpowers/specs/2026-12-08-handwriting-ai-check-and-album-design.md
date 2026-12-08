# Handwriting: AI letter check + writing album — Design

**Date:** 2026-12-08 (revised 2026-12-09: AI letter accuracy integrated into final score & album gate)
**Status:** Approved (Dave: "진행하자", 2026-12-08; revised scoring & album gate approved "응 진행해줘", 2026-12-09).
**Route:** extends `/handwriting` (see `2026-12-08-handwriting-design.md`).
Two new things on top of the form scoring that already exists:

1. **AI 글자 확인** — Cloudflare Workers AI looks at the sheet and says, per
   cell, whether the letter written there is the model letter, scaling the
   final score by letter accuracy (`Math.round(formTotal * (ok / total))`).
2. **글씨 앨범** — a verified new best score (`total >= 65`) is kept as a
   picture of the sheet, in D1, under a private gallery key, so it can be
   looked at later and on another device.

## Goal

Gino writes, taps `✅ 채점 받기`, and sees his four form criteria bars
instantly while AI checks whether the letters match the model. A few seconds
later, the sheet confirms the final score (`formTotal × ok / total`), stars,
and per-cell ✓/✗ badges. His verified best writing of each word is kept as a
picture in an album that Dave can open from any device.

Wrong letters (such as `+` marks or scribbles that score high on line
straightness) can no longer earn high stars or overwrite a real word in the
album.

## Non-goals

- AI judging form criteria (굵기·수평·직선·자리). Pressure is not in an
  image, and the model's qualitative readings were not reliable.
- Reading a letter without showing the model (measured: fails).
- Explaining what is wrong with a letter ("ㅎ이 기울었어요").
- Deleting album entries, more than one picture per word, a password.
- Any leaderboard or sharing.

## What the model can do (measured 2026-12-08)

`@cf/google/gemma-4-26b-a4b-it`, thinking off, `temperature: 0`, strict JSON
schema, 20 calls, about 120 neurons.

| Mode | Result |
| --- | --- |
| Model row shown above the writing, target text stated, verdict per cell | 11/11 sheets, **38/39 cells** right. Caught `씨→시`, `나→니` (one stroke) and a missing 받침; told blank cells and a scribble from letters. |
| No model row, no target, "read each cell" | 3/8 sheets (`꽃씨→쑥리`, `호→초`, one Hanja). Not usable. |

- Cost and time: 2–8 s and 6–7 neurons for a 2–3 cell word, 12 for a 9-cell
  sentence. One call took 63 s.
- Bias: told the target, the model leans lenient. Its own reading of a cell
  echoes the target, so that field is never requested or shown. It once
  marked the correct cell next to a wrong one as wrong.
- These samples were font glyphs that were made to wobble. **Real pencil
  handwriting from a child has not been tried.** The prompt is expected to
  need tuning after Gino's first sessions; `HANDWRITING_AI_ENABLED` turns
  the whole thing off without touching the album.
- Cloudflare's data-usage page: inputs and outputs are not retained after
  the request and are not used for training.

## Flow

`✅ 채점 받기` when `HANDWRITING_AI_ENABLED` is `true`:

1. `scoreHandwriting` runs on the device. The four form criteria bars appear
   at once. While online, the top score header says `🔍 글자를 확인하고 있어요…`
   with `형태 {formTotal}점` (no stars, no `bestTotal` update, no album save
   yet), and the `🔤 글자` row says it is checking.
2. A paper image of the sheet is sent to `POST /api/handwriting/check` (the
   album PNG is also rendered synchronously at grade time so switching words
   mid-flight cannot lose a qualifying picture).
3. When the AI check succeeds:
   - `combineScore(formTotal, summary)` computes `finalTotal = Math.round(formTotal * (ok / total))`
     and `stars = starsFor(finalTotal)`.
   - `effectiveTip(formTip, summary)` replaces praise (or `ok === 0`) with
     `"본보기 글자와 같은 모양으로 써보세요 ✏️"` so wrong letters are never
     praised.
   - New best: `finalTotal` is higher than the latest stored `bestTotal[text]`
     (or there is none). The page records `best` / `bestTotal` and shows
     `🏆 최고 점수!`.
   - If `newBest` and `finalTotal ≥ ALBUM_MIN_TOTAL (65)`, the captured
     picture goes to `POST /api/handwriting/album` with `letters: "ok/total"`.
4. When the AI check fails, hits quota, or the device is offline:
   - The card falls back to showing the provisional form score (`형태 {formTotal}점 (임시)`)
     and stars with the note `글자 확인이 끝나야 최고 기록과 앨범에 남아요`.
   - `best` / `bestTotal` is NOT updated and nothing is saved to the album.
   - Tapping `다시 확인` (or grading the same ink again) retries the AI check;
     when it succeeds, step 3 runs and updates best/album normally.

When `HANDWRITING_AI_ENABLED` is `false`: form score, stars, `bestTotal`, and
album save (`≥ 65`) run immediately as a kill-switch fallback without AI.

Rules:

- Grading the same ink again reuses a finished letter result. A failed,
  quota-blocked, or offline one is tried again by `다시 확인` or by grading
  again. Any new stroke, undo, clear or word change discards it.
- A letter response that arrives after the ink or the word has changed is
  ignored for UI updates (sequence number), while `bestTotal` and album save
  still complete for the graded word if the AI succeeded and qualified.
- Offline: no letter check, no `bestTotal` update, no album save. Nothing is
  queued.

## Paper image

`renderPaper(target, strokes, rows, cell)` draws an offscreen canvas that
is independent of the on-screen sheet: white background, `#c8c8c8` grid,
model glyphs in `#151515` with the sheet's font at `0.72 × cell`, strokes
in `#151515` with the sheet's stroke geometry. `rows` are the practice rows
with at least one cell in `result.cells` (one or two), in order, under the
one model row. Points are in cell units, so any `cell` size renders the same
writing.

| Use | `cell` | Largest image (12 cells) |
| --- | --- | --- |
| Sent to the model | 96 px (the size used in the measurement) | 1168 × 304 |
| Kept in the album | 160 px, or 112 px when the first PNG is too large | 1936 × 496 |

A PNG is too large when its data URL is longer than `PNG_MAX_CHARS`
(400,000 — about 300 KB). If the second render is still too large the
picture is not saved and the page says so.

## AI letter check — `POST /api/handwriting/check`

**Request** `{ text, rows, png }`: `text` is the practice text (validated
with `normalizeTarget`), `rows` the practice rows in the image (one or two
entries, each 1 or 2, ascending, no repeats), `png` the paper image as a
`data:image/png;base64,…` URL no longer than `PNG_MAX_CHARS`.

**Model input** — the measurement's prompt, without the `read` field:

```
system  당신은 초등학생의 글씨를 살펴보는 조교입니다. 답은 요구된 JSON 형식으로만 합니다.
user    [text] + [image]

이미지는 글씨 연습 종이입니다. 맨 윗줄은 본보기 글자이고, 그 아래 N줄은 학생이 쓴
글씨입니다(학생 줄은 위부터 0번입니다). 칸은 왼쪽부터 0번입니다.
본보기: 「{text}」
연습 줄의 모든 칸에 대해, 그 칸에 학생이 쓴 글자가 본보기 글자와 같은 글자인지
판정하세요. verdict는 같은 글자이면 "ok", 다른 글자이거나 알아볼 수 없는 낙서이면
"wrong", 비어 있으면 "empty"입니다. 조금 삐뚤어져도 어떤 글자인지 알 수 있으면
ok입니다. 띄어쓰기 칸은 비어 있으므로 empty입니다.
```

The model numbers student rows from 0; the server maps them back to
practice rows. Options: `temperature: 0`, `max_completion_tokens: 96 +
40 × cells` (cells = columns × student rows), `response_format:
json_schema` (strict) with `{ cells: [{ r, i, verdict }] }`,
`chat_template_kwargs: { enable_thinking: false }`.

**Reading the answer** — `readCheckResult(raw, cols, rows)` accepts the
answer only when it holds exactly one entry for every cell of every student
row: no missing cell, no duplicate, nothing out of range, `verdict` in the
enum. Otherwise it is rejected.

**Retry** — one more identical call when the first throws a capacity error
(3040) or returns a rejected answer, as long as time is left before the
deadline. A quota error (3036) is not retried.

**Timeout** — the request as a whole is answered after 20 s
(`CHECK_TIMEOUT_MS`), whether the model is still working or on its retry.
The device gives up at 30 s.

**Response**

| Status | Body | When |
| --- | --- | --- |
| 200 | `{ cells: [{ row, col, verdict }] }` | one entry per cell, row then column order |
| 400 | `{ error }` | text, rows or png fails validation |
| 404 | `{ error: "Not Found" }` | `HANDWRITING_AI_ENABLED` is false |
| 429 | `{ error, reason: "ip" \| "day" }` | too many calls from this IP, or the day's cap |
| 502 | `{ error }` | two unusable answers in a row |
| 503 | `{ error }` | no AI binding, or the 20 s timeout |

**Limits** — 12 calls per IP per 10 minutes (isolate memory, a buffer);
`CHECK_DAILY_CAP = 600` per account per day (D1 counter, survives isolates),
about 4,200 neurons, under half of the free 10,000. A failed counter write
does not block a child's request.

**On the page** — `summarizeLetters(verdicts, written)` counts only the
cells in `result.cells`, the ones that have ink on the device: `ok` of
`total`. The AI's `empty` or a missing answer for such a cell counts as not
ok. The `🔤 글자` row shows a bar of width `ok / total` and the number
`ok/total`, then one line:

- all ok: `글자도 모두 바르게 써졌어요! 🔤`
- some wrong: `✗ 칸은 본보기와 달라요. 다시 써보세요.`
- failed: `AI 선생님이 지금 쉬고 있어요. 형태 점수만 임시로 보여드려요.` with a
  `다시 확인` button; offline (`오프라인이라 글자를 확인할 수 없어요`) and
  out of quota (`내일 다시 확인할 수 있어요.`) get their own line. In all
  three provisional states, the header shows `형태 {formTotal}점 (임시)` and
  notes `글자 확인이 끝나야 최고 기록과 앨범에 남아요`.

The sheet marks every written cell with a small badge at its top-right
corner: green ✓ for ok, pink ✗ for wrong.

## Album — D1

The pictures are stored in the project's existing D1 database. Anyone holding the album's link can view it and add to it. It is
not public, and it is not protected by a password either. Gino's writing
goes to Dave's Cloudflare account.

**Gallery key** — a UUID made on the device the first time a picture needs
saving (`crypto.randomUUID`), kept in `localStorage["gino-handwriting-
gallery"]`. Opening `/handwriting?g=<uuid>` makes that key the device's key,
replacing any other, and the parameter is then removed from the address bar.
`🔗 앨범 링크 복사` puts the link on the clipboard.

**Tables** — created on first use with `CREATE TABLE IF NOT EXISTS`, like
`ai_lesson_days`.

```sql
CREATE TABLE handwriting_album (
  gallery TEXT NOT NULL,        -- 앨범 열쇠
  text   TEXT NOT NULL,         -- 연습한 글씨
  total  INTEGER NOT NULL,      -- 총점
  stars  INTEGER NOT NULL,
  letters TEXT,                 -- "8/9" when the AI answered, else NULL
  png    BLOB NOT NULL,
  updated TEXT NOT NULL,        -- ISO, UTC
  PRIMARY KEY (gallery, text)
);
CREATE TABLE handwriting_days ( -- 하루 호출 수
  day TEXT PRIMARY KEY,
  ai INTEGER NOT NULL DEFAULT 0,
  album INTEGER NOT NULL DEFAULT 0
);
```

One picture per word: the key is `(gallery, text)`. A row is replaced when
a grade's total is equal or higher — `letters` from the new save replaces
the old one only when the new save has one.

**`POST /api/handwriting/album`** `{ gallery, text, total, letters, png }`
- Validation: `gallery` is a UUID; `text` passes `normalizeTarget`; `total`
  is an integer `ALBUM_MIN_TOTAL`–100 (65–100); `letters` is null or `n/m`
  (when `HANDWRITING_AI_ENABLED` is `true`, `letters` must be non-null with
  `n >= 1`, blocking unverified or all-wrong entries at the server boundary);
  `png` is a PNG data URL within `PNG_MAX_CHARS`. `stars` is derived on the
  server with `starsFor(total)`.
- Limits: 30 saves per IP per hour, `ALBUM_DAILY_CAP = 300` per day,
  `ALBUM_MAX_ROWS = 5,000` rows in the whole table. A failed counter write
  does not block the save.
- Upsert:

```sql
INSERT INTO handwriting_album (gallery, text, total, stars, letters, png, updated)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(gallery, text) DO UPDATE SET
  total = excluded.total, stars = excluded.stars,
  letters = COALESCE(excluded.letters, handwriting_album.letters),
  png = excluded.png, updated = excluded.updated
WHERE excluded.total >= handwriting_album.total
```

- 200 `{ saved: true }` or `{ saved: false, reason: "not-better" }`;
  400 invalid; 429 a limit; 503 D1 unavailable.

**`GET /api/handwriting/album?gallery=<uuid>`** → `{ items: [{ text, total,
stars, letters, updated }] }`, newest first, at most 200.

**`GET /api/handwriting/album/image?gallery=<uuid>&text=<text>`** → the
PNG with `Cache-Control: private, max-age=86400`, or 404.

All values go through `prepare().bind()`.

### What is kept

The best picture of each word, and only when
`total ≥ ALBUM_MIN_TOTAL = 65` (two stars). A first 40-point attempt is a
new best but does not go into the album; the word appears there once it
reaches two stars.

**Album panel** — `🖼 내 글씨 앨범` next to the grade button opens it:

- no gallery yet: `아직 앨범이 없어요. ⭐⭐ 이상을 받으면 글씨가 남아요.`
- otherwise a grid of cards: picture (loaded lazily), the word, `⭐⭐⭐
  92점`, `🔤 8/9` when there is one, the date in Seoul time. A card opens
  the picture full size in a new tab.
- footer: `🔗 앨범 링크 복사`, then `복사했어요` for two seconds.

After a save the page says `🖼 앨범에 남겼어요`. `saved: false` says
nothing — the album already holds a better picture of that word. A failed
save says `앨범에 저장하지 못했어요` and nothing else changes.

## Device storage

`localStorage["gino-handwriting"]` gains `bestTotal: Record<string, number>`
— the best total per word, which decides "new best". Saves from before
this change have none, so the first graded attempt of each word is a new
best. `best` (stars) stays as it is. The gallery key lives in its own key
so that adopting a link never rewrites this record.

## Files

Logic that can be free of the DOM and React goes in `src/lib` with
`node:test` tests; drawing and components stay outside it.

| File | Responsibility |
| --- | --- |
| `src/lib/handwriting-ai.ts` (+ test) | `CHECK_MODEL`, `CHECK_DAILY_CAP`, `CHECK_TIMEOUT_MS`, `PNG_MAX_CHARS`, `buildCheckInput`, `readCheckResult`, `summarizeLetters`, `combineScore`, `effectiveTip`, `isPngDataUrl` |
| `src/lib/handwriting-album.ts` (+ test) | `ALBUM_DAILY_CAP`, `ALBUM_MAX_ROWS`, `ALBUM_MIN_TOTAL`, `isGalleryId`, `validateAlbumEntry` |
| `src/lib/api-guards.ts` (+ test) | `slidingWindow` (per-IP window on a caller-supplied Map), `bumpDaily(db, column, day)` (adds one to a `handwriting_days` column, answers whether the day is still under a cap) |
| `src/lib/feature-flags.ts` (+ test) | `HANDWRITING_AI_ENABLED` |
| `src/components/handwriting-art.ts` | Sheet drawing taken out of `WritingSheet.tsx` — grid, model glyphs, frames, letter badges, strokes — with a palette; `renderPaper` |
| `src/components/WritingSheet.tsx` | Uses `handwriting-art`; new `check` prop for the badges |
| `src/components/ScoreCard.tsx` | The result card, moved out of the page, with the `🔤 글자` row and the `🏆 최고 점수!` badge |
| `src/components/AlbumPanel.tsx` | Album panel: list, cards, link copy |
| `src/app/handwriting/page.tsx` | State and flow only: grade, letter check, album save |
| `src/app/api/handwriting/check/route.ts` | `POST` |
| `src/app/api/handwriting/album/route.ts` | `GET` list, `POST` save |
| `src/app/api/handwriting/album/image/route.ts` | `GET` picture |

`page.tsx` is 457 lines today; the card and the album are taken out so that
it does not grow past that.

**Feature flag** — `HANDWRITING_AI_ENABLED: boolean = true` in
`src/lib/feature-flags.ts`. When false the check route answers 404 before
reading the body, the page does not call it and does not show the `🔤 글자`
row. Album saving is not affected.

## Error handling

| What goes wrong | What happens |
| --- | --- |
| No AI binding (a local run without it) | 503; row shows the failed line and `다시 확인` |
| Model slower than 20 s | 503; same |
| Model answer incomplete twice | 502; same |
| Day's AI quota gone | 429 `day`; `내일 다시 확인할 수 있어요.` |
| Counter write fails | The check still runs |
| Device offline | No check, no save; a line says so |
| Album save fails | One line; the result card is unaffected |
| Album table missing | Created on first use |
| Picture too large after the second render | Not saved; one line says so |

## Testing

- **Unit (`node:test`)** — `buildCheckInput` (prompt carries the text and
  the row wording; image part; token cap grows with cells); `readCheckResult`
  (complete answer; one cell missing; duplicate; out of range; bad enum;
  not an object); `summarizeLetters` (only written cells; `empty` on an
  inked cell is not ok; all ok); `isPngDataUrl`; `isGalleryId`;
  `validateAlbumEntry` (each field, stars derived from total);
  `slidingWindow` (limit, window expiry); `bumpDaily` (increments the right
  column, reports over-cap); feature flag test.
- **Route, against the dev server** — invalid body → 400; flag off → 404;
  a well-formed body with synthetic pencil strokes → 200 with one entry per
  cell; `next build` passes.
- **Browser** — each state of the `🔤 글자` row (checking, all ok, some
  wrong, failed); badges appear on the sheet; a crude synthetic "꽃씨" is
  accepted and the wrong word in its cells is marked wrong (these two make
  real model calls); a new best at 65 or above saves, a lower score does
  not replace it, a higher one does; the album panel lists and shows the
  picture; the copied link opens the same album in a browser profile that
  has never seen it.
- **On-device (Dave / Gino)** — still owed from the first design (pressure
  feel, palm rejection, latency, cell size) and now also: whether the model's
  verdicts are right on real pencil writing.

## Decisions

Three choices were asked for and not answered. Each was presented with a
recommendation, and Dave approved the design on that basis.

| # | Question | Decision | Alternative that was not taken |
| --- | --- | --- | --- |
| 1 | What does the AI evaluate? | Letter accuracy scales the final score: `Math.round(formTotal * (ok / total))`, and stars / best / album require verified AI check when AI is enabled; on failure/offline show provisional form score only (decided by Dave, 2026-12-09) | Letters advisory only (form score stays the total/stars — allowed `+` marks to score 100 and overwrite album), or hard all-ok gate |
| 2 | Where do the pictures live? | D1, reached by a link | Browser storage on that iPad only: no routes, no gallery key, no link button |
| 3 | What is kept? | Best verified picture per word, 65 points or more | Every new best (auto-increment key), or every ⭐⭐⭐ attempt |
