// AI 학습지: 주제 하나를 넣으면 Workers AI가 만드는 8세용 설명과
// 4지선다 퀴즈. 타입·검증·프롬프트·요청 조립. Pure module — no DOM, no React.
//
// 설계 메모 — 모델에게 정답 '보기 번호'를 쓰게 하면 번호를 순서대로 채워
// 넣는 오류가 있었다(2026-11-24 측정: Llama 4 Scout가 6문제 중 5문제를
// 오답으로 표기). 그래서 정답은 글자(correct)로만 받고, 보기 위치는
// lessonToQuiz가 섞는다. 모델이 번호를 다루는 일은 없다.

import { shuffle } from "./quiz";
import type { ContentQuestion } from "./quiz-content";

export const LESSON_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const LESSON_QUIZ_COUNT = 6;
export const TOPIC_MAX = 30;

// 생각 끄기(chat_template_kwargs.enable_thinking=false): 본문만 출력, 약 11초.
// 생각 켜기: 추론 토큰이 대부분이라 여유가 필요, 약 45~70초.
const FAST_TOKENS = 1800;
const THINK_TOKENS = 4000;

export interface LessonSection {
  heading: string;
  body: string;
}

export interface LessonQuizItem {
  question: string;
  correct: string;
  distractors: string[]; // exactly 3, all distinct from correct and each other
}

export interface Lesson {
  title: string;
  intro: string;
  sections: LessonSection[]; // 2–4
  quiz: LessonQuizItem[]; // 4–6
}

export interface LessonModelInput {
  messages: Array<{ role: "system" | "user"; content: string }>;
  response_format: {
    type: "json_schema";
    json_schema: {
      name: string;
      strict: true;
      schema: Record<string, unknown>;
    };
  };
  chat_template_kwargs: { enable_thinking: boolean };
  max_completion_tokens: number;
}

const SYSTEM_PROMPT = [
  "너는 초등학교 저학년 아이를 위한 한국어 학습지 편집자다. 8살 아이가 읽는 책을 만든다.",
  "글쓰기 규칙:",
  "- 쉬운 단어와 짧은 문장. '~해요', '~이에요'처럼 아이에게 말하듯 쓴다.",
  "- 한자는 쓰지 않는다. 모두 한글로 쓴다.",
  "- 낱말은 맞춤법대로 정확히 쓴다.",
  "- 사실만 쓴다. 확실하지 않은 내용은 넣지 않는다.",
  "- 어려운 낱말이 나오면 한 문장으로 풀어 설명한다.",
  "- 일상에서 다른 뜻으로 쓰이는 낱말(예: '변태')은 쓰지 않는다. 쉬운 말로 바꿔 쓴다(예: '탈바꿈').",
  "퀴즈 규칙:",
  "- 여섯 문제는 서로 다른 내용을 묻는다. 비슷한 질문을 두 번 내지 않는다.",
  "- 정답은 반드시 이 학습지의 설명에 나온 내용이어야 한다.",
  "- 정답은 하나뿐이다. 오답 보기 셋은 그럴듯하지만, 설명을 읽으면 틀렸음을 알 수 있어야 한다.",
  "- 전혀 상관없는 어리석은 보기는 쓰지 않는다.",
  "- 오답 보기에 정답과 같은 뜻이나 비슷한 말을 쓰지 않는다. (예: 정답이 '인력'이면 '중력'은 쓰지 않는다)",
  "- 질문의 설명이 오답 보기에도 해당해서는 안 된다.",
  "- '가장', '제일'은 설명에 그렇게 쓰인 경우에만 묻는다.",
  "- 질문의 낱말을 되돌리는 정답(예: '무엇을 먹어요?'에 '먹이')은 쓰지 않는다.",
  "- 한 낱말을 다른 낱말로 바꿔 묻는 문제(예: '특징을 무엇이라고 하나요?')는 내지 않는다.",
  "출력은 JSON 객체 하나만 한다. 코드블록이나 부가 설명은 쓰지 않는다.",
].join("\n");

const FORMAT_HINT =
  '{"title": "제목(15자 이내)", ' +
  '"intro": "도입 설명 2~3문장", ' +
  '"sections": [{"heading": "소제목", "body": "설명 3~5문장"}], ' +
  '"quiz": [{"question": "질문", "correct": "정답 보기", ' +
  '"distractors": ["틀린 보기1", "틀린 보기2", "틀린 보기3"]}]}';

/** 주제 규칙: 1-30자, 한글/영문/숫자/공백/·/-. 한자와 제어문자는 받지 않는다. */
export function validateTopic(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (/[\u0000-\u001f\u007f]/.test(input)) return null;
  const trimmed = input.trim().replace(/\s+/g, " ");
  if (trimmed.length < 1 || trimmed.length > TOPIC_MAX) return null;
  if (!/^[\p{Script=Hangul}\p{L}\p{N} ·-]+$/u.test(trimmed)) return null;
  if (/\p{Script=Han}/u.test(trimmed)) return null;
  return trimmed;
}

function lessonSchema() {
  return {
    type: "object",
    properties: {
      title: { type: "string" },
      intro: { type: "string" },
      sections: {
        type: "array",
        minItems: 3,
        maxItems: 3,
        items: {
          type: "object",
          properties: { heading: { type: "string" }, body: { type: "string" } },
          required: ["heading", "body"],
          additionalProperties: false,
        },
      },
      quiz: {
        type: "array",
        minItems: LESSON_QUIZ_COUNT,
        maxItems: LESSON_QUIZ_COUNT,
        items: {
          type: "object",
          properties: {
            question: { type: "string" },
            correct: { type: "string" },
            distractors: {
              type: "array",
              minItems: 3,
              maxItems: 3,
              items: { type: "string" },
            },
          },
          required: ["question", "correct", "distractors"],
          additionalProperties: false,
        },
      },
    },
    required: ["title", "intro", "sections", "quiz"],
    additionalProperties: false,
  };
}

