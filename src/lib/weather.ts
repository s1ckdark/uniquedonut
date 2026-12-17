// Weather data + prompt assembly for the Weather Atelier.
// The describe/build functions are pure and unit-tested; the fetch wrappers
// hit the network and are exercised manually.

export interface WeatherData {
  tempMinC: number;
  tempMaxC: number;
  wmoCode: number;
  /** 도시 현지 날짜 YYYY-MM-DD (Open-Meteo daily.time[0]). 못 얻으면 없다. */
  date?: string;
}

/** POST /api/weather/generate 요청 본문. 좌표는 둘 다 유효할 때만 싣는다. */
export interface GenerateRequest {
  city: string;
  lat?: number;
  lon?: number;
}

// WMO weather interpretation codes (subset). See Open-Meteo docs.
// https://open-meteo.com/en/docs  →  "WMO Weather interpretation codes (WW)"
const WMO: Record<number, string> = {
  0: "clear sky",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "depositing rime fog",
  51: "light drizzle",
  53: "moderate drizzle",
  55: "dense drizzle",
  61: "slight rain",
  63: "moderate rain",
  65: "heavy rain",
  71: "slight snow fall",
  73: "moderate snow fall",
  75: "heavy snow fall",
  77: "snow grains",
  80: "slight rain showers",
  81: "moderate rain showers",
  82: "violent rain showers",
  85: "slight snow showers",
  86: "heavy snow showers",
  95: "thunderstorm",
  96: "thunderstorm with slight hail",
  99: "thunderstorm with heavy hail",
};

/** Convert a WMO weather code into a natural-language description. */
export function describeWeather(wmoCode: number): string {
  return WMO[wmoCode] ?? "unknown conditions";
}

// WMO 코드 → 화면 장면. Cloudflare(FLUX.2) 프롬프트 전용 — 이미지 모델은
// "mainly clear" 같은 요약어만으로 눈 덮인 지붕을 그리기도 한다(2026-12-17 스파이크).
const FOG = "foggy, thick mist and haze, low visibility, soft pale light";
const DRIZZLE = "light drizzle, fine rain streaks, wet shiny streets, people with umbrellas";
const RAIN = "rain, rain streaks, wet reflective streets, people with umbrellas";
const SNOW = "snowing, falling snowflakes, snow-covered roofs and streets";
const STORM = "a thunderstorm, dark storm clouds, lightning, heavy rain";

const SCENE: Record<number, string> = {
  0: "a clear sunny day, cloudless blue sky, bright sunlight",
  1: "mostly sunny, bright sunshine with a few small light clouds",
  2: "partly cloudy, sun peeking through scattered clouds",
  3: "overcast, grey cloudy sky, soft diffused light, no direct sun",
  45: FOG,
  48: FOG,
  51: DRIZZLE,
  53: DRIZZLE,
  55: DRIZZLE,
  61: RAIN,
  63: RAIN,
  65: RAIN,
  71: SNOW,
  73: SNOW,
  75: SNOW,
  77: SNOW,
  80: RAIN,
  81: RAIN,
  82: RAIN,
  85: SNOW,
  86: SNOW,
  95: STORM,
  96: STORM,
  99: STORM,
};
const SCENE_FALLBACK = "the weather described above";

