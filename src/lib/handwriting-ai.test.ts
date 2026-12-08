import { test } from "node:test";
import assert from "node:assert/strict";
import { PRAISE } from "./handwriting";
import {
  CHECK_DAILY_CAP,
  CHECK_MODEL,
  CHECK_TIMEOUT_MS,
  PNG_MAX_CHARS,
  WRONG_LETTER_TIP,
  buildCheckInput,
  combineScore,
  effectiveTip,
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
