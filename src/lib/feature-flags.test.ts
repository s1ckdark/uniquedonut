import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AI_LESSON_ENABLED,
  HANDWRITING_AI_ENABLED,
  visibleGinoContents,
} from "./feature-flags";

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

test("HANDWRITING_AI_ENABLED: defaults to true as a boolean kill switch", () => {
  assert.equal(typeof HANDWRITING_AI_ENABLED, "boolean");
  assert.equal(HANDWRITING_AI_ENABLED, true);
});
