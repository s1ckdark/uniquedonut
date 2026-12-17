// API 라우트 공통 보호 장치: IP별 단기 횟수 제한(슬라이딩 윈도우)과
// D1 기반 일일 호출 수 상한. Pure/minimal module — Cloudflare 런타임 타입 의존 없음.

export interface D1Meta {
  changes?: number;
  changed_db?: boolean;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: D1Meta }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export type HandwritingDayColumn = "ai" | "album";

export const HANDWRITING_DAYS_SQL = `CREATE TABLE IF NOT EXISTS handwriting_days (
  day TEXT PRIMARY KEY,
  ai INTEGER NOT NULL DEFAULT 0,
  album INTEGER NOT NULL DEFAULT 0
)`;

const BUMP_SQL: Record<HandwritingDayColumn, string> = {
  ai: `INSERT INTO handwriting_days (day, ai) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET ai = ai + 1`,
  album: `INSERT INTO handwriting_days (day, album) VALUES (?, 1)
          ON CONFLICT(day) DO UPDATE SET album = album + 1`,
};

const READ_SQL: Record<HandwritingDayColumn, string> = {
  ai: "SELECT ai AS count FROM handwriting_days WHERE day = ?",
  album: "SELECT album AS count FROM handwriting_days WHERE day = ?",
};

export function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** windowMs 안에 key의 호출이 limit 미만이면 기록하고 true, 넘으면 false. */
export function slidingWindow(
  hits: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** handwriting_days의 해당 열을 1 올리고, cap 이하이면 true. */
export async function bumpDaily(
  db: Pick<D1Database, "prepare">,
  column: HandwritingDayColumn,
  cap: number,
  day: string = utcDay(),
): Promise<boolean> {
  await db.prepare(HANDWRITING_DAYS_SQL).run();
  await db.prepare(BUMP_SQL[column]).bind(day).run();
  const row = await db.prepare(READ_SQL[column]).bind(day).first<{ count: number }>();
  return (row?.count ?? 0) <= cap;
}

export const API_DAYS_SQL = `CREATE TABLE IF NOT EXISTS api_days (
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route)
)`;

const BUMP_ROUTE_SQL = `INSERT INTO api_days (day, route, count) VALUES (?, ?, 1)
       ON CONFLICT(day, route) DO UPDATE SET count = count + 1`;
const READ_ROUTE_SQL = "SELECT count FROM api_days WHERE day = ? AND route = ?";

/** api_days의 (day, route) 카운트를 1 올리고, cap 이하이면 true. */
export async function bumpRouteDay(
  db: Pick<D1Database, "prepare">,
  route: string,
  cap: number,
  day: string = utcDay(),
): Promise<boolean> {
  await db.prepare(API_DAYS_SQL).run();
  await db.prepare(BUMP_ROUTE_SQL).bind(day, route).run();
  const row = await db.prepare(READ_ROUTE_SQL).bind(day, route).first<{ count: number }>();
  return (row?.count ?? 0) <= cap;
}
