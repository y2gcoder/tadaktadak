#!/usr/bin/env node
// 옷장 색 저장(#116). smoke.sh가 실행한다.
// 1) 기존 방 데이터를 담은 SQLite에 0013을 적용해 참여자·세션·장식이 그대로이고 색은 비어 있는지, check가 24색 밖을 막는지 본다.
//    이어 0014를 적용해 색 저장 순번(color_revision)이 모두 0으로 시작하고 다른 열은 그대로인지 본다.
// 2) 띄운 Worker·임시 D1에서 내 색만 바뀌는지, 다른 참여자·다른 방·세션 없음·다른 출처·24색 밖 값을 거절하는지,
//    null로 기본 색에 돌아가는지, 새로고침·개인 코드 재입장 뒤에도 남는지, 친구가 읽는 방 상태에 보이는지, 내보낸 참여자는 못 바꾸는지 본다.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { HERO_COLOR_IDS } from "../shared/hero-colors.ts";

const [base] = process.argv.slice(2);
assert.ok(base, "사용법: node scripts/participant-color-flow.mjs <base-url>");

function verifyMigration() {
  const dir = new URL("../migrations/", import.meta.url);
  const migration = "0013_participant_colors.sql";
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const date = "2026-12-01T00:00:00.000Z";
    db.exec(`
      insert into rooms (id, code, created_at) values ('room', '12345678', '${date}');
      insert into browser_sessions (id, token_hash, created_at) values ('session', 'hash', '${date}');
      insert into participants (id, room_id, name, role, joined_at) values
        ('owner', 'room', '방장', 'owner', '${date}'), ('friend', 'room', '친구', 'member', '${date}');
      insert into participant_sessions (session_id, room_id, participant_id, created_at) values ('session', 'room', 'owner', '${date}');
      insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
        values ('decoration', 'room', 'friend', 'star', 100, 80, '${date}', '${date}');
    `);
    const snapshot = () => ({
      participants: db.prepare("select id, room_id, name, role, joined_at, removed_at from participants order by id").all(),
      sessions: db.prepare("select * from participant_sessions").all(),
      decorations: db.prepare("select * from decorations").all(),
    });
    const before = snapshot();

    db.exec(readFileSync(new URL(migration, dir), "utf8"));
    assert.deepEqual(snapshot(), before, "기존 참여자·세션·장식이 그대로");
    assert.deepEqual(db.prepare("select id, color from participants order by id").all().map((row) => ({ ...row })), [
      { id: "friend", color: null }, { id: "owner", color: null },
    ]);
    const save = db.prepare("update participants set color = ? where id = 'owner'");
    for (const color of HERO_COLOR_IDS) save.run(color);
    for (const color of ["purple", "ROSE", "", "#ce666c"]) assert.throws(() => save.run(color), /CHECK constraint failed/, color);
    save.run(null);
    console.log("ok    0013 마이그레이션: 기존 방 데이터 그대로, 색은 비어 있고 24색만 저장");
    const withColors = db.prepare("select * from participants order by id").all();
    db.exec(readFileSync(new URL("0014_participant_color_revision.sql", dir), "utf8"));
    const after = db.prepare("select * from participants order by id").all();
    assert.deepEqual(after.map(({ color_revision: _revision, ...row }) => row), withColors.map((row) => ({ ...row })), "다른 열은 그대로");
    assert.deepEqual(after.map(({ color_revision }) => color_revision), [0, 0], "색 저장 순번은 0부터");
    console.log("ok    0014 마이그레이션: 참여자 행 그대로, 색 저장 순번은 0부터");
  } finally {
    db.close();
  }
}

function browser() {
  const ip = `2001:db8:${randomBytes(12).toString("hex").match(/.{4}/g).join(":")}`;
  let cookie;
  return async (method, path, body, extraHeaders) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        "CF-Connecting-IP": ip,
        ...(cookie && { Cookie: cookie }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const next = response.headers.getSetCookie()[0]?.split(";")[0];
    if (next) cookie = next;
    return response;
  };
}

async function data(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  return response.json();
}

async function denied(response, status, error) {
  assert.deepEqual(await data(response, status), { error });
}

const colors = (state) => Object.fromEntries(state.participants.map(({ name, color }) => [name, color]));

