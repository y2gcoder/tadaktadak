#!/usr/bin/env node
// A local Worker with temporary D1 and R2: memberships, binary contract, ordering and concurrent capacity.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PHOTO_BYTES, PHOTO_COLORS, PHOTO_LIMIT, PHOTO_TYPE } from "../shared/photos.ts";

const [base, state] = process.argv.slice(2);
assert.ok(base && state, "사용법: node scripts/photo-flow.mjs <base-url> <임시 상태>");
const badOrigin = { Origin: "https://other.example" };
const bytes = (color) => new Uint8Array(PHOTO_BYTES).fill(color);
const detailType = "application/vnd.tadaktadak.pixel-photo.v2";
const v2 = (width, height, color = 14) => {
  const body = new Uint8Array(PHOTO_BYTES + 4 + width * height);
  const header = new DataView(body.buffer, PHOTO_BYTES, 4);
  header.setUint16(0, width);
  header.setUint16(2, height);
  body.fill(color, PHOTO_BYTES + 4);
  return body;
};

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
    insert.run("owner", bytes(7));
    db.exec(readFileSync(new URL("0009_photo_details.sql", migrations), "utf8"));
    db.prepare("insert into photos (id, room_id, author_id, pixels) values ('detail', 'room', 'owner', ?)").run(bytes(8));
    const oldDetail = v2(9, 11).subarray(PHOTO_BYTES);
    db.prepare("insert into photo_details values (2, ?)").run(oldDetail);
    db.exec(readFileSync(new URL("0010_photo_objects.sql", migrations), "utf8"));
    assert.deepEqual(db.prepare("select pixels from photos where id = 'photo'").get().pixels, bytes(7));
    assert.deepEqual(db.prepare("select pixels from photo_details where photo_sequence = 2").get().pixels, oldDetail);
    assert.deepEqual(db.prepare("select id, author_id, detail_key from photos order by sequence").all().map((row) => ({ ...row })), [
      { id: "photo", author_id: "owner", detail_key: null },
      { id: "detail", author_id: "owner", detail_key: null },
    ]);
    db.exec("update participants set removed_at = 'later' where id = 'owner'");
    const retired = db.prepare("select pixels from photos where id = 'photo'").get();
    assert.equal(retired.pixels, null);
    assert.equal(db.prepare("select count(*) as n from photo_details").get().n, 0);
    assert.deepEqual(db.prepare("pragma foreign_key_check").all(), []);
    console.log("ok    기존 방과 v1 픽셀을 보존하는 추가 마이그레이션, BLOB 고정 길이·외래 키, 내보내기 뒤 픽셀 제거");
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
const detailPath = (id) => `${path(id)}/detail`;
const list = async (caller) => (await json(await caller("GET", roomPath), 200)).photos;
const put = (caller, id, color = 0) => caller("PUT", path(id), bytes(color));
const putDetail = (caller, id, body = v2(256, 256), headers = {}) =>
  caller("PUT", path(id), body, { "Content-Type": detailType, ...headers });
const sql = (command) => JSON.parse(execFileSync("./node_modules/.bin/wrangler", [
  "d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", command,
], { encoding: "utf8" }))[0].results;
const detailIds = () => sql(`select id from photos where room_id = '${room.id}' and detail_key is not null order by sequence`).map(({ id }) => id);
const legacyDetails = () => sql(`select count(*) as n from photo_details d
  join photos f on f.sequence = d.photo_sequence where f.room_id = '${room.id}'`)[0].n;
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
const legacy = await member("GET", detailPath(id));
assert.equal(legacy.headers.get("Content-Type"), PHOTO_TYPE);
assert.deepEqual(new Uint8Array(await legacy.arrayBuffer()), bytes(3));
console.log("ok    멤버만 바이너리 한 장, 메타데이터만 방 상태로, 같은 추가 재시도 동시 실행에도 한 장");

const detailed = randomUUID();
const body = v2(256, 256);
await denied(await putDetail(owner, detailed, body, { "Content-Type": detailType.replace(".v2", ".v3") }), 400, "invalid_photo");
for (const invalid of [v2(0, 10), v2(1, 257), v2(257, 1), v2(256, 192, PHOTO_COLORS), body.subarray(0, -1)]) {
  await denied(await putDetail(owner, detailed, invalid), 400, "invalid_photo");
}
const badThumb = body.slice();
badThumb[0] = PHOTO_COLORS;
await denied(await putDetail(owner, detailed, badThumb), 400, "invalid_photo");
const excess = new Uint8Array(body.length + 1);
await denied(await putDetail(owner, detailed, excess), 413, "invalid_photo");
await denied(await putDetail(owner, detailed, new ReadableStream({ start(controller) {
  controller.enqueue(body);
  controller.enqueue(new Uint8Array(1));
  controller.close();
} })), 413, "invalid_photo");
await denied(await putDetail(outsider, detailed), 404, "room_not_found");
await denied(await putDetail(author, detailed, body, badOrigin), 403, "forbidden_origin");
await denied(await putDetail(author, id, v2(256, 192).fill(3, 0, PHOTO_BYTES)), 409, "photo_conflict");
assert.deepEqual(detailIds(), []);
assert.deepEqual(await list(owner), [{ id, authorId: artist.id }]);

// Exercise the D1 fallback transaction and the R2-before-D1 publication failure separately.
sql("update photo_storage set r2_writes = 0;");
sql(`create trigger test_photo_detail_failure before insert on photo_details
  begin select raise(abort, 'test detail insert failure'); end;`);
