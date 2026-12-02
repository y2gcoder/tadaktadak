// 검증 전용 임시 D1에 0006까지 적용하고 기존 글 선물을 남긴 뒤, 전체 마이그레이션을 적용한다.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "tadak-gift-migration-"));
const state = join(scratch, "state");
const config = join(scratch, "wrangler.json");
const migrations = join(scratch, "migrations");
const wrangler = (action, ...args) => execFileSync("./node_modules/.bin/wrangler", [
  "d1", ...action, "DB", "--local", "--persist-to", state, ...args,
], { encoding: "utf8" });
const query = (sql) => JSON.parse(wrangler(["execute"], "--json", "--command", sql))[0].results;
const room = "00000000-0000-4000-8000-000000000058";
const otherRoom = "00000000-0000-4000-8000-000000000059";
const owner = "00000000-0000-4000-8000-00000000005a";
const friend = "00000000-0000-4000-8000-00000000005b";
const decoration = "00000000-0000-4000-8000-00000000005c";
const date = "2026-11-30T10:00:00.000Z";
const old = [
  { id: "c".repeat(32), sender_id: owner, body: "먼저 남긴 글 🕯", created_at: date },
  { id: "a".repeat(32), sender_id: friend, body: "친구가 남긴 글", created_at: "2026-11-30T10:01:00.000Z" },
  { id: "b".repeat(32), sender_id: owner, body: "줄을 나눈\n글 선물", created_at: "2026-11-30T10:01:00.000Z" },
];
const insert = ({ id, sender_id, body, created_at }, item) =>
  `insert into gifts (id, room_id, sender_id, body, created_at${item ? ", item" : ""})
   values ('${id}', '${room}', '${sender_id}', '${body}', '${created_at}'${item ? `, '${item}'` : ""})`;
const select = "select g.id, g.sender_id, g.body, g.created_at";
const sorted = `from gifts g where g.room_id = '${room}' order by g.created_at, g.id`;
const indexes = () => query("PRAGMA index_list(gifts)");
const foreignKeys = () => query("PRAGMA foreign_key_list(gifts)");

try {
  mkdirSync(migrations);
  for (const file of readdirSync("migrations").filter((name) => name.endsWith(".sql") && name < "0007")) {
    copyFileSync(join("migrations", file), join(migrations, file));
  }
  writeFileSync(config, JSON.stringify({ d1_databases: [{ binding: "DB", database_name: "tadaktadak", migrations_dir: "migrations" }] }));
  wrangler(["migrations", "apply"], "--config", config);
  wrangler(["execute"], "--command", `
    insert into rooms (id, code, created_at) values ('${room}', '87654321', '${date}'), ('${otherRoom}', '87654322', '${date}');
    insert into participants (id, room_id, name, role, joined_at) values
      ('${owner}', '${room}', '시험 방장', 'owner', '${date}'), ('${friend}', '${room}', '시험 친구', 'member', '${date}');
    insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
      values ('${decoration}', '${room}', '${friend}', 'star', 100, 80, '${date}', '${date}');
    ${[old[2], old[1], old[0]].map((gift) => insert(gift)).join(";\n")};
  `);
  const beforeIndexes = indexes();
  const beforeKeys = foreignKeys();
  const beforeDecoration = query("select * from decorations");
  assert.deepEqual(query(`${select} ${sorted}`), old);

  wrangler(["migrations", "apply"]);
  assert.equal(query("PRAGMA table_info(gifts)").some(({ name }) => name === "item"), true, "선물 종류 열이 추가됨");
  assert.deepEqual(query(`${select}, g.item ${sorted}`), old.map((gift) => ({ ...gift, item: null })));
  assert.equal(beforeDecoration.length, 1);
  assert.deepEqual(query("select * from decorations"), beforeDecoration);
  assert.deepEqual(indexes(), beforeIndexes);
  assert.deepEqual(query("PRAGMA index_info(gifts_room)").map(({ name }) => name), ["room_id", "created_at", "id"]);
  assert.deepEqual(foreignKeys(), beforeKeys);
  assert.deepEqual(query("PRAGMA foreign_key_check"), []);

  // 같은 DB에서 구형 Worker의 INSERT·SELECT 형식도 유지된다. 새 행 하나는 짧은 한마디가 없는 경우다.
  const legacy = { ...old[2], id: "d".repeat(32), body: "마이그레이션 뒤 열린 옛 화면" };
  const item = { ...old[2], id: "e".repeat(32), body: " " };
  const badForeignKey = insert({ ...legacy, id: "f".repeat(32) }).replace(room, otherRoom);
  const reject = (sql, error) => {
    assert.throws(() => execFileSync("./node_modules/.bin/wrangler", [
      "d1", "execute", "DB", "--local", "--persist-to", state, "--command", sql,
    ], { stdio: "pipe" }), (failure) => error.test(failure.stderr.toString()));
  };
  reject(badForeignKey, /FOREIGN KEY constraint failed/i);
  reject(insert(item, "unknown"), /CHECK constraint failed/i);
  wrangler(["execute"], "--command", `${insert(legacy)}; ${insert(item, "star")};`);
  assert.deepEqual(query(`${select} ${sorted}`), [...old, legacy, item]);
  assert.deepEqual(query(`${select}, g.item ${sorted}`), [...old, legacy, item].map((gift) => ({
    ...gift, item: gift === item ? "star" : null,
  })));

  wrangler(["execute"], "--command", `update participants set removed_at = '${date}' where id = '${friend}'`);
  const visible = sorted.replace("order by", "and exists (select 1 from participants where id = g.sender_id and room_id = g.room_id and removed_at is null) order by");
  assert.deepEqual(query(`${select} ${visible}`), [old[0], old[2], legacy, item]);
  assert.equal(query("select count(*) as n from gifts")[0].n, 5);
  console.log("ok    임시 D1의 0006 기존 행 → 확장 마이그레이션: 글·정렬 보존, 인덱스·외래 키 유지, 이전 쓰기/읽기, 내보내기 뒤 숨김");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
