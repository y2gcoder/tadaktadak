#!/usr/bin/env node
// A local Worker with temporary D1: memberships, binary contract, ordering and concurrent capacity.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PHOTO_BYTES, PHOTO_COLORS, PHOTO_LIMIT, PHOTO_TYPE } from "../shared/photos.ts";

const [base] = process.argv.slice(2);
assert.ok(base, "사용법: node scripts/photo-flow.mjs <base-url>");
const badOrigin = { Origin: "https://other.example" };
const bytes = (color) => new Uint8Array(PHOTO_BYTES).fill(color);

function browser(ip) {
  let cookie;
  return async (method, path, body, extra = {}) => {
    const binary = body instanceof Uint8Array || body instanceof ReadableStream;
    const response = await fetch(base + path, {
      method,
      headers: {
        "CF-Connecting-IP": ip,
        ...(cookie && { Cookie: cookie }),
        ...(body && { "Content-Type": binary ? PHOTO_TYPE : "application/json" }),
        ...(method !== "GET" && { Origin: new URL(base).origin }),
        ...extra,
      },
      body: binary ? body : body && JSON.stringify(body),
      ...(body instanceof ReadableStream && { duplex: "half" }),
    });
    const next = response.headers.getSetCookie()[0]?.split(";")[0];
    if (next) cookie = next;
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return response;
  };
}

async function json(response, status) {
  assert.equal(response.status, status);
  return response.json();
}

async function denied(response, status, error) {
  assert.deepEqual(await json(response, status), { error });
}

function upgrade() {
  const db = new DatabaseSync(":memory:");
  try {
    const migrations = new URL("../migrations/", import.meta.url);
    const files = readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files.filter((file) => file < "0008_photos.sql")) {
      db.exec(readFileSync(new URL(file, migrations), "utf8"));
    }
    db.exec(`insert into rooms (id, code, created_at) values ('room', '12345678', 'then');
             insert into participants (id, room_id, name, role, joined_at) values ('owner', 'room', '방장', 'owner', 'then');`);
    db.exec(readFileSync(new URL("0008_photos.sql", migrations), "utf8"));
    assert.equal(db.prepare("select count(*) as n from rooms").get().n, 1);
    assert.equal(db.prepare("select count(*) as n from participants").get().n, 1);
    assert.equal(db.prepare("select count(*) as n from photos").get().n, 0);
    const insert = db.prepare("insert into photos(id, room_id, author_id, pixels) values ('photo', 'room', ?, ?)");
    assert.throws(() => insert.run("owner", new Uint8Array(1)), /CHECK constraint/);
    assert.throws(() => insert.run("stranger", bytes(0)), /FOREIGN KEY/);
    insert.run("owner", bytes(0));
    db.exec("update participants set removed_at = 'later' where id = 'owner'");
    const retired = db.prepare("select pixels from photos where id = 'photo'").get();
    assert.equal(retired.pixels, null);
    console.log("ok    기존 방을 보존하는 추가 마이그레이션, BLOB 고정 길이·외래 키, 내보내기 뒤 픽셀 제거");
  } finally {
    db.close();
  }
}

upgrade();
const owner = browser("2001:db8:67::1");
const author = browser("2001:db8:67::2");
const member = browser("2001:db8:67::3");
const outsider = browser("2001:db8:67::4");
const anonymous = browser("2001:db8:67::5");
const { room, me: host } = await json(await owner("POST", "/api/rooms", { name: "액자 방장" }), 201);
const { me: artist } = await json(await author("POST", "/api/rooms/join", { name: "사진 올린 친구", code: room.code }), 201);
await json(await member("POST", "/api/rooms/join", { name: "사진 보는 친구", code: room.code }), 201);
const other = (await json(await outsider("POST", "/api/rooms", { name: "다른 방장" }), 201)).room;
const roomPath = `/api/rooms/${room.id}`;
const path = (id) => `${roomPath}/photos/${id}`;
const list = async (caller) => (await json(await caller("GET", roomPath), 200)).photos;
const put = (caller, id, color = 0) => caller("PUT", path(id), bytes(color));
assert.deepEqual(await list(owner), []);

const id = randomUUID();
await denied(await owner("PUT", path(id), new Uint8Array(PHOTO_BYTES - 1)), 400, "invalid_photo");
await denied(await owner("PUT", path(id), bytes(PHOTO_COLORS)), 400, "invalid_photo");
await denied(await owner("PUT", path(id), { name: "original.jpg", pixels: [] }), 400, "invalid_photo");
await denied(await owner("PUT", path(id), new Uint8Array(PHOTO_BYTES + 1)), 413, "invalid_photo");
const chunked = new ReadableStream({
  start(controller) {
    controller.enqueue(bytes(5));
    controller.enqueue(new Uint8Array(1));
    controller.close();
  },
});
await denied(await owner("PUT", path(id), chunked), 413, "invalid_photo");
await denied(await owner("PUT", path(id), bytes(0), badOrigin), 403, "forbidden_origin");
await denied(await anonymous("PUT", path(id), bytes(0)), 404, "room_not_found");
await denied(await outsider("PUT", path(id), bytes(0)), 404, "room_not_found");
assert.deepEqual(await list(member), []);
console.log("ok    출처·세션·다른 방·잘못된 팔레트/길이/형식 및 길이 미표기 초과 본문 거절");