async function verifyWorker() {
  const owner = browser();
  const friend = browser();
  const foreign = browser();
  const anonymous = browser();
  const created = await data(await owner("POST", "/api/rooms", { name: "옷장 방장" }), 201);
  const room = `/api/rooms/${created.room.id}`;
  const color = `${room}/color`;
  const joined = await data(await friend("POST", "/api/rooms/join", { code: created.room.code, name: "옷장 친구" }), 201);
  const foreignRoom = await data(await foreign("POST", "/api/rooms", { name: "다른 방장" }), 201);
  const ownerElsewhere = await data(await owner("POST", "/api/rooms/join", { code: foreignRoom.room.code, name: "옷장 방장" }), 201);
  assert.deepEqual(colors(joined), { "옷장 방장": null, "옷장 친구": null }, "처음에는 모두 고르지 않음");

  assert.equal(joined.me.colorRevision, 0, "처음 색 저장 순번은 0");
  const saved = await data(await owner("POST", color, { color: "navy" }), 200);
  assert.deepEqual(saved, { color: "navy", colorRevision: 1 }, "응답은 저장한 색과 그 저장의 순번뿐");
  const afterSave = await data(await friend("GET", room), 200);
  assert.deepEqual(colors(afterSave), { "옷장 방장": "navy", "옷장 친구": null });
  assert.deepEqual(afterSave.participants.map(({ colorRevision }) => colorRevision), [1, 0], "방 상태의 참여자마다 순번");
  console.log("ok    내 색만 저장되고 친구가 읽는 방 상태에도 보인다");

  for (const body of [{ color: "purple" }, { color: "#5079c0" }, { color: "NAVY" }, { color: "" }, {}, { color: "rose", participantId: joined.me.id }]) {
    await denied(await owner("POST", color, body), 400, "invalid_color");
  }
  await denied(await owner("POST", color, "not json"), 400, "invalid_request");
  await denied(await owner("POST", color, { color: "rose" }, { Origin: "https://example.test" }), 403, "forbidden_origin");
  await denied(await anonymous("POST", color, { color: "rose" }), 404, "room_not_found");
  await denied(await foreign("POST", color, { color: "rose" }), 404, "room_not_found");
  await denied(await friend("POST", `/api/rooms/${foreignRoom.room.id}/color`, { color: "rose" }), 404, "room_not_found");
  assert.deepEqual(colors(await data(await owner("GET", room), 200)), { "옷장 방장": "navy", "옷장 친구": null });
  assert.deepEqual(colors(await data(await foreign("GET", `/api/rooms/${foreignRoom.room.id}`), 200)), { "다른 방장": null, "옷장 방장": null });
  console.log("ok    24색 밖·다른 참여자 지정·다른 출처·세션 없음·다른 방은 거절하고 아무 색도 바뀌지 않는다");

  for (const [i, each] of HERO_COLOR_IDS.entries()) {
    assert.deepEqual(await data(await friend("POST", color, { color: each }), 200), { color: each, colorRevision: i + 1 }, "저장할 때마다 순번이 1씩 오른다");
  }
  await data(await friend("POST", color, { color: "lime" }), 200);
  assert.deepEqual(colors(await data(await owner("GET", room), 200)), { "옷장 방장": "navy", "옷장 친구": "lime" });
  console.log("ok    24색 모두 저장되고, 같은 색을 여럿이 골라도 된다");
  const cleared = await data(await friend("POST", color, { color: null }), 200);
  assert.equal(cleared.color, null);
  assert.equal((await data(await friend("GET", room), 200)).me.colorRevision, cleared.colorRevision, "방 상태의 내 순번은 마지막 저장의 순번");
  assert.deepEqual(colors(await data(await owner("GET", room), 200)), { "옷장 방장": "navy", "옷장 친구": null });
  await data(await friend("POST", color, { color: "lime" }), 200);
  console.log("ok    null을 보내면 고른 색을 지워 기본 색으로 돌아가고, 다시 고를 수 있다");

  const { personalCode } = await data(await owner("GET", `${room}/personal-code`), 200);
  const secondDevice = browser();
  const recovered = await data(await secondDevice("POST", "/api/rooms/reenter", { personalCode }), 200);
  assert.equal(recovered.me.color, "navy", "개인 코드로 다른 브라우저에서 들어와도 고른 색");
  assert.equal((await data(await owner("GET", room), 200)).me.color, "navy", "새로고침 뒤에도 고른 색");
  const mine = (await data(await owner("GET", "/api/me/rooms"), 200)).rooms;
  assert.deepEqual(mine.map(({ id, me }) => [id, me.color]).sort(), [[created.room.id, "navy"], [ownerElsewhere.room.id, null]].sort());
  const before = (await data(await owner("GET", room), 200)).me.colorRevision;
  const fromSecond = await data(await secondDevice("POST", color, { color: "berry" }), 200);
  assert.equal(fromSecond.colorRevision, before + 1, "다른 기기의 저장도 같은 참여자의 순번을 올린다");
  const again = await data(await owner("GET", room), 200);
  assert.equal(again.me.color, "berry", "다른 기기에서 바꾼 색이 이 기기에도");
  assert.equal(again.me.colorRevision, fromSecond.colorRevision);
  console.log("ok    새로고침·다른 기기·개인 코드 재입장에서 같은 색, 다른 방의 내 색은 따로");

  await data(await owner("DELETE", `${room}/participants/${joined.me.id}`), 200);
  await denied(await friend("POST", color, { color: "rose" }), 404, "room_not_found");
  console.log("ok    내보낸 참여자는 색을 바꾸지 못한다");
}

verifyMigration();
await verifyWorker();
