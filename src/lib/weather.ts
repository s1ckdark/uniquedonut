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

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CITY_MAX = 80;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isCoord(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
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