const writes = await Promise.all([put(author, id, 3), put(author, id, 3)]);
assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 201]);
assert.deepEqual(await list(owner), [{ id, authorId: artist.id }]);
await denied(await put(author, id, 4), 409, "photo_conflict");
await denied(await put(member, id, 3), 409, "photo_conflict");
const photo = await member("GET", path(id));
assert.equal(photo.status, 200);
assert.equal(photo.headers.get("Content-Type"), PHOTO_TYPE);
assert.equal(photo.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
assert.deepEqual(new Uint8Array(await photo.arrayBuffer()), bytes(3));
await denied(await owner("GET", path(id), undefined, badOrigin), 403, "forbidden_origin");
await denied(await owner("GET", path(id), undefined, { "Sec-Fetch-Site": "same-site" }), 403, "forbidden_origin");
await denied(await owner("DELETE", path(id), undefined, badOrigin), 403, "forbidden_origin");
await denied(await outsider("GET", path(id)), 404, "photo_not_found");
await denied(await anonymous("GET", path(id)), 404, "room_not_found");
await denied(await outsider("GET", `/api/rooms/${other.id}/photos/${id}`), 404, "photo_not_found");
await denied(await member("DELETE", path(id)), 403, "photo_forbidden");
await denied(await outsider("DELETE", path(id)), 404, "room_not_found");
console.log("ok    멤버만 바이너리 한 장, 메타데이터만 방 상태로, 같은 추가 재시도 동시 실행에도 한 장");

const expected = [{ id, authorId: artist.id }];
for (let i = 0; i < PHOTO_LIMIT - 2; i++) {
  const next = randomUUID();
  expected.unshift({ id: next, authorId: host.id });
  assert.deepEqual(await json(await put(owner, next, 13), 201), { photos: expected });
}
const last = [id, ...Array.from({ length: 8 }, () => randomUUID())];
const race = await Promise.all(last.map((photoId, i) => put(i === 0 || i % 2 ? author : owner, photoId, i === 0 ? 3 : 14)));
assert.equal(race[0].status, 200, "재시도는 6장 상한 직전이나 직후에도 성공");
const winners = race.map(({ status }, i) => status === 201 ? i : -1).filter((i) => i > 0);
assert.equal(winners.length, 1);
const [winner] = winners;
for (const [i, response] of race.entries()) {
  if (i !== 0 && i !== winner) await denied(response, 409, "photo_limit");
}
expected.unshift({ id: last[winner], authorId: winner % 2 ? artist.id : host.id });
assert.equal(expected.length, PHOTO_LIMIT);
assert.deepEqual(await list(owner), expected);
assert.deepEqual(await list(member), expected);
assert.deepEqual(await json(await put(author, id, 3), 200), { photos: expected });
console.log("ok    마지막 자리에 두 참여자가 동시에 써도 정확히 한 장, 최신 저장 순서와 응답 유실 재전송");

expected.splice(expected.findIndex((photo) => photo.id === id), 1);
assert.deepEqual(await json(await author("DELETE", path(id)), 200), { photos: expected });
assert.deepEqual(await json(await author("DELETE", path(id)), 200), { photos: expected });
await denied(await member("GET", path(id)), 404, "photo_not_found");
await denied(await put(author, id, 3), 409, "photo_conflict");

const extra = randomUUID();
await json(await put(author, extra, 7), 201);
assert.deepEqual(await json(await owner("DELETE", path(extra)), 200), { photos: expected });
const kicked = randomUUID();
await json(await put(author, kicked, 7), 201);
const active = expected.filter(({ authorId }) => authorId !== artist.id);
const changed = await json(await owner("DELETE", `${roomPath}/participants/${artist.id}`), 200);
assert.deepEqual(changed.photos, active);
assert.deepEqual(await list(member), active);
await denied(await author("GET", path(kicked)), 404, "photo_not_found");
await denied(await member("GET", path(kicked)), 404, "photo_not_found");
await denied(await put(author, randomUUID()), 404, "room_not_found");
await denied(await author("DELETE", path(kicked)), 404, "room_not_found");
for (let i = active.length; i < PHOTO_LIMIT; i++) await json(await put(owner, randomUUID()), 201);
assert.equal((await list(member)).length, PHOTO_LIMIT);
console.log("ok    작성자와 방장 내리기·내린 ID 재사용 거절, 내보낸 참여자의 사진 숨김 및 빈자리 사용");
