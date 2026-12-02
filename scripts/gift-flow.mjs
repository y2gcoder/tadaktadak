// 트리 아래 선물(#25) 여정과 권한 경계 점검: node scripts/gift-flow.mjs [base-url [preview]]
// 고정 시각 검증(공개 경계)은 실제 마이그레이션과 Worker 핸들러를 node:sqlite 위에서 실행하고 SQL의 현재 시각만 바꾼다(scripts/lib/clock-d1.mjs).
// base-url을 주면 smoke.sh가 띄운 Worker·임시 D1에서 실행 시점의 동작도 확인한다. 선물에는 작성 마감이 없어 언제든 API로 남길 수 있다.
// preview를 주면 빌드한 Worker(dist/worker)의 전체 경로(방 만들기·입장·선물)를 고정 시각 SQLite로 공개 1ms 전·정각·1ms 후에 실행한다.
// 선물 글은 시험용 문장이지만 출력에는 남기지 않는다. 실패 메시지에는 상태 코드와 키만 나온다.
import assert from "node:assert/strict";
import { GIFTS_OPEN_AT } from "../shared/gifts.ts";
import { routeGifts } from "../worker/gifts.ts";
import { openClockD1 } from "./lib/clock-d1.mjs";

const [base, mode] = process.argv.slice(2);
const AT = GIFTS_OPEN_AT;
const BEFORE = new Date(Date.parse(AT) - 1).toISOString();
const AFTER = new Date(Date.parse(AT) + 1).toISOString();

async function json(response, status, body) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const data = await response.json();
  if (body !== undefined) assert.deepEqual(data, body);
  return data;
}

// 응답 원문에 숨겨야 할 값(글, 보낸 사람 이름·ID)이 하나도 없어야 한다.
async function hidden(response, secrets) {
  const text = await response.clone().text();
  for (const value of secrets) assert.ok(!text.includes(value), `HTTP ${response.status} 응답에 공개 전 숨길 값`);
  return response;
}

async function sha256Hex(value) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).toString("hex");
}

// 고정 시각 검증용 방. rooms는 { 방 별칭: [참여자 이름, ...] }이고(첫 사람이 방장), 참여자마다 브라우저 세션 하나를 만든다.
// devices는 같은 참여자의 두 번째 브라우저 세션이다.
async function fixture(rooms, devices = []) {
  let now = BEFORE;
  const { db, binding } = openClockD1(() => now);
  const createdAt = new Date().toISOString();
  const ids = {};
  const cookies = {};
  const session = async (cookieName, roomId, participantId) => {
    const sessionId = crypto.randomUUID();
    const token = crypto.randomUUID();
    db.prepare("insert into browser_sessions values (?, ?, ?)").run(sessionId, await sha256Hex(token), createdAt);
    db.prepare("insert into participant_sessions (session_id, room_id, participant_id, created_at) values (?, ?, ?, ?)")
      .run(sessionId, roomId, participantId, createdAt);
    cookies[cookieName] = `tadak_session=${token}`;
  };
  for (const [index, [room, members]] of Object.entries(rooms).entries()) {
    ids[room] = crypto.randomUUID();
    db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)").run(ids[room], String(index + 1).padStart(8, "0"), createdAt);
    for (const [order, name] of members.entries()) {
      ids[name] = crypto.randomUUID();
      db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, ?, ?)")
        .run(ids[name], ids[room], name, order === 0 ? "owner" : "member", createdAt);
      await session(name, ids[room], ids[name]);
    }
  }
  for (const [device, name, room] of devices) await session(device, ids[room], ids[name]);
  return { db, env: { DB: binding }, ids, cookies, setNow: (value) => { now = value; } };
}