/** Workers AI에 넘기는 요청 한 건. think=false면 생각 없이 바로 쓴다. */
export function buildLessonInput(
  topic: string,
  { think = false }: { think?: boolean } = {},
): LessonModelInput {
  return {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content:
          `주제: ${topic}\n\n` +
          `아래 형식의 JSON 객체로 만들어라. sections는 3개, ` +
          `quiz는 4지선다 ${LESSON_QUIZ_COUNT}문제로. 각 문제는 정답 한 개(correct)와 ` +
          `틀린 보기 세 개(distractors)로.\n${FORMAT_HINT}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "lesson", strict: true, schema: lessonSchema() },
    },
    chat_template_kwargs: { enable_thinking: think },
    max_completion_tokens: think ? THINK_TOKENS : FAST_TOKENS,
  };
}

// ---------- 응답 검증 ----------

const LIMITS = {
  title: 40,
  text: 800,
  heading: 60,
  question: 200,
  option: 120,
};

/** 문자열 필드 하나를 검사해 다듬는다. 한자·제어문자(\n·\t 제외)는 거절. */
function text(value: unknown, max: number, min = 1): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) return null;
  if (/\p{Script=Han}/u.test(trimmed)) return null;
  return trimmed;
}

/** 모델 출력(또는 저장해 둔 값)이 학습지 규칙에 맞는지 확인한다.
 *  맞으면 다듬은 학습지, 아니면 null. 규칙을 통과한 것만 아이에게 보여준다. */
export function parseLesson(input: unknown): Lesson | null {
  if (typeof input !== "object" || input === null) return null;
  const o = input as Record<string, unknown>;
  const title = text(o.title, LIMITS.title);
  const intro = text(o.intro, LIMITS.text, 10);
  if (!title || !intro) return null;

  if (!Array.isArray(o.sections) || o.sections.length < 2) return null;
  const sections: LessonSection[] = [];
  for (const raw of o.sections.slice(0, 4)) {
    if (typeof raw !== "object" || raw === null) return null;
    const s = raw as Record<string, unknown>;
    const heading = text(s.heading, LIMITS.heading);
    const body = text(s.body, LIMITS.text, 10);
    if (!heading || !body) return null;
    sections.push({ heading, body });
  }

  if (!Array.isArray(o.quiz) || o.quiz.length < 4) return null;
  const quiz: LessonQuizItem[] = [];
  for (const raw of o.quiz.slice(0, 6)) {
    if (typeof raw !== "object" || raw === null) return null;
    const q = raw as Record<string, unknown>;
    const question = text(q.question, LIMITS.question);
    const correct = text(q.correct, LIMITS.option);
    if (!question || !correct || !Array.isArray(q.distractors)) return null;
    if (q.distractors.length !== 3) return null;
    const distractors: string[] = [];
    for (const d of q.distractors) {
      const option = text(d, LIMITS.option);
      if (!option) return null;
      distractors.push(option);
    }
    // 보기 넷은 모두 달라야 한다 — 겹치면 정답이 둘이 된다
    if (new Set([correct, ...distractors]).size !== 4) return null;
    quiz.push({ question, correct, distractors });
  }

  return { title, intro, sections, quiz };
}

export type LessonParse =
  | { ok: true; lesson: Lesson }
  | { ok: false; reason: "empty" | "truncated" | "invalid" };

/** Workers AI 응답을 학습지로 바꾼다. 실패 이유를 구분해 돌려준다 —
 *  empty/truncated는 더 큰 토큰 여유로 다시 시도할 가치가 있고,
 *  invalid는 재생성해야 한다. */
export function readLessonResult(result: unknown): LessonParse {
  let content: unknown;
  let finish: unknown;
  if (typeof result === "object" && result !== null) {
    const r = result as Record<string, unknown>;
    const choice = Array.isArray(r.choices) ? r.choices[0] : undefined;
    if (choice && typeof choice === "object") {
      const c = choice as Record<string, unknown>;
      finish = c.finish_reason;
      const message = c.message;
      if (message && typeof message === "object") {
        content = (message as Record<string, unknown>).content;
      }
    } else if (typeof r.response === "string") {
      content = r.response; // older single-field shape
    }
  }
  if (typeof content !== "string" || content.trim() === "") {
    return { ok: false, reason: "empty" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, reason: finish === "length" ? "truncated" : "invalid" };
  }
  const lesson = parseLesson(parsed);
  return lesson ? { ok: true, lesson } : { ok: false, reason: "invalid" };
}

/** 학습지 퀴즈를 기존 퀴즈 엔진(ContentQuestion) 형태로 바꾼다.
 *  정답 위치는 매번 섞인다 — 모델은 위치를 전혀 모른다. */
export function lessonToQuiz(lesson: Lesson): ContentQuestion[] {
  return lesson.quiz.map((q) => ({
    prompt: q.question,
    options: shuffle([q.correct, ...q.distractors]),
    answer: q.correct,
  }));
}

/** 한국어 조사 붙이기 — 받침 유무로 고른다.
 *  withJosa("화산", "을/를") → "화산을", withJosa("고래", "을/를") → "고래를" */
export function withJosa(word: string, pair: "을/를" | "이/가"): string {
  const code = word.codePointAt(word.length - 1) ?? 0;
  const syllable = code - 0xac00;
  const hasBatchim = code >= 0xac00 && code <= 0xd7a3 && syllable % 28 !== 0;
  const [afterBatchim, noBatchim] = pair.split("/") as [string, string];
  return word + (hasBatchim ? afterBatchim : noBatchim);
}
