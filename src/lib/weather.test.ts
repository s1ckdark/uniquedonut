import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCfPrompt,
  buildPrompt,
  describeWeather,
  describeWeatherScene,
  formatWeatherDate,
  parseGenerateBody,
  parseWeather,
  weatherEmoji,
  weatherNegation,
} from "./weather";

// 모든 유료 provider가 받는 프롬프트. 바뀌면 안 된다 — 키가 없어서 결과를 다시 검증할 수 없다.
const SHARED_PROMPT_SEOUL = `Present a clear, 45° top-down view of a vertical (9:16) isometric miniature 3D cartoon scene, highlighting iconic landmarks centered in the composition to showcase precise and delicate modeling.

The scene features soft, refined textures with realistic PBR materials and gentle, lifelike lighting and shadow effects. Weather elements are creatively integrated into the urban architecture, establishing a dynamic interaction between the city's landscape and atmospheric conditions, creating an immersive weather ambiance.

Use a clean, unified composition with minimalistic aesthetics and a soft, solid-colored background that highlights the main content. The overall visual style is fresh and soothing.

Display a prominent weather icon at the top-center, with the date (x-small text) and temperature range (medium text) beneath it. The city name (large text) is positioned directly above the weather icon. The weather information has no background and can subtly overlap with the buildings.

The text should match the input city's native language.
Please retrieve current weather conditions for the specified city before rendering.

City name: 서울`;

test("describeWeather: clear sky (code 0)", () => {
  assert.equal(describeWeather(0), "clear sky");
});

test("describeWeather: partly cloudy (code 2)", () => {
  assert.match(describeWeather(2), /partly cloudy/i);
});

test("describeWeather: moderate rain (code 63)", () => {
  assert.match(describeWeather(63), /rain/i);
});

test("describeWeather: snow (code 75)", () => {
  assert.match(describeWeather(75), /snow/i);
});

test("describeWeather: fog (code 45)", () => {
  assert.match(describeWeather(45), /fog/i);
});

test("describeWeather: unknown code falls back gracefully", () => {
  assert.match(describeWeather(999), /unknown/i);
});

test("buildPrompt fills the city name into the template", () => {
  const prompt = buildPrompt("서울", { tempMinC: 5, tempMaxC: 12, wmoCode: 63 });
  assert.ok(prompt.includes("서울"), "city name must appear in the prompt");
  assert.ok(
    prompt.includes("City name: 서울"),
    "city should appear in the City name line",
  );
});

test("buildPrompt appends the explicit weather clause", () => {
  const prompt = buildPrompt("London", { tempMinC: 8, tempMaxC: 14, wmoCode: 0 });
  assert.ok(
    prompt.toLowerCase().includes("current weather to render"),
    "weather injection clause header must be present",
  );
  assert.ok(
    prompt.toLowerCase().includes("clear sky"),
    "weather description must be injected",
  );
  assert.ok(prompt.includes("8"), "min temp must be injected");
  assert.ok(prompt.includes("14"), "max temp must be injected");
});

test("buildPrompt without weather data omits the weather clause cleanly", () => {
  const prompt = buildPrompt("Paris");
  assert.ok(prompt.includes("Paris"));
  assert.ok(
    !prompt.toLowerCase().includes("current weather to render"),
    "no weather clause when weather is missing",
  );
});

test("buildPrompt: shared prompt is byte-identical to the pre-change template", () => {
  assert.equal(buildPrompt("서울"), SHARED_PROMPT_SEOUL);
  assert.equal(
    buildPrompt("서울", { tempMinC: 1, tempMaxC: 2, wmoCode: 0 }),
    `${SHARED_PROMPT_SEOUL}\n\nCurrent weather to render: clear sky (1–2°C)`,
  );
});

test("buildPrompt: a dollar sign in the city name is inserted literally", () => {
  assert.ok(buildPrompt("Cusco$&").endsWith("City name: Cusco$&"));
});

test("parseWeather: reads code, temps and the city-local date", () => {
  assert.deepEqual(
    parseWeather({
      current: { weather_code: 63 },
      daily: { time: ["2026-12-17"], temperature_2m_max: [5.6], temperature_2m_min: [2.7] },
    }),
    { wmoCode: 63, tempMaxC: 5.6, tempMinC: 2.7, date: "2026-12-17" },
  );
});

