// 글씨 연습 AI 글자 확인: 프롬프트 조립, 응답 검증, 쓴 칸 기준 요약.
// Pure module — no DOM, no React, no Node-only globals.

import { PRAISE, starsFor } from "./handwriting";

export const CHECK_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const WRONG_LETTER_TIP = "본보기 글자와 같은 모양으로 써보세요 ✏️";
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