const RAIN_CODES = new Set([51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

/** Convert a WMO weather code into visual language for the image model. */
export function describeWeatherScene(wmoCode: number): string {
  return SCENE[wmoCode] ?? SCENE_FALLBACK;
}

/** Tell the image model which precipitation NOT to draw for this code. */
export function weatherNegation(wmoCode: number): string {
  if (RAIN_CODES.has(wmoCode)) return "Do not show snow, snow-covered roofs or falling snowflakes.";
  if (SNOW_CODES.has(wmoCode)) return "Do not show rain or thunderstorms.";
  // 지붕·나무도 함께 막는다 — "땅의 눈"만 막자 서울(코드 2)이 지붕에 눈을 그렸다.
  return "Do not show rain, falling snow, snow on the ground, snow-covered roofs or frost on trees.";
}

// 영하 근처에서는 "춥다 → 눈" 추론이 부정문을 이긴다 — 토론토(-0.9°C, 코드 0)는 표면을 전부
// 막아도 3장 중 2장이 눈 덮인 겨울 장면이었다. "눈이 안 왔다"는 추상문은 7장 중 3장을 남겼고,
// 보여 줄 겨울 모습을 구체적으로 그린 문장은 그 추상문이 약했던 시드에서 2장 모두 깨끗했다
// (2026-12-17, 같은 시드 짝 비교). 온도를 빼면 눈은 사라지지만 봄 풍경이 되어 버린다.
// 더운 곳엔 거짓이 되므로 추울 때만 붙인다.
const COLD_NO_SNOW =
  "It is a cold day without snow: bare tree branches, brown dormant grass, dry grey rooftops and clear pavement.";
const COLD_MIN_C = 3;

/** 비·눈이 없고 최저기온이 COLD_MIN_C 미만이면 공백으로 시작하는 문장, 아니면 빈 문자열. */
function coldNoSnow(wmoCode: number, tempMinC: number): string {
  if (RAIN_CODES.has(wmoCode) || SNOW_CODES.has(wmoCode)) return "";
  return tempMinC < COLD_MIN_C ? ` ${COLD_NO_SNOW}` : "";
}

/** 오버레이용 날씨 이모지. 코드 포인트로 쓴다(변형 선택자가 빠지지 않게). */
export function weatherEmoji(wmoCode: number): string {
  if (wmoCode === 0) return "\u2600\uFE0F"; // ☀️
  if (wmoCode === 1) return "\uD83C\uDF24\uFE0F"; // 🌤️
  if (wmoCode === 2) return "\u26C5"; // ⛅
  if (wmoCode === 3) return "\u2601\uFE0F"; // ☁️
  if (wmoCode === 45 || wmoCode === 48) return "\uD83C\uDF2B\uFE0F"; // 🌫️
  if (wmoCode >= 51 && wmoCode <= 55) return "\uD83C\uDF26\uFE0F"; // 🌦️
  if (RAIN_CODES.has(wmoCode)) return wmoCode >= 95 ? "\u26C8\uFE0F" : "\uD83C\uDF27\uFE0F"; // ⛈️ / 🌧️
  if (SNOW_CODES.has(wmoCode)) return "\uD83C\uDF28\uFE0F"; // 🌨️
  return "\uD83C\uDF24\uFE0F"; // 🌤️
}

// 장면 세 문단 — 두 프롬프트(공통·Cloudflare)가 그대로 공유한다.
const SCENE_BLOCK = `Present a clear, 45° top-down view of a vertical (9:16) isometric miniature 3D cartoon scene, highlighting iconic landmarks centered in the composition to showcase precise and delicate modeling.

The scene features soft, refined textures with realistic PBR materials and gentle, lifelike lighting and shadow effects. Weather elements are creatively integrated into the urban architecture, establishing a dynamic interaction between the city's landscape and atmospheric conditions, creating an immersive weather ambiance.

Use a clean, unified composition with minimalistic aesthetics and a soft, solid-colored background that highlights the main content. The overall visual style is fresh and soothing.`;

// 글자를 이미지 안에 그리게 하는 문단 — 공통 프롬프트(Gemini·OpenAI)에만 들어간다.
const TEXT_BLOCK = `Display a prominent weather icon at the top-center, with the date (x-small text) and temperature range (medium text) beneath it. The city name (large text) is positioned directly above the weather icon. The weather information has no background and can subtly overlap with the buildings.

The text should match the input city's native language.
Please retrieve current weather conditions for the specified city before rendering.`;

const CITY_LINE = "City name: {city}";

const PROMPT_TEMPLATE = `${SCENE_BLOCK}\n\n${TEXT_BLOCK}\n\n${CITY_LINE}`;

/** {city}를 도시명으로 바꾼다. "$&" 같은 치환 패턴이 아니라 글자 그대로 들어가게 한다. */
function withCity(template: string, city: string): string {
  return template.replace("{city}", () => city);
}

/** Build the full image prompt. When weather is supplied, an explicit
 *  description is appended — image models can't reliably search the web, so
 *  we inject concrete conditions. */
export function buildPrompt(city: string, weather?: WeatherData): string {
  let prompt = withCity(PROMPT_TEMPLATE, city);
  if (weather) {
    const desc = describeWeather(weather.wmoCode);
    prompt += `\n\nCurrent weather to render: ${desc} (${weather.tempMinC}–${weather.tempMaxC}°C)`;
  }
  return prompt;
}

// 글자 없이 비워 두는 문단 — Cloudflare(FLUX.2) 전용. 도시명·날짜·온도는
// 페이지가 HTML로 올린다(한글 도시명을 모델이 잘못 그리는 일이 있었다).
const CF_TEXT_BLOCK =
  "Leave the top third of the image as clean, empty open sky — a title will be added digitally on top. " +
  "Render no text, no letters, no numbers and no logos anywhere in the image.";

const CF_NO_WEATHER =
  "Current weather to render: unknown. Show pleasant mild weather: a clear sunny sky with a few light clouds. " +
  "Do not show rain or snow.";

/** Cloudflare(FLUX.2)용 프롬프트 — 같은 장면 문단에 글자 금지 + 구체적인 날씨 묘사. */
export function buildCfPrompt(city: string, weather?: WeatherData): string {
  const base = `${SCENE_BLOCK}\n\n${CF_TEXT_BLOCK}\n\n${withCity(CITY_LINE, city)}`;
  if (!weather) return `${base}\n\n${CF_NO_WEATHER}`;
  const clause =
    `Current weather to render: ${describeWeather(weather.wmoCode)} (${weather.tempMinC}–${weather.tempMaxC}°C). ` +
    `Show this weather in the sky and the scene: ${describeWeatherScene(weather.wmoCode)}. ` +
    weatherNegation(weather.wmoCode) + coldNoSnow(weather.wmoCode, weather.tempMinC);
  return `${base}\n\n${clause}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CITY_MAX = 80;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isCoord(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** YYYY-MM-DD을 로캘의 날짜("12월 17일")로. UTC 자정은 KST에서 하루 전으로
 *  밀리므로 UTC 정오로 읽는다. 날짜·로캘이 아니면 null. */
export function formatWeatherDate(date: string, locale: string): string | null {
  if (!ISO_DATE.test(date)) return null;
  const noon = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(noon.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", timeZone: "UTC" }).format(noon);
  } catch {
    return null;
  }
}

/** /api/weather/generate 본문 검증. 도시명은 1-80자(제어문자 불가), 좌표는
 *  둘 다 범위 안의 숫자일 때만 유지한다. 잘못되면 null. */
export function parseGenerateBody(body: unknown): GenerateRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { city, lat, lon } = body as Record<string, unknown>;
  if (typeof city !== "string") return null;
  const trimmed = city.trim();
  if (trimmed.length < 1 || trimmed.length > CITY_MAX || CONTROL_CHARS.test(trimmed)) return null;
  if (isCoord(lat, -90, 90) && isCoord(lon, -180, 180)) return { city: trimmed, lat, lon };
  return { city: trimmed };
}

/** BigDataCloud reverse geocode (client-side, no API key). Returns the
 *  city/locality name in the requested language. `lang` defaults to "local"
 *  (device locale) for native-language city names. */
export interface GeoResult {
  city: string;
  countryName: string;
}

export async function fetchReverseGeocode(
  lat: number,
  lon: number,
  lang: string = "local",
): Promise<GeoResult> {
  const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=${encodeURIComponent(lang)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`reverse geocode failed: ${res.status}`);
  }
  const data = (await res.json()) as {
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    countryName?: string;
  };
  const city = data.city || data.locality || data.principalSubdivision || "Unknown";
  return { city, countryName: data.countryName ?? "" };
}

/** Open-Meteo current + daily forecast (no API key). Returns today's min/max
 *  temperature (°C) and the current WMO weather code. */
export async function fetchWeather(lat: number, lon: number): Promise<WeatherData> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=weather_code&daily=temperature_2m_max,temperature_2m_min` +
    `&timezone=auto&forecast_days=1`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`weather fetch failed: ${res.status}`);
  }
  return parseWeather(await res.json());
}

/** Open-Meteo 응답 → WeatherData. 없는 값은 0으로 떨어진다(기존 동작). */
export function parseWeather(data: unknown): WeatherData {
  const d = (data ?? {}) as {
    current?: { weather_code?: number };
    daily?: { time?: unknown; temperature_2m_max?: number[]; temperature_2m_min?: number[] };
  };
  const wmoCode = d.current?.weather_code ?? 0;
  const tempMaxC = d.daily?.temperature_2m_max?.[0] ?? 0;
  const tempMinC = d.daily?.temperature_2m_min?.[0] ?? 0;
  const time: unknown = d.daily?.time;
  const rawDate = Array.isArray(time) ? time[0] : undefined;
  const date = typeof rawDate === "string" && ISO_DATE.test(rawDate) ? rawDate : undefined;
  return date ? { wmoCode, tempMaxC, tempMinC, date } : { wmoCode, tempMaxC, tempMinC };
}
