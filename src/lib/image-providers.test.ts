import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CF_ERRORS,
  CF_IMAGE_HEIGHT,
  CF_IMAGE_MODEL,
  CF_IMAGE_TIMEOUT_MS,
  CF_IMAGE_WIDTH,
  CF_MAX_ATTEMPTS,
  allProviders,
  cloudflareProvider,
  configuredProviders,
  generateCloudflareImage,
  isError,
  type AiBinding,
} from "./image-providers";

/** multipart 본문을 다시 FormData로 읽는다(스트림은 한 번만 읽힌다). */
async function readMultipart(input: unknown): Promise<FormData> {
  const { body, contentType } = (input as { multipart: { body: ReadableStream; contentType: string | null } })
    .multipart;
  // Node needs duplex for a stream body; the project's RequestInit type does not know it yet.
  const init: RequestInit & { duplex?: "half" } = {
    method: "POST",
    body,
    duplex: "half",
    headers: { "content-type": contentType ?? "" },
  };
  return new Request("http://localhost/", init).formData();
}

const fakeAi = (run: AiBinding["run"]): AiBinding => ({ run });
const capacityError = () => Object.assign(new Error("capacity"), { code: 3040 });

test("cloudflareProvider: clean-plate variant, always configured, klein model at 9:16", () => {
  assert.equal(cloudflareProvider.name, "Cloudflare");
  assert.equal(cloudflareProvider.promptVariant, "clean");
  assert.equal(cloudflareProvider.configured, true);
  assert.equal(CF_IMAGE_MODEL, "@cf/black-forest-labs/flux-2-klein-4b");
  assert.equal(CF_IMAGE_WIDTH, 576);
  assert.equal(CF_IMAGE_HEIGHT, 1024);
  assert.equal(CF_IMAGE_TIMEOUT_MS, 30_000);
  assert.equal(CF_MAX_ATTEMPTS, 2);
  assert.deepEqual(allProviders.map((p) => p.name), ["Gemini", "OpenAI", "Cloudflare"]);
  // Cloudflare needs no key, so it is configured even in a bare test environment.
  assert.ok(configuredProviders().includes(cloudflareProvider));
});

test("generateCloudflareImage: sends multipart prompt + 9:16 size and returns an overlay data URL", async () => {
  const calls: { model: string; prompt: FormDataEntryValue | null; width: FormDataEntryValue | null; height: FormDataEntryValue | null }[] = [];
  const ai = fakeAi(async (model, input) => {
    const form = await readMultipart(input);
    calls.push({ model, prompt: form.get("prompt"), width: form.get("width"), height: form.get("height") });
    return { image: "QUJD" };
  });
  const out = await generateCloudflareImage("a tiny Seoul", ai);
  assert.equal(isError(out), false);
  if (!isError(out)) {
    assert.equal(out.image, "data:image/jpeg;base64,QUJD");
    assert.equal(out.overlay, true);
    assert.equal(out.model, "FLUX.2 klein");
    assert.ok(out.latencyMs >= 0);
  }
  assert.deepEqual(calls, [
    { model: CF_IMAGE_MODEL, prompt: "a tiny Seoul", width: "576", height: "1024" },
  ]);
});

test("generateCloudflareImage: no binding or an unusable image is an error", async () => {
  assert.deepEqual(await generateCloudflareImage("x", null), { error: CF_ERRORS.noBinding });
  for (const image of ["", undefined, 42, [1, 2, 3]]) {
    assert.deepEqual(await generateCloudflareImage("x", fakeAi(async () => ({ image }))), {
      error: CF_ERRORS.noImage,
    });
  }
});

test("generateCloudflareImage: maps Workers AI error codes to friendly messages", async () => {
  const quota = await generateCloudflareImage("x", fakeAi(async () => { throw Object.assign(new Error("code 3036"), { code: 3036 }); }));
  assert.deepEqual(quota, { error: CF_ERRORS.quota, reason: "day" });
  const paid = await generateCloudflareImage("x", fakeAi(async () => { throw { code: 5035, message: "upgrade" }; }));
  assert.deepEqual(paid, { error: CF_ERRORS.paid });
  const other = await generateCloudflareImage("x", fakeAi(async () => { throw new Error("boom"); }));
  assert.deepEqual(other, { error: "Workers AI 오류: boom" });
  const notAnError = await generateCloudflareImage("x", fakeAi(async () => { throw "nope"; }));
  assert.deepEqual(notAnError, { error: "Workers AI 오류: nope" });
});

test("generateCloudflareImage: retries out-of-capacity once, with a fresh multipart body", async () => {
  let calls = 0;
  const ai = fakeAi(async (_model, input) => {
    await readMultipart(input); // a reused stream would fail here
    calls += 1;
    if (calls === 1) throw capacityError();
    return { image: "QUJD" };
  });
  const out = await generateCloudflareImage("x", ai);
  assert.equal(calls, 2);
  assert.equal(isError(out), false);
  if (!isError(out)) assert.equal(out.image, "data:image/jpeg;base64,QUJD");
});

test("generateCloudflareImage: gives up after the second capacity error", async () => {
  let calls = 0;
  const out = await generateCloudflareImage("x", fakeAi(async () => { calls += 1; throw capacityError(); }));
  assert.equal(calls, CF_MAX_ATTEMPTS);
  assert.deepEqual(out, { error: "Workers AI 오류: capacity" });
});

test("generateCloudflareImage: a hanging call times out and is not retried", async () => {
  let calls = 0;
  const out = await generateCloudflareImage(
    "x",
    fakeAi(() => {
      calls += 1;
      return new Promise(() => {});
    }),
    20,
  );
  assert.equal(calls, 1);
  assert.deepEqual(out, { error: CF_ERRORS.timeout });
});

test("generateCloudflareImage: other errors are not retried", async () => {
  let calls = 0;
  await generateCloudflareImage("x", fakeAi(async () => { calls += 1; throw new Error("boom"); }));
  assert.equal(calls, 1);
});

test("gemini and openai: default prompt variant; without a key they report it and never call out", async () => {
  const keyed = [
    [allProviders[0], "GEMINI_API_KEY"],
    [allProviders[1], "OPENAI_API_KEY"],
  ] as const;
  for (const [provider, key] of keyed) {
    assert.equal(provider.promptVariant, "default");
    if (!provider.configured) {
      assert.deepEqual(await provider.generate("x", { ai: null }), { error: `${key} not configured` });
    }
  }
});
