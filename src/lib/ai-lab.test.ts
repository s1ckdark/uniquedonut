import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TEXT_MODELS,
  IMAGE_MODEL,
  textModel,
  isImageModel,
  validatePrompt,
  hashPick,
} from "./ai-lab";

test("catalog: text models have unique ids and sane token caps", () => {
  const ids = TEXT_MODELS.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of TEXT_MODELS) {
    assert.match(m.id, /^@cf\//);
    assert.ok(m.label.length > 0);
    assert.ok(m.maxTokens >= 256 && m.maxTokens <= 4096);
    assert.ok(m.blurb.length > 0);
  }
});

test("catalog: image model is the flux schnell id", () => {
  assert.equal(IMAGE_MODEL.id, "@cf/black-forest-labs/flux-1-schnell");
  assert.equal(isImageModel(IMAGE_MODEL.id), true);
  assert.equal(isImageModel("@cf/meta/llama-3.1-8b-instruct"), false);
  assert.equal(isImageModel("@cf/black-forest-labs/flux-1-dev"), false);
});

test("textModel: whitelist only", () => {
  assert.equal(textModel(TEXT_MODELS[0].id)?.label, TEXT_MODELS[0].label);
  assert.equal(textModel("@cf/anything-else"), null);
  assert.equal(textModel(null), null);
  assert.equal(textModel(42), null);
});

test("validatePrompt: 1-2000 chars, no control chars, trims", () => {
  assert.equal(validatePrompt("  도넛 아이디어 3개 줘  "), "도넛 아이디어 3개 줘");
  assert.equal(validatePrompt(""), null);
  assert.equal(validatePrompt("   "), null);
  assert.equal(validatePrompt("x".repeat(2001)), null);
  assert.equal(validatePrompt("줄바꿈\n허용"), "줄바꿈\n허용"); // \n은 허용
  assert.equal(validatePrompt("널\0문자"), null);
  assert.equal(validatePrompt(null), null);
});

test("hashPick: stable and within range", () => {
  const a = hashPick("도넛 타워");
  assert.equal(a, hashPick("도넛 타워"));
  assert.ok(a >= 0 && a <= 0xffffffff);
});