test("parseWeather: omits date when missing or malformed, keeps the zero fallbacks", () => {
  const base = {
    current: { weather_code: 1 },
    daily: { temperature_2m_max: [5], temperature_2m_min: [1] },
  };
  assert.deepEqual(parseWeather(base), { wmoCode: 1, tempMaxC: 5, tempMinC: 1 });
  assert.deepEqual(
    parseWeather({ ...base, daily: { ...base.daily, time: ["17.12.2026"] } }),
    { wmoCode: 1, tempMaxC: 5, tempMinC: 1 },
  );
  assert.deepEqual(parseWeather({}), { wmoCode: 0, tempMaxC: 0, tempMinC: 0 });
  assert.deepEqual(parseWeather(null), { wmoCode: 0, tempMaxC: 0, tempMinC: 0 });
});

test("parseGenerateBody: trims the city and keeps valid coordinates", () => {
  assert.deepEqual(parseGenerateBody({ city: "  서울 ", lat: 37.57, lon: 126.98 }), {
    city: "서울",
    lat: 37.57,
    lon: 126.98,
  });
});

test("parseGenerateBody: drops out-of-range, non-numeric or half-given coordinates", () => {
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: 91, lon: 2.35 }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: "48.85" }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: 48.85 }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris" }), { city: "Paris" });
});

test("parseGenerateBody: rejects a missing, blank, oversized or control-character city", () => {
  assert.equal(parseGenerateBody({}), null);
  assert.equal(parseGenerateBody({ city: "   " }), null);
  assert.equal(parseGenerateBody({ city: 42 }), null);
  assert.equal(parseGenerateBody({ city: "x".repeat(81) }), null);
  assert.equal(parseGenerateBody({ city: "서울\u0000" }), null);
  assert.equal(parseGenerateBody(null), null);
  assert.equal(parseGenerateBody(["서울"]), null);
});

test("describeWeatherScene: maps representative WMO codes to visual scenes", () => {
  assert.match(describeWeatherScene(0), /clear sunny day/);
  assert.match(describeWeatherScene(3), /overcast/);
  assert.match(describeWeatherScene(63), /rain streaks/);
  assert.match(describeWeatherScene(75), /falling snowflakes/);
  assert.match(describeWeatherScene(95), /thunderstorm/);
  assert.equal(describeWeatherScene(1234), "the weather described above");
});

test("weatherNegation: forbids only the precipitation the code does not call for", () => {
  assert.equal(
    weatherNegation(0),
    "Do not show rain, falling snow, snow on the ground, snow-covered roofs or frost on trees.",
  );
  assert.equal(weatherNegation(63), "Do not show snow, snow-covered roofs or falling snowflakes.");
  assert.equal(weatherNegation(75), "Do not show rain or thunderstorms.");
});

test("weatherNegation: no-precipitation codes also forbid snow on roofs and trees", () => {
  // Seoul at code 2 (2.5–5.9°C) drew snow-covered roofs three times out of three.
  for (const code of [0, 1, 2, 3, 45, 48, 1234]) {
    const negation = weatherNegation(code);
    assert.ok(negation.includes("snow-covered roofs"), `code ${code}: ${negation}`);
    assert.ok(negation.includes("frost on trees"), `code ${code}: ${negation}`);
  }
});

test("buildCfPrompt: same scene, no-text rule, city, weather clause with scene and negation", () => {
  const prompt = buildCfPrompt("서울", { tempMinC: 2.7, tempMaxC: 5.6, wmoCode: 1 });
  assert.ok(prompt.startsWith("Present a clear, 45° top-down view"));
  assert.ok(prompt.includes("Leave the top third of the image as clean, empty open sky"));
  assert.ok(prompt.includes("Render no text, no letters, no numbers and no logos"));
  assert.ok(prompt.includes("City name: 서울"));
  assert.ok(prompt.includes("Current weather to render: mainly clear (2.7–5.6°C)."));
  assert.ok(prompt.includes("Show this weather in the sky and the scene: mostly sunny"));
  assert.ok(
    prompt.endsWith(
        "Do not show rain, falling snow, snow on the ground, snow-covered roofs or frost on trees. " +
        "It is a cold day without snow: bare tree branches, brown dormant grass, dry grey rooftops and clear pavement.",
    ),
  );
});