async function verifyItemBoundary() {
  const { db, env, ids, cookies, setNow } = await fixture({ room: ["픽셀 선물 주인", "픽셀 선물 친구"], foreign: ["다른 방 손님"] });
  const path = `/api/rooms/${ids.room}/gifts`;
  const call = (who, method, data, { legacy = false, headers = {} } = {}) => {
    const url = method === "POST" && !legacy ? path + "/items" : path;
    return routeGifts(new Request("http://localhost" + url, {
      method,
      headers: {
        ...(who && { Cookie: cookies[who] }),
        ...(data && { "Content-Type": "application/json" }),
        ...headers,
      },
      body: data && JSON.stringify(data),
    }), env, url);
  };
  const owner = "픽셀 선물 주인";
  const friend = "픽셀 선물 친구";
  const cocoa = { giftId: "a".repeat(32), item: "cocoa" };
  const cookie = { giftId: "b".repeat(32), item: "cookie", body: "따뜻한 한마디" };
  const old = { giftId: "c".repeat(32), body: "글 전용 선물" };
  const star = { giftId: "d".repeat(32), item: "star", body: " \n\t " };
  try {
    const first = await call(owner, "POST", cocoa);
    assert.equal(first?.status, 201, "공개 1ms 전 한마디가 없는 코코아 저장");
    await json(first, 201, { id: cocoa.giftId });
    await json(await call(owner, "POST", { ...cocoa, body: "  " }), 200, { id: cocoa.giftId });
    await json(await call(owner, "POST", { ...cocoa, body: "달라진 글" }), 409, { error: "gift_conflict" });
    await json(await call(owner, "POST", { ...cocoa, item: "star" }), 409, { error: "gift_conflict" });
    await json(await call(friend, "POST", cookie), 201, { id: cookie.giftId });
    await json(await call(friend, "POST", { ...cookie, body: " " + cookie.body + "\n" }), 200, { id: cookie.giftId });
    await json(await call(friend, "POST", { ...cookie, item: "star" }), 409, { error: "gift_conflict" });
    await json(await call(owner, "POST", old, { legacy: true }), 201, { id: old.giftId });
    await json(await call(owner, "POST", old, { legacy: true }), 200, { id: old.giftId });
    await json(await call(owner, "POST", star), 409, { error: "gift_limit" });
    await json(await call(owner, "POST", { ...old, item: "cocoa" }), 409, { error: "gift_conflict" });
    await json(await call(friend, "POST", cookie, { legacy: true }), 409, { error: "gift_conflict" });
    for (const item of [undefined, null, 3, [], "snow", "COCOA"]) {
      await json(await call(owner, "POST", { ...star, item }), 400, { error: "invalid_gift_item" });
    }
    for (const body of [null, 3, [], "제어\u0007문자", "🎁".repeat(201)]) {
      await json(await call(owner, "POST", { ...star, body }), 400, { error: "invalid_gift_body" });
    }
    for (const who of [undefined, "다른 방 손님"]) {
      await json(await call(who, "POST", star), 404, { error: "room_not_found" });
    }
    await json(await call(owner, "POST", star, { headers: { Origin: "https://example.test" } }), 403, { error: "forbidden_origin" });
    const wrapped = await call(owner, "GET");
    const preETag = wrapped.headers.get("ETag");
    const locked = { open: false, opensAt: AT, gifts: [cocoa, cookie, old].map(({ giftId }) => ({ id: giftId })) };
    await json(wrapped, 200, locked);
    await json(await call(friend, "GET"), 200, locked);
    assert.equal((await call(friend, "GET", undefined, { headers: { "If-None-Match": preETag } })).status, 304);

    const from = (name) => ({ id: ids[name], name });
    const gifts = [
      { id: cocoa.giftId, item: "cocoa", body: "", from: from(owner) },
      { id: cookie.giftId, item: "cookie", body: cookie.body, from: from(friend) },
      { id: old.giftId, body: old.body, from: from(owner) },
    ];
    setNow(AT);
    const open = await call(friend, "GET", undefined, { headers: { "If-None-Match": preETag } });
    const openETag = open.headers.get("ETag");
    assert.notEqual(openETag, preETag);
    await json(open, 200, { open: true, opensAt: AT, gifts });
    setNow(AFTER);
    assert.equal((await call(owner, "GET", undefined, { headers: { "If-None-Match": openETag } })).status, 304);
    await json(await call(friend, "POST", star), 201, { id: star.giftId });
    gifts.push({ id: star.giftId, item: "star", body: "", from: from(friend) });
    await json(await call(owner, "GET", undefined, { headers: { "If-None-Match": openETag } }), 200, { open: true, opensAt: AT, gifts });
    assert.equal(db.prepare("select count(*) as n from gifts").get().n, 4);
    console.log("ok    픽셀 아이템: 선택 검증·빈/공백 한마디·본문/아이템 재시도·구형 글 전송·권한·공개 경계·ETag");
  } finally {
    db.close();
  }
}

