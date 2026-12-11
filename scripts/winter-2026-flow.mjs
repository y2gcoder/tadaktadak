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

const summarySql = readFileSync(new URL("./winter-2026-summary.sql", import.meta.url), "utf8");
const returnsSql = readFileSync(new URL("./winter-2026-returns.sql", import.meta.url), "utf8");
const returned = (db, id) => db.prepare(
  "select winter_2026_returned from participants where id = ?",
).get(id).winter_2026_returned;

function verifySummary() {
  const dir = new URL("../migrations/", import.meta.url);
  const migration = "0012_winter_2026_metrics.sql";
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const room = db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)");
    room.run("old", "00000001", EARLY);
    room.run("empty", "00000002", ROOM_START);
    room.run("solo", "00000003", ROOM_START);
    room.run("shared", "00000004", BEFORE);
    room.run("late", "00000005", OPEN);
    const member = db.prepare(`insert into participants (id, room_id, name, role, joined_at, removed_at)
      values (?, ?, '참여자', ?, ?, ?)`);
    member.run("old-owner", "old", "owner", EARLY, null);
    member.run("old-friend", "old", "member", EARLY, null);
    member.run("solo-owner", "solo", "owner", ROOM_START, null);
    member.run("shared-owner", "shared", "owner", BEFORE, null);
    member.run("moved", "shared", "member", BEFORE, LAST);
    member.run("deleted", "shared", "member", BEFORE, OPEN);
    member.run("new-friend", "shared", "member", OPEN, null);
    member.run("late-owner", "late", "owner", OPEN, null);
    const decoration = db.prepare(`insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
      values (?, ?, ?, 'ball', 100, 80, ?, ?)`);
    for (const [id, roomId, participantId, createdAt] of [
      ["old-owner", "old", "old-owner", BEFORE],
      ["old-friend", "old", "old-friend", BEFORE],
      ["solo-first", "solo", "solo-owner", ROOM_START],
      ["solo-second", "solo", "solo-owner", BEFORE],
      ["kept", "shared", "shared-owner", BEFORE],
      ["moved", "shared", "moved", BEFORE],
      ["deleted", "shared", "deleted", BEFORE],
      ["at-reveal", "shared", "moved", OPEN],
      ["after-reveal", "shared", "moved", AFTER],
    ]) {
      decoration.run(id, roomId, participantId, createdAt, createdAt);
    }
    const removeDecoration = db.prepare("delete from decorations where id = ?");
    removeDecoration.run("deleted");
    db.prepare("update decorations set x = 101, updated_at = ? where id = 'moved'").run(AFTER);

    const summary = db.prepare(summarySql);
    const expected = {
      rooms_created: 3, rooms_with_friends: 1, rooms_with_friends_rate: 1 / 3, friend_memberships: 2,
      rooms_with_surviving_pre_reveal_shared_decorations: 1,
    };
    assert.deepEqual({ ...summary.get() }, expected);

    db.exec(readFileSync(new URL(migration, dir), "utf8"));
    assert.deepEqual({ ...summary.get() }, expected);
    assert.equal(db.prepare("select count(*) as count from participants where winter_2026_returned = 0").get().count, 8);
    const returns = db.prepare(returnsSql);
    assert.deepEqual({ ...returns.get() }, { eligible_memberships: 3, returned_memberships: 0, membership_return_rate: 0 });
    db.prepare("update participants set winter_2026_returned = 1 where id = 'moved'").run();
    assert.deepEqual({ ...returns.get() }, { eligible_memberships: 3, returned_memberships: 1, membership_return_rate: 1 / 3 });

    removeDecoration.run("moved");
    assert.deepEqual({ ...summary.get() }, { ...expected, rooms_with_surviving_pre_reveal_shared_decorations: 0 });
  } finally {
    db.close();
  }
  console.log("ok    빈 방과 혼자 있는 방 포함, 공개 전 장식의 현재 잔존·삭제·이동·같은 멤버십 중복 구분");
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
    const summary = db.prepare(summarySql);
    const returnSummary = db.prepare(returnsSql);
    assert.deepEqual({ ...summary.get() }, {
      rooms_created: 0, rooms_with_friends: 0, rooms_with_friends_rate: null, friend_memberships: 0,
      rooms_with_surviving_pre_reveal_shared_decorations: 0,
    });
    assert.deepEqual({ ...returnSummary.get() }, { eligible_memberships: 0, returned_memberships: 0, membership_return_rate: null });
    const outsider = browser();
    const old = await create(outsider);
    now = ROOM_START;
    const owner = browser();
    const { me, room } = await create(owner);
    const otherRoom = await create(owner);
    assert.equal(room.createdAt, ROOM_START);
    assert.notEqual(me.id, otherRoom.me.id);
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
    await expect(await owner("POST", decorations, item), 201);
    await expect(await owner("POST", decorations, item), 200);
    assert.equal(summary.get().rooms_with_surviving_pre_reveal_shared_decorations, 0);
    await expect(await friendMember.meet("POST", decorations, decoration()), 201);
    assert.equal(summary.get().rooms_with_surviving_pre_reveal_shared_decorations, 1);
    await expect(await owner("POST", returns, {}), 204);
    assert.equal(returned(db, me.id), 0);
    const delayed = await expect(await owner("GET", roomPath), 200);
    now = OPEN;
    assert.equal((await delayed.json()).winter2026ReturnOpen, undefined);
    await expect(await owner("DELETE", `${roomPath}/participants/${removedMember.id}`), 200);
    assert.equal(db.prepare("select removed_at from participants where id = ?").get(removedMember.id).removed_at, OPEN);
    const newMember = await join(room.code);
    const lateOwner = browser();
    const lateRoom = await create(lateOwner);
    const newRoomState = await expect(await newMember.meet("GET", roomPath), 200);
    assert.equal((await newRoomState.json()).winter2026ReturnOpen, undefined);
    await expect(await newMember.meet("POST", returns, {}), 204);
    assert.equal(returned(db, newMember.id), 0);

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
      assert.equal(returned(db, id), 0);
    }
    assert.equal(returned(db, me.id), 0);

    db.exec(`create temp trigger fail_return before update of winter_2026_returned on participants
      begin select raise(abort, 'fixture'); end;`);
    await expect(await owner("POST", returns, {}), 500);
    await expect(await owner("GET", roomPath), 200);
    assert.equal(returned(db, me.id), 0);
    db.exec("drop trigger fail_return");

    const { personalCode } = await (await expect(await owner("GET", `${roomPath}/personal-code`), 200)).json();
    const secondDevice = browser();
    const reentry = await expect(await secondDevice("POST", "/api/rooms/reenter", { personalCode }), 200);
    assert.equal((await reentry.json()).winter2026ReturnOpen, true);
    assert.equal(returned(db, me.id), 0);
    const visits = await Promise.all([owner("POST", returns, {}), secondDevice("POST", returns, {})]);
    for (const visit of visits) await expect(visit, 204);
    assert.equal(returned(db, me.id), 1);
    const revisited = await expect(await owner("GET", roomPath), 200);
    assert.equal((await revisited.json()).winter2026ReturnOpen, true);

    now = AFTER;
    assert.equal(returned(db, otherRoom.me.id), 0);
    await expect(await owner("POST", `/api/rooms/${otherRoom.room.id}/winter-2026-return`, {}), 204);
    assert.equal(returned(db, otherRoom.me.id), 1);

    now = LAST;
    await expect(await closerMember.meet("POST", returns, {}), 204);
    assert.equal(returned(db, closerMember.id), 1);
    now = END;
    const closed = await expect(await exactEndMember.meet("GET", roomPath), 200);
    assert.equal((await closed.json()).winter2026ReturnOpen, undefined);
    await expect(await exactEndMember.meet("POST", returns, {}), 204);
    assert.equal(returned(db, exactEndMember.id), 0);
    now = "2026-12-27T15:00:00.001Z";
    await expect(await afterEndMember.meet("POST", returns, {}), 204);
    assert.equal(returned(db, afterEndMember.id), 0);
    assert.deepEqual({ ...summary.get() }, {
      rooms_created: 2, rooms_with_friends: 1, rooms_with_friends_rate: 0.5, friend_memberships: 5,
      rooms_with_surviving_pre_reveal_shared_decorations: 1,
    });
    assert.deepEqual({ ...returnSummary.get() }, { eligible_memberships: 6, returned_memberships: 3, membership_return_rate: 0.5 });
    console.log("ok    공개 뒤 3일간 방별 멤버십마다 한 번 집계, 조회·권한·다중 기기·같은 브라우저의 두 방 확인");
  } finally {
    db.close();
  }
}

verifySummary();
await verifyWorker();
