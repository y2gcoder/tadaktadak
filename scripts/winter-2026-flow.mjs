import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../dist/worker/index.js";
import { openClockD1 } from "./lib/clock-d1.mjs";

const ROOM_START = "2026-11-30T15:00:00.000Z";
const EARLY = "2026-11-30T14:59:59.999Z";
const BEFORE = "2026-12-24T14:59:59.999Z";
const OPEN = "2026-12-24T15:00:00.000Z";
const AFTER = "2026-12-24T15:00:00.001Z";
const LAST = "2026-12-27T14:59:59.999Z";
const END = "2026-12-27T15:00:00.000Z";

const bits = (db, id) => Object.values(db.prepare(
  "select winter_2026_decorated, winter_2026_returned from participants where id = ?",
).get(id));

function verifyMigration() {
  const dir = new URL("../migrations/", import.meta.url);
  const migration = "0012_winter_2026_metrics.sql";
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const room = db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)");
    room.run("old", "00000001", EARLY);
    room.run("eligible", "00000002", ROOM_START);
    const member = db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, '참여자', 'member', ?)");
    const decoration = db.prepare(`insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
      values (?, ?, ?, 'ball', 100, 80, ?, ?)`);
    for (const [id, roomId, createdAt] of [["old", "old", BEFORE], ["kept", "eligible", BEFORE],
      ["removed", "eligible", BEFORE], ["late", "eligible", OPEN]]) {
      member.run(id, roomId, ROOM_START);
      decoration.run(id, roomId, id, createdAt, createdAt);
    }
    db.prepare("delete from decorations where id = 'removed'").run();
    const startedAt = new Date().toISOString();
    db.exec(readFileSync(new URL(migration, dir), "utf8"));
    const coverage = db.prepare("select observed_from from winter_2026_metrics").get();
    assert.ok(coverage.observed_from >= startedAt && coverage.observed_from <= new Date().toISOString());
    assert.deepEqual(bits(db, "kept"), [1, 0]);
    for (const id of ["old", "removed", "late"]) assert.deepEqual(bits(db, id), [0, 0]);
  } finally {
    db.close();
  }
  console.log("ok    관측 시작 시각 기록, 시즌 방에서 현재 남아 있는 공개 전 장식만 복원");
}

async function expect(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  if (status === 204) {
    assert.equal(await response.text(), "");
    assert.equal(response.headers.getSetCookie().length, 0);
  }
  return response;
}