async function verifyClock() {
  const { db, env, ids, cookies, setNow } = await fixture(
    { room: ["방장 선물러", "친구 선물러", "제3자 구경꾼", "나갈 선물러"], foreign: ["다른 방 사람"], empty: ["빈 방 사람"] },
    [["친구 두 번째 기기", "친구 선물러", "room"]],
  );
  try {
    const roomId = ids.room;
    const path = (room = roomId) => `/api/rooms/${room}/gifts`;
    const call = (who, method, body, { room = roomId, headers = {} } = {}) => routeGifts(new Request(`http://localhost${path(room)}`, {
      method,
      headers: {
        ...(who && { Cookie: cookies[who] }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, path(room));
    const leave = (who, giftId, body, extra = {}) => call(who, "POST", { giftId, body, ...extra });
    const list = (who, options) => call(who, "GET", undefined, options);

    const gifts = [
      { id: "1".repeat(32), who: "방장 선물러", body: "첫 선물 글 a91f" },
      { id: "2".repeat(32), who: "친구 선물러", body: "친구가 담은 글 b27c" },
      { id: "3".repeat(32), who: "방장 선물러", body: "방장의 두 번째 선물 c3d8" },
    ];
    const departed = { id: "4".repeat(32), who: "나갈 선물러", body: "내보낸 사람의 선물 d4e2" };
    const roomNotFound = { error: "room_not_found" };
    const names = ["방장 선물러", "친구 선물러", "나갈 선물러"];
    const secrets = [...gifts, departed].map(({ body }) => body).concat(names, names.map((name) => ids[name]));

    // 공개 1ms 전: 남기기. 요청 본문의 방·보낸 사람 값은 무시한다. 남긴 시각이 순서를 정하도록 1ms씩 앞에서 남긴다.
    for (const [index, gift] of [...gifts, departed].entries()) {
      setNow(new Date(Date.parse(BEFORE) - 10 + index).toISOString());
      await json(await hidden(await leave(gift.who, gift.id, gift.body, { senderId: ids["제3자 구경꾼"], roomId: ids.foreign }), [gift.body]), 201, { id: gift.id });
    }
    setNow(BEFORE);
    await json(await leave("친구 선물러", gifts[1].id, gifts[1].body), 200, { id: gifts[1].id });
    await json(await leave("친구 두 번째 기기", gifts[1].id, gifts[1].body), 200, { id: gifts[1].id });
    await json(await leave("친구 선물러", gifts[1].id, "다른 글"), 409, { error: "gift_conflict" });
    await json(await leave("제3자 구경꾼", gifts[0].id, gifts[0].body), 409, { error: "gift_conflict" });
    await json(await leave("친구 선물러", "5".repeat(32), "  \n"), 400, { error: "invalid_gift_body" });
    await json(await leave("친구 선물러", "5".repeat(32), "가".repeat(201)), 400, { error: "invalid_gift_body" });
    await json(await leave("친구 선물러", "not-a-gift-id", "글"), 400, { error: "invalid_request" });
    await json(await leave(undefined, "5".repeat(32), "세션 없음"), 404, roomNotFound);
    await json(await leave("다른 방 사람", "5".repeat(32), "다른 방"), 404, roomNotFound);
    await json(await call("친구 선물러", "POST", { giftId: "5".repeat(32), body: "다른 출처" }, { headers: { Origin: "https://example.test" } }), 403, { error: "forbidden_origin" });
    assert.equal(db.prepare("select count(*) as n from gifts").get().n, 4);
    assert.deepEqual(
      db.prepare("select id, sender_id from gifts order by created_at").all().map((row) => ({ ...row })),
      [...gifts, departed].map(({ id, who }) => ({ id, sender_id: ids[who] })),
    );
    console.log("ok    공개 전 선물 남기기: 한 사람이 여러 개, 본문의 방·보낸 사람 무시, 같은 요청 재시도(다른 기기 포함) 한 번만 저장");
    console.log("ok    다른 글·남의 ID 재사용 409, 빈 글·201자·잘못된 ID 400, 세션 없음·다른 방 404, 다른 출처 403");

    // 내보내기: 방장 관리 API와 같은 갱신(removed_at)이 연결을 지운다. 그 사람의 선물은 상자째 빠진다.
    db.prepare("update participants set removed_at = ? where id = ?").run(BEFORE, ids["나갈 선물러"]);
    await json(await leave("나갈 선물러", "6".repeat(32), "내보낸 뒤"), 404, roomNotFound);

    const wrapped = { open: false, opensAt: AT, gifts: gifts.map(({ id }) => ({ id })) };
    let etag;
    for (const who of ["방장 선물러", "친구 선물러", "친구 두 번째 기기", "제3자 구경꾼"]) {
      const response = await hidden(await list(who), secrets);
      etag ??= response.headers.get("ETag");
      assert.equal(response.headers.get("ETag"), etag, "같은 방의 세션은 같은 목록");
      await json(response, 200, wrapped);
    }
    const notModified = await list("제3자 구경꾼", { headers: { "If-None-Match": etag } });
    assert.equal(notModified.status, 304);
    assert.equal(await notModified.text(), "");
    for (const who of [undefined, "다른 방 사람", "나갈 선물러"]) await json(await hidden(await list(who), secrets), 404, roomNotFound);
    await json(await list("다른 방 사람", { room: ids.foreign }), 200, { open: false, opensAt: AT, gifts: [] });
    console.log("ok    공개 1ms 전: 같은 방 모든 세션에 상자 ID만(글·보낸 사람 이름·ID 없음), ETag 304, 내보낸 사람 상자 숨김");
    console.log("ok    공개 1ms 전: 세션 없음·다른 방·내보낸 참여자 404, 선물 없는 방은 빈 목록");

    for (const time of [AT, AFTER]) {
      setNow(time);
      const opened = {
        open: true,
        opensAt: AT,
        gifts: gifts.map(({ id, who, body }) => ({ id, from: { id: ids[who], name: who }, body })),
      };
      for (const who of ["방장 선물러", "친구 선물러", "친구 두 번째 기기", "제3자 구경꾼"]) {
        const response = await hidden(await list(who, { headers: { "If-None-Match": etag } }), [departed.body]);
        assert.notEqual(response.headers.get("ETag"), etag, "공개되면 이전 ETag로 304를 주지 않는다");
        await json(response, 200, opened);
      }
      for (const who of [undefined, "다른 방 사람", "나갈 선물러"]) await json(await hidden(await list(who), secrets), 404, roomNotFound);
      await json(await list("빈 방 사람", { room: ids.empty }), 200, { open: true, opensAt: AT, gifts: [] });
    }
    console.log("ok    공개 정각·1ms 후: 같은 방 참여자 모두(두 기기 포함)가 남긴 순서대로 글과 보낸 사람 이름을 받는다");
    console.log("ok    공개 정각·1ms 후: 내보낸 사람의 선물은 빠지고, 세션 없음·다른 방·내보낸 참여자는 404, 선물 없는 방은 빈 목록");

    // 작성 마감이 없다. 공개 뒤에 남긴 선물은 바로 목록 응답에 글과 보낸 사람이 포함된다.
    const late = { id: "7".repeat(32), who: "제3자 구경꾼", body: "공개 뒤에 남긴 글 e5f6" };
    await json(await leave(late.who, late.id, late.body), 201, { id: late.id });
    const after = await json(await list("친구 선물러"), 200);
    assert.deepEqual(after.gifts.at(-1), { id: late.id, from: { id: ids[late.who], name: late.who }, body: late.body });
    console.log("ok    공개 뒤에도 선물을 남길 수 있고 목록 API가 즉시 글과 보낸 사람을 돌려준다(작성 마감 없음)");
  } finally {
    db.close();
  }
}

async function verifyWorker() {
  const post = (path, body, cookie, headers = {}) => fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }), ...headers },
    body: JSON.stringify(body),
  });
  const get = (path, cookie, headers = {}) => fetch(`${base}${path}`, { headers: { ...(cookie && { Cookie: cookie }), ...headers } });
  const cookieOf = (response) => response.headers.getSetCookie()[0].split(";")[0];
  const create = async (name) => {
    const response = await post("/api/rooms", { name });
    assert.equal(response.status, 201);
    return { state: await response.json(), cookie: cookieOf(response) };
  };
  const join = async (code, name) => {
    const response = await post("/api/rooms/join", { code, name });
    assert.equal(response.status, 201);
    return { me: (await response.json()).me, cookie: cookieOf(response) };
  };
  const owner = await create("선물 방장");
  const foreign = await create("다른 방 선물");
  const friend = await join(owner.state.room.code, "선물 친구");
  const third = await join(owner.state.room.code, "선물 구경");
  const path = `/api/rooms/${owner.state.room.id}/gifts`;
  const write = path + "/items";
  const gifts = [
    { giftId: "a".repeat(32), item: "cocoa", body: "실제 Worker 첫 선물 1a2b", who: owner },
    { giftId: "b".repeat(32), item: "cookie", body: "실제 Worker 친구 선물\n두 줄 3c4d", who: friend },
    { giftId: "c".repeat(32), item: "star", body: "", who: owner },
  ];
  const roomNotFound = { error: "room_not_found" };

  const empty = await json(await get(path, owner.cookie), 200);
  assert.deepEqual(empty.gifts, []);
  for (const { giftId, item, body, who } of gifts) {
    await json(await hidden(await post(write, { giftId, item, body }, who.cookie), [item, body].filter(Boolean)), 201, { id: giftId });
  }
  const beforeRetry = (await get(path, friend.cookie)).headers.get("ETag");
  const retries = await Promise.all(Array.from({ length: 3 }, () => post(write, { giftId: gifts[1].giftId, item: "cookie", body: gifts[1].body }, friend.cookie)));
  for (const retry of retries) await json(retry, 200, { id: gifts[1].giftId });
  assert.equal((await get(path, friend.cookie, { "If-None-Match": beforeRetry })).status, 304);
  await json(await post(write, { giftId: gifts[1].giftId, item: "cookie", body: "다른 글" }, friend.cookie), 409, { error: "gift_conflict" });
  await json(await post(write, { giftId: gifts[1].giftId, item: "star", body: gifts[1].body }, friend.cookie), 409, { error: "gift_conflict" });
  await json(await post(write, { giftId: "d".repeat(32), item: "star", body: "세션 없음" }), 404, roomNotFound);
  await json(await post(write, { giftId: "d".repeat(32), item: "star", body: "다른 방" }, foreign.cookie), 404, roomNotFound);
  await json(await post(write, { giftId: "d".repeat(32), item: "star", body: "다른 출처" }, friend.cookie, { Origin: "https://example.test" }), 403, { error: "forbidden_origin" });
  console.log("ok    Worker·D1에서 세 아이템 선물 남기기, 재시도 중복 저장 방지, 다른 글·아이템 409, 세션 없음·다른 방 404, 다른 출처 403");

  const first = await get(path, third.cookie);
  const open = (await first.clone().json()).open;
  assert.equal(open, Date.now() >= Date.parse(AT));
  const names = [owner.state.me.name, friend.me.name];
  const secrets = gifts.flatMap(({ item, body }) => [item, body]).filter(Boolean).concat(names, [owner.state.me.id, friend.me.id]);
  const expected = open
    ? { open: true, opensAt: AT, gifts: gifts.map(({ giftId, item, body, who }) => ({ id: giftId, from: { id: who.state?.me.id ?? who.me.id, name: who.state?.me.name ?? who.me.name }, item, body })) }
    : { open: false, opensAt: AT, gifts: gifts.map(({ giftId }) => ({ id: giftId })) };
  const etag = first.headers.get("ETag");
  for (const who of [owner, friend, third]) {
    const response = await get(path, who.cookie);
    if (!open) await hidden(response, secrets);
    await json(response, 200, expected);
  }
  assert.equal((await get(path, third.cookie, { "If-None-Match": etag })).status, 304);
  for (const cookie of [foreign.cookie, undefined]) await json(await hidden(await get(path, cookie), secrets), 404, roomNotFound);
  await json(await get(`/api/rooms/${foreign.state.room.id}/gifts`, foreign.cookie), 200, { open, opensAt: AT, gifts: [] });
  console.log(open
    ? "ok    Worker·D1에서 공개 뒤 같은 방 세 참여자 모두 남긴 순서대로 아이템·글·보낸 사람 이름, ETag 304, 다른 방·세션 없음 404"
    : "ok    Worker·D1에서 공개 전 같은 방 세 참여자 모두 상자 ID만(아이템·글·보낸 사람 없음), ETag 304, 다른 방·세션 없음 404, 빈 방 빈 목록");
}

