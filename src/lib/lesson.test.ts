import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LESSON_MODEL,
  LESSON_QUIZ_COUNT,
  buildLessonInput,
  lessonToQuiz,
  parseLesson,
  readLessonResult,
  validateTopic,
  withJosa,
} from "./lesson";

const item = (n: number) => ({
  question: `질문 ${n}`,
  correct: `정답 ${n}`,
  distractors: [`오답 ${n}a`, `오답 ${n}b`, `오답 ${n}c`],
});

const RAW = {
  title: " 화산 알아보기 ",
  intro: "화산은 땅속의 뜨거운 마그마가 나오는 곳이에요.",
  sections: [
    { heading: "화산이 뭐예요?", body: "화산은 땅속의 뜨거운 액체가 밖으로 나오는 곳이에요." },
    { heading: "마그마와 용암", body: "마그마가 땅 위로 나오면 용암이라고 불러요." },
    { heading: "화산 폭발", body: "화산이 터지면 화산재가 하늘로 올라가요." },
  ],
  quiz: [1, 2, 3, 4, 5, 6].map(item),
};

test("validateTopic: 1-30 chars of hangul/latin/digit/space, trimmed and collapsed", () => {
  assert.equal(validateTopic("화산"), "화산");
  assert.equal(validateTopic("  바다   거북 "), "바다 거북");
  assert.equal(validateTopic("3D 프린터"), "3D 프린터");
  assert.equal(validateTopic("마인크래프트"), "마인크래프트");
  for (const bad of ["", "   ", "화".repeat(31), "화산\n고래", "火山", null, 7, "화산; DROP"]) {
    assert.equal(validateTopic(bad), null, String(bad));
  }
});

test("buildLessonInput: text-answer schema, thinking off, bounded output", () => {
  const input = buildLessonInput("화산");
  assert.equal(input.messages[0].role, "system");
  assert.equal(input.messages[1].role, "user");
  assert.match(input.messages[1].content, /주제: 화산/);
  assert.equal(input.chat_template_kwargs.enable_thinking, false);
  assert.ok(input.max_completion_tokens >= 800 && input.max_completion_tokens <= 2000);

  const format = input.response_format;
  assert.equal(format.type, "json_schema");
  assert.equal(format.json_schema.strict, true);
  const props = format.json_schema.schema.properties as Record<string, Record<string, unknown>>;
  const quizItem = (props.quiz.items as Record<string, Record<string, unknown>>).properties;
  // 정답을 '글자'로만 받는다 — 보기 번호(index)를 받는 필드는 없어야 한다
  assert.deepEqual(Object.keys(quizItem).sort(), ["correct", "distractors", "question"]);
  assert.deepEqual((props.quiz as Record<string, unknown>).minItems, LESSON_QUIZ_COUNT);
  assert.deepEqual((props.quiz as Record<string, unknown>).maxItems, LESSON_QUIZ_COUNT);
  const distractors = quizItem.distractors as Record<string, unknown>;
  assert.deepEqual([distractors.minItems, distractors.maxItems], [3, 3]);
});

test("buildLessonInput: thinking fallback allows a larger budget", () => {
  const fast = buildLessonInput("화산");
  const slow = buildLessonInput("화산", { think: true });
  assert.equal(slow.chat_template_kwargs.enable_thinking, true);
  assert.ok(slow.max_completion_tokens > fast.max_completion_tokens);
  assert.equal(LESSON_MODEL, "@cf/google/gemma-4-26b-a4b-it");
});

test("parseLesson: accepts a well-formed lesson and trims strings", () => {
  const lesson = parseLesson(RAW);
  assert.ok(lesson);
  assert.equal(lesson.title, "화산 알아보기");
  assert.equal(lesson.sections.length, 3);
  assert.equal(lesson.quiz.length, 6);
  assert.equal(lesson.quiz[0].distractors.length, 3);
});