test("buildCfPrompt: cold no-precipitation weather describes the snow-free winter look", () => {
  // Toronto at code 0 and -0.9°C: negations alone left snow on 2 of 3 images, the abstract
  // "it has not snowed" on 3 of 7; naming the concrete look was clean in 4 of 4.
  const prompt = buildCfPrompt("Toronto", { tempMinC: -0.9, tempMaxC: 2.6, wmoCode: 0 });
  assert.ok(
    prompt.endsWith(
      "It is a cold day without snow: bare tree branches, brown dormant grass, dry grey rooftops and clear pavement.",
    ),
  );
});

test("buildCfPrompt: warm weather or a precipitation code gets no cold sentence", () => {
  const cold = "a cold day without snow";
  assert.ok(!buildCfPrompt("Bangkok", { tempMinC: 27, tempMaxC: 34, wmoCode: 1 }).includes(cold));
  assert.ok(!buildCfPrompt("Moscow", { tempMinC: -7.1, tempMaxC: 0.3, wmoCode: 71 }).includes(cold));
  assert.ok(!buildCfPrompt("Sapporo", { tempMinC: -15.8, tempMaxC: 2.5, wmoCode: 51 }).includes(cold));
});

test("buildCfPrompt: never asks the model to draw text or look up weather", () => {
  const prompt = buildCfPrompt("서울", { tempMinC: 2.7, tempMaxC: 5.6, wmoCode: 1 });
  assert.ok(!prompt.includes("Display a prominent weather icon"));
  assert.ok(!prompt.includes("The text should match"));
  assert.ok(!prompt.includes("Please retrieve current weather"));
});

test("buildCfPrompt: without weather falls back to mild clear weather", () => {
  const prompt = buildCfPrompt("Paris");
  assert.ok(prompt.includes("City name: Paris"));
  assert.ok(prompt.includes("Current weather to render: unknown."));
  assert.ok(prompt.endsWith("Do not show rain or snow."));
});

test("buildCfPrompt: shares the three scene paragraphs with the default prompt", () => {
  const sceneOf = (text: string) => text.split("\n\n").slice(0, 3).join("\n\n");
  assert.equal(sceneOf(buildCfPrompt("서울")), sceneOf(buildPrompt("서울")));
});

test("weatherEmoji: one emoji per weather family, in code-point form", () => {
  assert.equal(weatherEmoji(0), "\u2600\uFE0F"); // ☀️
  assert.equal(weatherEmoji(1), "\uD83C\uDF24\uFE0F"); // 🌤️
  assert.equal(weatherEmoji(2), "\u26C5"); // ⛅
  assert.equal(weatherEmoji(3), "\u2601\uFE0F"); // ☁️
  assert.equal(weatherEmoji(45), "\uD83C\uDF2B\uFE0F"); // 🌫️
  assert.equal(weatherEmoji(53), "\uD83C\uDF26\uFE0F"); // 🌦️
  assert.equal(weatherEmoji(63), "\uD83C\uDF27\uFE0F"); // 🌧️
  assert.equal(weatherEmoji(75), "\uD83C\uDF28\uFE0F"); // 🌨️
  assert.equal(weatherEmoji(95), "\u26C8\uFE0F"); // ⛈️
  assert.equal(weatherEmoji(1234), "\uD83C\uDF24\uFE0F"); // unknown → 🌤️
});

test("formatWeatherDate: formats the calendar date in the given locale", () => {
  assert.equal(formatWeatherDate("2026-12-17", "ko-KR"), "12월 17일");
  assert.equal(formatWeatherDate("2026-12-17", "en-US"), "December 17");
  // Read as UTC noon, so an evening in KST still shows the 17th.
  assert.equal(formatWeatherDate("2026-12-17", "ja-JP"), "12月17日");
});

test("formatWeatherDate: returns null for an invalid date or locale", () => {
  assert.equal(formatWeatherDate("2026-13-45", "ko-KR"), null);
  assert.equal(formatWeatherDate("17.12.2026", "ko-KR"), null);
  assert.equal(formatWeatherDate("2026-12-17", "not-a-locale!"), null);
});
