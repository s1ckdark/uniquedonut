import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  utcDay,
  type D1Database,
  type D1PreparedStatement,
} from "./api-guards";

/** 단위 테스트용 메모리 D1 스텁 — handwriting_days의 두 열만 흉내 낸다. */
function fakeDaysDb(): { db: D1Database; rows: Map<string, { ai: number; album: number }> } {
  const rows = new Map<string, { ai: number; album: number }>();
  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      let bound: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          bound = values;
          return stmt;
        },
        async run() {
          if (query.includes("CREATE TABLE")) return { success: true };
          const day = String(bound[0]);
          const cur = rows.get(day) ?? { ai: 0, album: 0 };
          if (query.includes("SET ai = ai + 1")) cur.ai += 1;
          else if (query.includes("SET album = album + 1")) cur.album += 1;
          rows.set(day, cur);
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          const day = String(bound[0]);
          const cur = rows.get(day);
          if (!cur) return null;
          if (query.includes("SELECT ai AS count")) return { count: cur.ai } as T;
          if (query.includes("SELECT album AS count")) return { count: cur.album } as T;
          return null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
  };
  return { db, rows };
}

test("slidingWindow: allows up to limit inside the window and blocks the next", () => {
  const hits = new Map<string, number[]>();
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 1000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 2000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 3000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 3, 60_000, 4000), false);
  // another key has its own budget
  assert.equal(slidingWindow(hits, "2.2.2.2", 3, 60_000, 4000), true);
});

test("slidingWindow: forgets timestamps once they fall outside windowMs", () => {
  const hits = new Map<string, number[]>();
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 1000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 5000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 9999), false);
  // at t = 11000, the hit from t = 1000 has expired (11000 - 1000 >= 10000)
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 11_000), true);
  assert.equal(slidingWindow(hits, "1.1.1.1", 2, 10_000, 11_001), false);
});

test("bumpDaily: increments only the requested column and reports when over cap", async () => {
  const { db, rows } = fakeDaysDb();
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "ai", 2, "2026-12-08"), false);
  // album column on the same day is untouched
  assert.equal(await bumpDaily(db, "album", 1, "2026-12-08"), true);
  assert.equal(await bumpDaily(db, "album", 1, "2026-12-08"), false);
  assert.deepEqual(rows.get("2026-12-08"), { ai: 3, album: 2 });
});

test("clientIp: prefers cf-connecting-ip, falls back to first x-forwarded-for, else unknown", () => {
  const r1 = new Request("https://example.com", {
    headers: { "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" },
  });
  assert.equal(clientIp(r1), "9.9.9.9");
  const r2 = new Request("https://example.com", {
    headers: { "x-forwarded-for": " 1.1.1.1 , 2.2.2.2 " },
  });
  assert.equal(clientIp(r2), "1.1.1.1");
  assert.equal(clientIp(new Request("https://example.com")), "unknown");
});

test("utcDay: formats YYYY-MM-DD in UTC", () => {
  assert.equal(utcDay(new Date("2026-12-08T23:59:59Z")), "2026-12-08");
});