test("parseLesson: rejects malformed lessons", () => {
  const cases: Array<[string, unknown]> = [
    ["not an object", "nope"],
    ["null", null],
    ["empty title", { ...RAW, title: "   " }],
    ["short intro", { ...RAW, intro: "짧다" }],
    ["one section", { ...RAW, sections: RAW.sections.slice(0, 1) }],
    ["section without body", { ...RAW, sections: [{ heading: "h" }, ...RAW.sections.slice(1)] }],
    ["three quiz items", { ...RAW, quiz: RAW.quiz.slice(0, 3) }],
    ["index-answer item", { ...RAW, quiz: [{ question: "q", options: ["a", "b", "c", "d"], answer: 0 }, ...RAW.quiz.slice(1)] }],
    ["empty correct", { ...RAW, quiz: [{ ...RAW.quiz[0], correct: " " }, ...RAW.quiz.slice(1)] }],
    ["two distractors", { ...RAW, quiz: [{ ...RAW.quiz[0], distractors: ["a", "b"] }, ...RAW.quiz.slice(1)] }],
    ["duplicate distractors", { ...RAW, quiz: [{ ...RAW.quiz[0], distractors: ["같음", "같음", "다름"] }, ...RAW.quiz.slice(1)] }],
    ["distractor equals correct", { ...RAW, quiz: [{ ...RAW.quiz[0], distractors: ["정답 1", "b", "c"] }, ...RAW.quiz.slice(1)] }],
    ["hanja in body", { ...RAW, intro: "화산은 아름다운 자연 現象이에요." }],
    ["control char", { ...RAW, intro: "화산은\u0000이에요." }],
  ];
  for (const [name, candidate] of cases) {
    assert.equal(parseLesson(candidate), null, name);
  }
});

test("parseLesson: keeps 4-6 quiz items and caps longer lists", () => {
  const four = parseLesson({ ...RAW, quiz: RAW.quiz.slice(0, 4) });
  assert.equal(four?.quiz.length, 4);
  const eight = parseLesson({ ...RAW, quiz: [1, 2, 3, 4, 5, 6, 7, 8].map(item) });
  assert.equal(eight?.quiz.length, 6);
  const fiveSections = parseLesson({ ...RAW, sections: [...RAW.sections, ...RAW.sections] });
  assert.equal(fiveSections?.sections.length, 4);
});

test("readLessonResult: classifies model output so the caller can pick a fallback", () => {
  const completion = (content: string, finish: string) => ({
    choices: [{ finish_reason: finish, message: { content } }],
  });
  const ok = readLessonResult(completion(JSON.stringify(RAW), "stop"));
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.lesson.title, "화산 알아보기");

  // 생각만 하다가 토큰이 끝난 경우 — 본문이 비어 있다
  assert.deepEqual(readLessonResult(completion("", "length")), { ok: false, reason: "empty" });
  assert.deepEqual(readLessonResult({ choices: [] }), { ok: false, reason: "empty" });
  // 쓰다가 잘린 경우
  assert.deepEqual(readLessonResult(completion('{"title":"화산', "length")), {
    ok: false,
    reason: "truncated",
  });
  // JSON이 아니거나, 모양은 JSON이지만 학습지 규칙에 어긋나는 경우
  assert.deepEqual(readLessonResult(completion("설명을 시작할게요!", "stop")), {
    ok: false,
    reason: "invalid",
  });
  assert.deepEqual(readLessonResult(completion(JSON.stringify({ title: "x" }), "stop")), {
    ok: false,
    reason: "invalid",
  });
  assert.deepEqual(readLessonResult("not even an object"), { ok: false, reason: "empty" });
});

test("lessonToQuiz: four options, correct answer exactly once, positions shuffled", () => {
  const lesson = parseLesson(RAW)!;
  const quiz = lessonToQuiz(lesson);
  assert.equal(quiz.length, 6);
  for (let i = 0; i < quiz.length; i++) {
    assert.equal(quiz[i].prompt, lesson.quiz[i].question);
    assert.equal(new Set(quiz[i].options).size, 4);
    assert.equal(quiz[i].options.filter((o) => o === quiz[i].answer).length, 1);
    assert.equal(quiz[i].answer, lesson.quiz[i].correct);
  }
  // 정답이 항상 첫 칸에만 오지 않는지 (여러 번 뽑아 위치가 달라져야 한다)
  const positions = new Set(
    Array.from({ length: 40 }, () => lessonToQuiz(lesson)[0].options.indexOf(lesson.quiz[0].correct)),
  );
  assert.ok(positions.size >= 3, `answer positions varied: ${[...positions]}`);
});

test("withJosa: picks the particle from the final syllable's batchim", () => {
  assert.equal(withJosa("화산", "을/를"), "화산을");
  assert.equal(withJosa("고래", "을/를"), "고래를");
  assert.equal(withJosa("바다 거북", "을/를"), "바다 거북을");
  assert.equal(withJosa("3D 프린터", "을/를"), "3D 프린터를"); // 한글이 아니면 받침 없음으로 본다
  assert.equal(withJosa("꽃", "이/가"), "꽃이");
  assert.equal(withJosa("컴퓨터", "이/가"), "컴퓨터가");
});