async function verifyWorker() {
  let now = EARLY;
  const { db, binding } = openClockD1(() => now);
  function browser() {
    let cookie;
    const ip = randomUUID();
    return async (method, path, body, headers) => {
      const response = await worker.fetch(new Request(`http://localhost${path}`, {
        method,
        headers: {
          "CF-Connecting-IP": ip,
          ...(cookie && { Cookie: cookie }),
          ...(body !== undefined && { "Content-Type": "application/json" }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), { DB: binding });
      cookie = response.headers.getSetCookie()[0]?.split(";")[0] ?? cookie;
      return response;
    };
  }
  const create = async (owner) => (await expect(await owner("POST", "/api/rooms", { name: "방장" }), 201)).json();
  const join = async (code, meet = browser()) => {
    const entry = await (await expect(await meet("POST", "/api/rooms/join", { code, name: "친구" }), 201)).json();
    return { meet, id: entry.me.id };
  };
  const decoration = () => ({ id: randomUUID(), kind: "ball", x: 100, y: 80 });
  try {
    const summary = db.prepare(readFileSync(new URL("./winter-2026-summary.sql", import.meta.url), "utf8"));
    db.prepare("update winter_2026_metrics set observed_from = ?").run(BEFORE);
    const outsider = browser();
    const old = await create(outsider);
    now = ROOM_START;
    const owner = browser();
    const { me, room } = await create(owner);
    assert.equal(room.createdAt, ROOM_START);
    const roomPath = `/api/rooms/${room.id}`;
    const decorations = `${roomPath}/decorations`;
    const returns = `${roomPath}/winter-2026-return`;
    now = BEFORE;
    const friendMember = await join(room.code);
    const closerMember = await join(room.code);
    const exactEndMember = await join(room.code);
    const afterEndMember = await join(room.code);
    const removedMember = await join(room.code);
    const item = decoration();
    await expect(await owner("POST", decorations, { ...item, x: 0 }), 400);
    await expect(await outsider("POST", decorations, item), 404);
    await expect(await owner("POST", decorations, item, { Origin: "https://example.test" }), 403);
    assert.deepEqual(bits(db, me.id), [0, 0]);
    await expect(await outsider("POST", `/api/rooms/${old.room.id}/decorations`, decoration()), 201);
    assert.deepEqual(bits(db, old.me.id), [0, 0]);
    await expect(await owner("POST", decorations, item), 201);
    await expect(await owner("POST", decorations, item), 200);
    await expect(await friendMember.meet("POST", decorations, item), 400);
    assert.deepEqual(bits(db, friendMember.id), [0, 0]);
    await expect(await owner("DELETE", `${decorations}/${item.id}`), 204);
    assert.deepEqual(bits(db, me.id), [1, 0]);
    await expect(await owner("POST", returns, {}), 204);
    assert.deepEqual(bits(db, me.id), [1, 0]);
    const delayed = await expect(await owner("GET", roomPath), 200);
    now = OPEN;
    assert.equal((await delayed.json()).winter2026ReturnOpen, undefined);
    await expect(await friendMember.meet("POST", decorations, decoration()), 201);
    await expect(await owner("DELETE", `${roomPath}/participants/${removedMember.id}`), 200);
    assert.equal(db.prepare("select removed_at from participants where id = ?").get(removedMember.id).removed_at, OPEN);
    const newMember = await join(room.code);
    const lateOwner = browser();
    const lateRoom = await create(lateOwner);
    const newRoomState = await expect(await newMember.meet("GET", roomPath), 200);
    assert.equal((await newRoomState.json()).winter2026ReturnOpen, undefined);
    await expect(await newMember.meet("POST", returns, {}), 204);
    assert.deepEqual(bits(db, newMember.id), [0, 0]);
    assert.deepEqual(bits(db, friendMember.id), [0, 0]);

    const openRoomState = await expect(await owner("GET", roomPath), 200);
    assert.equal((await openRoomState.json()).winter2026ReturnOpen, true);
    await expect(await owner("GET", decorations), 200);
    await expect(await owner("GET", returns), 404);
    await expect(await browser()("POST", returns, {}), 404);
    await expect(await outsider("POST", returns, {}), 404);
    await expect(await owner("POST", returns, {}, { Origin: "https://example.test" }), 403);
    await expect(await owner("POST", returns, undefined), 400);
    await expect(await owner("POST", returns, { participantId: friendMember.id }), 400);
    await expect(await outsider("POST", `/api/rooms/${old.room.id}/winter-2026-return`, {}), 204);
    await expect(await lateOwner("POST", `/api/rooms/${lateRoom.room.id}/winter-2026-return`, {}), 204);
    await expect(await removedMember.meet("POST", returns, {}), 404);
    db.prepare(`update browser_sessions set created_at = '2000-01-01T00:00:00.000Z'
      where id in (select session_id from participant_sessions where participant_id = ?)`).run(friendMember.id);
    await expect(await friendMember.meet("POST", returns, {}), 404);
    for (const id of [old.me.id, lateRoom.me.id, friendMember.id, removedMember.id]) {
      assert.deepEqual(bits(db, id), [0, 0]);
    }
    assert.deepEqual(bits(db, me.id), [1, 0]);

    db.exec(`create temp trigger fail_return before update of winter_2026_returned on participants
      begin select raise(abort, 'fixture'); end;`);
    await expect(await owner("POST", returns, {}), 500);
    await expect(await owner("GET", roomPath), 200);
    assert.deepEqual(bits(db, me.id), [1, 0]);
    db.exec("drop trigger fail_return");

    const { personalCode } = await (await expect(await owner("GET", `${roomPath}/personal-code`), 200)).json();
    const secondDevice = browser();
    const reentry = await expect(await secondDevice("POST", "/api/rooms/reenter", { personalCode }), 200);
    assert.equal((await reentry.json()).winter2026ReturnOpen, true);
    assert.deepEqual(bits(db, me.id), [1, 0]);
    const visits = await Promise.all([owner("POST", returns, {}), secondDevice("POST", returns, {})]);
    for (const visit of visits) await expect(visit, 204);
    assert.deepEqual(bits(db, me.id), [1, 1]);
    const revisited = await expect(await owner("GET", roomPath), 200);
    assert.equal((await revisited.json()).winter2026ReturnOpen, true);

    now = AFTER;
    await expect(await closerMember.meet("POST", decorations, decoration()), 201);
    assert.deepEqual(bits(db, closerMember.id), [0, 0]);
    console.log("ok    시즌 방에서 공개 직전의 성공한 장식 추가만 표시, 거절·재시도·삭제·공개 정각과 이후 확인");

    now = LAST;
    await expect(await closerMember.meet("POST", returns, {}), 204);
    assert.deepEqual(bits(db, closerMember.id), [0, 1]);
    now = END;
    const closed = await expect(await exactEndMember.meet("GET", roomPath), 200);
    assert.equal((await closed.json()).winter2026ReturnOpen, undefined);
    await expect(await exactEndMember.meet("POST", returns, {}), 204);
    assert.deepEqual(bits(db, exactEndMember.id), [0, 0]);
    now = "2026-12-27T15:00:00.001Z";
    await expect(await afterEndMember.meet("POST", returns, {}), 204);
    assert.deepEqual(bits(db, afterEndMember.id), [0, 0]);
    assert.deepEqual({ ...summary.get() }, {
      observed_from_utc: BEFORE, rooms_created: 1, friend_memberships: 5, rooms_with_friends: 1,
      rooms_decorated_together: 0, observed_rooms_with_friends: 0, observed_rooms_decorated_together: 0,
      eligible_memberships: 5, returned_memberships: 2,
    });
    console.log("ok    권한 있는 멤버십의 공개 정각부터 3일간 재방문만 표시, 조회·권한·다중 기기·신규 가입 경계 확인");
  } finally {
    db.close();
  }
}

verifyMigration();
await verifyWorker();