// 빌드한 Worker를 그대로 부르고 D1 자리에 고정 시각 SQLite를 붙인다. 브라우저마다 쿠키를 따로 둔다.
async function verifyBuiltWorker() {
  const { default: worker } = await import("../dist/worker/index.js");
  let now = BEFORE;
  const { db, binding } = openClockD1(() => now);
  const browser = () => {
    let cookie;
    return async (method, path, body) => {
      const response = await worker.fetch(new Request(`http://localhost${path}`, {
        method,
        headers: { ...(cookie && { Cookie: cookie }), ...(body !== undefined && { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), { DB: binding });
      const next = response.headers.getSetCookie()[0]?.split(";")[0];
      if (next) cookie = next;
      return response;
    };
  };
  try {
    const [owner, friend, removed, stranger, anonymous] = [browser(), browser(), browser(), browser(), browser()];
    const room = await json(await owner("POST", "/api/rooms", { name: "빌드 방장" }), 201);
    const friendState = await json(await friend("POST", "/api/rooms/join", { code: room.room.code, name: "빌드 친구" }), 201);
    const removedState = await json(await removed("POST", "/api/rooms/join", { code: room.room.code, name: "빌드 내보냄" }), 201);
    await json(await stranger("POST", "/api/rooms", { name: "빌드 다른 방" }), 201);
    const path = `/api/rooms/${room.room.id}/gifts`;
    const gifts = [
      [owner, room.me, { giftId: "e".repeat(32), item: "cocoa", body: "빌드 방장 선물 7a8b" }],
      [friend, friendState.me, { giftId: "f".repeat(32), body: "빌드 친구 선물 9c0d" }],
    ];
    const gone = { giftId: "0".repeat(32), item: "star", body: "빌드 내보낸 사람 선물 1e2f" };
    for (const [index, [who, , gift]] of gifts.entries()) {
      now = new Date(Date.parse(BEFORE) - 10 + index).toISOString();
      await json(await who("POST", gift.item ? path + "/items" : path, gift), 201, { id: gift.giftId });
    }
    await json(await removed("POST", path + "/items", gone), 201, { id: gone.giftId });
    await json(await owner("DELETE", `/api/rooms/${room.room.id}/participants/${removedState.me.id}`), 200);
    const secrets = gifts.map(([, me, gift]) => [gift.item, gift.body, me.name, me.id]).flat().filter(Boolean).concat(gone.body, removedState.me.name);

    now = BEFORE;
    for (const who of [owner, friend]) {
      await json(await hidden(await who("GET", path), secrets), 200, { open: false, opensAt: AT, gifts: gifts.map(([, , g]) => ({ id: g.giftId })) });
    }
    for (const time of [AT, AFTER]) {
      now = time;
      for (const who of [owner, friend]) {
        await json(await hidden(await who("GET", path), [gone.body, removedState.me.name]), 200, {
          open: true, opensAt: AT, gifts: gifts.map(([, me, g]) => ({ id: g.giftId, from: { id: me.id, name: me.name }, body: g.body, ...(g.item && { item: g.item }) })),
        });
      }
      for (const who of [removed, stranger, anonymous]) await json(await hidden(await who("GET", path), secrets), 404, { error: "room_not_found" });
    }
    assert.equal(db.prepare("select count(*) as n from gifts").get().n, 3);
    console.log("ok    빌드한 Worker: 공개 1ms 전 상자만, 정각·1ms 후 두 참여자 모두 아이템 선물·기존 글 선물 열람, 내보낸 사람 선물 숨김, 내보낸 사람·다른 방·세션 없음 404");
  } finally {
    db.close();
  }
}

async function verifyUnchangedPolls() {
  const { default: worker } = await import("../dist/worker/index.js");
  const { db, env: { DB: binding }, ids, cookies, setNow } = await fixture({ room: ["방장", "친구"], foreign: ["다른 방"] });
  let listRows = 0;
  const tracked = {
    ...binding,
    prepare(sql) {
      const prepared = binding.prepare(sql);
      return {
        ...prepared,
        bind(...values) {
          const bound = prepared.bind(...values);
          return {
            ...bound,
            async all() {
              const result = await bound.all();
              listRows += result.results.length;
              return result;
            },
          };
        },
      };
    },
  };
  const path = `http://localhost/api/rooms/${ids.room}`;
  const call = (endpoint, who, { etag, method = "GET", body } = {}) => {
    listRows = 0;
    return worker.fetch(new Request(`${path}/${endpoint}`, {
      method,
      headers: { Cookie: cookies[who], ...(etag && { "If-None-Match": etag }), ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    }), { DB: tracked });
  };
  const get = (endpoint, who, etag) => call(endpoint, who, { etag });
  try {
    const stamp = "2026-12-01T00:00:00.000Z";
    const gift = db.prepare("insert into gifts (id, room_id, sender_id, body, created_at) values (?, ?, ?, ?, ?)");
    const decoration = db.prepare(
      "insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at) values (?, ?, ?, 'ball', 100, 80, ?, ?)",
    );
    for (let i = 0; i < 13; i++) {
      gift.run(crypto.randomUUID().replaceAll("-", ""), ids.room, ids.친구, "기존 글 선물", stamp);
      decoration.run(crypto.randomUUID(), ids.room, ids.친구, stamp, stamp);
    }
    for (const endpoint of ["decorations", "gifts"]) {
      const first = await get(endpoint, "방장");
      const etag = first.headers.get("ETag");
      assert.equal(first.status, 200, endpoint);
      assert.ok(etag);
      assert.equal((await json(first, 200))[endpoint].length, 13);
      const idle = await get(endpoint, "친구", etag);
      assert.equal(idle.status, 304);
      assert.equal(await idle.text(), "");
      assert.ok(listRows <= 1, `${endpoint}: 304 brought ${listRows} list rows back from D1`);
      assert.equal((await get(endpoint, "다른 방", etag)).status, 404);
    }
    const locked = await get("gifts", "방장");
    const lockedTag = locked.headers.get("ETag");
    assert.ok((await json(locked, 200)).gifts.every((entry) => Object.keys(entry).join() === "id"));
    setNow(AT);
    const opened = await get("gifts", "방장", lockedTag);
    const openTag = opened.headers.get("ETag");
    assert.notEqual(openTag, lockedTag);
    const { gifts } = await json(opened, 200);
    assert.equal(gifts.length, 13);
    assert.ok(gifts.every((entry) => entry.body === "기존 글 선물"));
    assert.equal((await get("gifts", "방장", openTag)).status, 304);
    assert.ok(listRows <= 1);
    console.log("ok    장식·선물의 304는 목록 행을 가져오지 않고, 같은 ETag로도 다른 방은 404와 선물 공개 정각은 200");

    const giftBody = { giftId: gifts[0].id, body: gifts[0].body };
    await json(await call("gifts", "친구", { method: "POST", body: giftBody }), 200, { id: giftBody.giftId });
    await json(await call("gifts", "친구", { method: "POST", body: { ...giftBody, giftId: crypto.randomUUID().replaceAll("-", "") } }), 409, { error: "gift_limit" });
    const { decorations: existing } = await json(await get("decorations", "친구"), 200);
    const { id, x, y, kind, version } = existing[0];
    await json(await call("decorations", "친구", { method: "POST", body: { id, x, y, kind } }), 200);
    await json(await call("decorations", "친구", { method: "POST", body: { id: crypto.randomUUID(), x, y, kind } }), 409, { error: "decoration_limit" });
    await json(await call(`decorations/${id}`, "친구", { method: "PATCH", body: { x: 101, y, version } }), 200);
    assert.equal((await call(`decorations/${id}`, "친구", { method: "DELETE" })).status, 204);
    assert.equal((await json(await get("decorations", "방장"), 200)).decorations.length, 12);
    assert.equal(db.prepare("select count(*) as n from gifts").get().n, 13);
    console.log("ok    기존 초과 데이터는 읽기·동일 재시도·장식 옮기기와 떼기 가능, 새 추가만 거절");
  } finally {
    db.close();
  }
}

await verifyItemBoundary();
await verifyClock();
if (base) await verifyWorker();
if (mode === "preview") {
  await verifyBuiltWorker();
  await verifyUnchangedPolls();
}