try {
  await denied(await putDetail(author, detailed), 500, "internal");
  await denied(await owner("GET", path(detailed)), 404, "photo_not_found");
  assert.deepEqual(await list(owner), [{ id, authorId: artist.id }]);
} finally {
  sql("drop trigger test_photo_detail_failure");
  sql("update photo_storage set r2_writes = 1;");
}
sql(`create trigger test_r2_publish_failure before insert on photos when new.detail_key is not null
  begin select raise(abort, 'test publication failure'); end;`);
try {
  await denied(await putDetail(author, detailed), 500, "internal");
  await denied(await owner("GET", path(detailed)), 404, "photo_not_found");
  assert.deepEqual(await list(owner), [{ id, authorId: artist.id }]);
  assert.deepEqual(detailIds(), []);
} finally {
  sql("drop trigger test_r2_publish_failure");
}
const details = await Promise.all([putDetail(author, detailed), putDetail(author, detailed)]);
assert.deepEqual(details.map(({ status }) => status).sort(), [200, 201]);
assert.deepEqual(detailIds(), [detailed]);
assert.equal(legacyDetails(), 0);
await denied(await putDetail(author, detailed, v2(256, 256, 15)), 409, "photo_conflict");
await denied(await put(author, detailed), 409, "photo_conflict");
await denied(await putDetail(member, detailed), 409, "photo_conflict");
await denied(await member("DELETE", path(detailed)), 403, "photo_forbidden");
await denied(await outsider("GET", detailPath(detailed)), 404, "photo_not_found");
await denied(await anonymous("GET", detailPath(detailed)), 404, "room_not_found");
await denied(await member("GET", detailPath(detailed), undefined, badOrigin), 403, "forbidden_origin");
await denied(await member("GET", detailPath(detailed), undefined, { "Sec-Fetch-Site": "same-site" }), 403, "forbidden_origin");
await denied(await outsider("GET", `/api/rooms/${other.id}/photos/${detailed}/detail`), 404, "photo_not_found");
const thumbnail = await member("GET", path(detailed));
assert.equal(thumbnail.headers.get("Content-Type"), PHOTO_TYPE);
assert.deepEqual(new Uint8Array(await thumbnail.arrayBuffer()), bytes(0));
const detail = await member("GET", detailPath(detailed));
assert.equal(detail.headers.get("Content-Type"), detailType);
assert.equal(detail.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
assert.deepEqual(new Uint8Array(await detail.arrayBuffer()), body.subarray(PHOTO_BYTES));
console.log("ok    v2 크기·형식·팔레트·권한 검증, D1 상세와 R2 게시의 실패 시 액자 비노출, 재시도는 R2에만 상세 저장, v1 클라이언트 읽기와 v1 사진 상세 열기 호환");

const expected = [{ id: detailed, authorId: artist.id }, { id, authorId: artist.id }];
for (let i = 0; i < PHOTO_LIMIT - 3; i++) {
  const next = randomUUID();
  expected.unshift({ id: next, authorId: host.id });
  assert.deepEqual(await json(await put(owner, next, 13), 201), { photos: expected });
}
const last = [detailed, ...Array.from({ length: 8 }, () => randomUUID())];
const race = await Promise.all(last.map((photoId, i) => putDetail(i === 0 || i % 2 ? author : owner, photoId)));
assert.equal(race[0].status, 200, "재시도는 6장 상한 직전이나 직후에도 성공");
const winners = race.map(({ status }, i) => status === 201 ? i : -1).filter((i) => i > 0);
assert.equal(winners.length, 1);
const [winner] = winners;
for (const [i, response] of race.entries()) {
  if (i !== 0 && i !== winner) await denied(response, 409, "photo_limit");
}
assert.deepEqual(detailIds(), [detailed, last[winner]]);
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
await json(await putDetail(author, extra), 201);
assert.deepEqual(await json(await owner("DELETE", path(extra)), 200), { photos: expected });
assert.deepEqual(detailIds(), [detailed, last[winner]]);
await denied(await member("GET", detailPath(extra)), 404, "photo_not_found");
await denied(await putDetail(author, extra), 409, "photo_conflict");
const kicked = randomUUID();
await json(await putDetail(author, kicked), 201);
const active = expected.filter(({ authorId }) => authorId !== artist.id);
const changed = await json(await owner("DELETE", `${roomPath}/participants/${artist.id}`), 200);
assert.deepEqual(changed.photos, active);
assert.deepEqual(await list(member), active);
await denied(await author("GET", path(kicked)), 404, "photo_not_found");
await denied(await member("GET", path(kicked)), 404, "photo_not_found");
await denied(await member("GET", detailPath(kicked)), 404, "photo_not_found");
assert.deepEqual(detailIds(), winner % 2 ? [] : [last[winner]]);
await denied(await putDetail(author, kicked), 404, "room_not_found");
await denied(await putDetail(owner, kicked), 409, "photo_conflict");
await denied(await put(author, randomUUID()), 404, "room_not_found");
await denied(await author("DELETE", path(kicked)), 404, "room_not_found");
for (let i = active.length; i < PHOTO_LIMIT; i++) await json(await put(owner, randomUUID()), 201);
assert.equal((await list(member)).length, PHOTO_LIMIT);
console.log("ok    작성자와 방장 내리기·내린 ID 재사용 거절, 내보낸 참여자의 사진 숨김 및 빈자리 사용");
