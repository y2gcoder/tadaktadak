// 검증 전용: node:sqlite에 migrations/를 모두 적용하고 D1 바인딩처럼 쓰게 하는 어댑터.
// 서버 시각만 바꾼다. Worker의 카드 판정은 SQL의 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')로 D1 시각을 읽으므로,
// 그 함수를 clock()이 돌려주는 값으로 바꿔 끼운다. Worker 코드와 배포물에는 시각을 바꾸는 경로가 없다.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);

export function openClockD1(clock, path = ":memory:") {
  const db = new DatabaseSync(path);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  db.function("strftime", (format, source) => {
    if (format !== "%Y-%m-%dT%H:%M:%fZ" || source !== "now") throw new Error("검증 어댑터는 현재 시각 형식만 지원합니다");
    return clock();
  });

  const plain = (row) => (row ? { ...row } : null);
  const prepare = (sql) => {
    const statement = db.prepare(sql);
    const bound = (args) => ({
      async first(column) {
        const row = plain(statement.get(...args));
        return column ? (row?.[column] ?? null) : row;
      },
      async all() {
        return { results: statement.all(...args).map(plain), success: true, meta: {} };
      },
      async run() {
        const { changes } = statement.run(...args);
        return { results: [], success: true, meta: { changes } };
      },
      exec() {
        if (statement.columns().length) return { results: statement.all(...args).map(plain), success: true, meta: {} };
        const { changes } = statement.run(...args);
        return { results: [], success: true, meta: { changes } };
      },
    });
    return { ...bound([]), bind: (...args) => bound(args) };
  };
  const binding = {
    prepare,
    // D1 batch처럼 한 트랜잭션으로 실행하고 하나라도 실패하면 모두 되돌린다.
    async batch(statements) {
      db.exec("begin");
      try {
        const results = statements.map((statement) => statement.exec());
        db.exec("commit");
        return results;
      } catch (error) {
        db.exec("rollback");
        throw error;
      }
    },
  };
  return { db, binding };
}
