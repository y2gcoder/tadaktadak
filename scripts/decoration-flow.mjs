#!/usr/bin/env node
// 트리 장식 API 여정과 권한 경계 점검(#8): node scripts/decoration-flow.mjs <base-url>
// smoke.sh가 임시 D1에 서버를 띄운 뒤 room-flow.mjs 다음에 실행한다. 브라우저마다 쿠키 저장소를 따로 두고,
// 클라이언트 IP는 CF-Connecting-IP로 흉내 낸다(방 만들기 시도 제한이 이전 실행과 섞이지 않게 실행마다 새 주소).
// 판정: 모든 확인이 맞으면 종료 코드 0, 하나라도 어긋나면 그 항목을 출력하고 1.

import { randomBytes, randomUUID } from "node:crypto";

const [base] = process.argv.slice(2);
if (!base) {
  console.error("사용법: node scripts/decoration-flow.mjs <base-url>");
  process.exit(2);
}

function fakeIp() {
  const hex = randomBytes(8).toString("hex").match(/.{4}/g);
  return `2001:db8:${hex.slice(0, 6).join(":")}`;
}

class Browser {
  constructor(label) {
    this.label = label;
    this.ip = fakeIp();
    this.cookies = new Map();
  }

  async request(method, path, { body, headers = {} } = {}) {
    const h = { "CF-Connecting-IP": this.ip, ...headers };
    if (this.cookies.size) h.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined && !h["Content-Type"]) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(";");
      const i = pair.indexOf("=");
      this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  // 같은 쿠키를 가진 다른 탭(재방문).
  reopen(label) {
    const copy = new Browser(label);
    copy.ip = this.ip;
    copy.cookies = new Map(this.cookies);
    return copy;
  }

  list(roomId, headers) {
    return this.request("GET", `/api/rooms/${roomId}/decorations`, { headers });
  }
  // 화면처럼 장식 ID를 만들어 보낸다(본문에 id가 있으면 그대로).
  add(roomId, body, headers) {
    return this.request("POST", `/api/rooms/${roomId}/decorations`, { body: { id: randomUUID(), ...body }, headers });
  }
  // 화면처럼 마지막으로 본 서버 버전을 붙인다(본문에 version이 있으면 그대로, 목록을 못 읽으면 1).
  async move(roomId, id, body) {
    const version = "version" in body ? body.version : ((await this.list(roomId)).json?.decorations?.find((d) => d.id === id)?.version ?? 1);
    return this.request("PATCH", `/api/rooms/${roomId}/decorations/${id}`, { body: { version, ...body } });
  }
  remove(roomId, id, headers) {
    return this.request("DELETE", `/api/rooms/${roomId}/decorations/${id}`, { headers });
  }
}

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`ok    ${label}`);
  } else {
    failures++;
    console.log(`FAIL  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

const noDecorationData = (res) => res.json !== undefined && !("decorations" in res.json) && !("decoration" in res.json);
const ids = (res) => (res.json?.decorations ?? []).map((d) => d.id);
const find = (res, id) => res.json?.decorations?.find((d) => d.id === id);

// 준비: 방장과 친구가 같은 방, 다른 방 방장은 다른 방
const host = new Browser("방장");
const created = await host.request("POST", "/api/rooms", { body: { name: "방장" } });
const roomId = created.json?.room?.id;
const hostId = created.json?.me?.id;
const guest = new Browser("친구");
const joined = await guest.request("POST", "/api/rooms/join", { body: { code: created.json?.room?.code, name: "친구" } });
const guestId = joined.json?.me?.id;
const outsider = new Browser("다른 방 방장");
const otherRoom = await outsider.request("POST", "/api/rooms", { body: { name: "남" } });
const otherRoomId = otherRoom.json?.room?.id;
check("준비: 방 두 개와 참여자 셋", created.status === 201 && joined.status === 201 && otherRoom.status === 201, [created.status, joined.status, otherRoom.status]);

// 1. 빈 트리와 ETag
const empty = await host.list(roomId);
const etag0 = empty.headers.get("ETag");
check("새 방의 장식 목록은 비어 있다(200, no-store, ETag)", empty.status === 200 && empty.json?.decorations?.length === 0 && empty.headers.get("Cache-Control") === "no-store" && Boolean(etag0), empty.text);
const same = await host.list(roomId, { "If-None-Match": etag0 });
check("바뀐 게 없으면 304, 본문 없음", same.status === 304 && same.text === "" && same.headers.get("ETag") === etag0, [same.status, same.text]);

// 2. 각자 달기. 소유자는 세션이 정한다(본문의 participantId는 무시)
const hostBall = await host.add(roomId, { kind: "ball", x: 100, y: 80 });
check("방장이 방울을 단다 → 201, 소유자는 방장", hostBall.status === 201 && hostBall.json?.decoration?.participantId === hostId, hostBall.text);
const guestStar = await guest.add(roomId, { kind: "star", x: 95, y: 70, participantId: hostId });
check("친구가 본문에 방장 ID를 넣어 달아도 소유자는 친구", guestStar.status === 201 && guestStar.json?.decoration?.participantId === guestId, guestStar.text);
const hostBallId = hostBall.json?.decoration?.id;
const guestStarId = guestStar.json?.decoration?.id;
const afterAdd = await guest.list(roomId, { "If-None-Match": etag0 });
check("장식이 바뀌면 이전 ETag로도 200과 새 목록", afterAdd.status === 200 && afterAdd.headers.get("ETag") !== etag0 && ids(afterAdd).length === 2, afterAdd.status);
check("친구 화면에서 방장 장식이 보인다", find(afterAdd, hostBallId)?.kind === "ball", afterAdd.json);

// 3. 함께 저장해도 덮어쓰지 않는다: 동시에 달고, 동시에 각자 옮긴다
const burst = await Promise.all([
  ...[0, 1, 2].map((i) => host.add(roomId, { kind: "bell", x: 90 + i * 2, y: 92 })),
  ...[0, 1, 2].map((i) => guest.add(roomId, { kind: "heart", x: 104 + i * 2, y: 92 })),
]);
check("두 사람이 동시에 3개씩 단다 → 모두 201", burst.every((r) => r.status === 201), burst.map((r) => r.status));
const [hostMove, guestMove] = await Promise.all([
  host.move(roomId, hostBallId, { x: 92, y: 96 }),
  guest.move(roomId, guestStarId, { x: 108, y: 96 }),
]);
check("두 사람이 동시에 각자 장식을 옮긴다 → 둘 다 200", hostMove.status === 200 && guestMove.status === 200, [hostMove.text, guestMove.text]);
const merged = await host.list(roomId);
check("동시 저장 뒤 장식 8개가 모두 남는다", ids(merged).length === 8, ids(merged).length);
check(
  "동시 저장 뒤 서로의 위치가 덮어쓰이지 않았다",
  find(merged, hostBallId)?.x === 92 && find(merged, hostBallId)?.y === 96 && find(merged, guestStarId)?.x === 108 && find(merged, guestStarId)?.y === 96,
  [find(merged, hostBallId), find(merged, guestStarId)],
);
check(
  "장식마다 단 사람이 그대로다",
  merged.json?.decorations?.filter((d) => d.participantId === hostId).length === 4 && merged.json?.decorations?.filter((d) => d.participantId === guestId).length === 4,
  merged.json?.decorations?.map((d) => d.participantId),
);

// 4. 다른 사람 장식은 옮기거나 떼지 못한다
const stealMove = await guest.move(roomId, hostBallId, { x: 100, y: 60 });
check("친구가 방장 장식을 옮기면 403 not_owner", stealMove.status === 403 && stealMove.json?.error === "not_owner" && noDecorationData(stealMove), stealMove.text);
const stealRemove = await guest.remove(roomId, hostBallId);
check("친구가 방장 장식을 떼면 403 not_owner", stealRemove.status === 403 && stealRemove.json?.error === "not_owner", stealRemove.text);
const afterSteal = await host.list(roomId);
check("거절된 뒤 방장 장식은 그대로다", find(afterSteal, hostBallId)?.x === 92 && find(afterSteal, hostBallId)?.y === 96, find(afterSteal, hostBallId));

// 5. 입력 검사: 트리 밖, 모르는 종류, 정수 아님
for (const [label, body] of [
  ["트리 밖(벽난로)", { kind: "ball", x: 30, y: 100 }],
  ["트리 옆 벽", { kind: "ball", x: 124, y: 60 }],
  ["모르는 종류", { kind: "candy", x: 100, y: 80 }],
  ["정수가 아닌 좌표", { kind: "ball", x: 100.5, y: 80 }],
  ["문자열 좌표", { kind: "ball", x: "100", y: "80" }],
]) {
  const res = await host.add(roomId, body);
  check(`${label}에 달기 → 400 invalid_decoration`, res.status === 400 && res.json?.error === "invalid_decoration", res.text);
}
const offMove = await host.move(roomId, hostBallId, { x: 10, y: 10 });
check("트리 밖으로 옮기기 → 400", offMove.status === 400 && offMove.json?.error === "invalid_decoration", offMove.text);
const notJson = await host.request("POST", `/api/rooms/${roomId}/decorations`, { body: "x", headers: { "Content-Type": "text/plain" } });
check("JSON이 아닌 요청 → 400", notJson.status === 400, notJson.text);

// 6. 같은 출처만
const crossAdd = await host.add(roomId, { kind: "ball", x: 100, y: 80 }, { Origin: "https://evil.example" });
check("다른 출처의 달기 → 403", crossAdd.status === 403 && crossAdd.json?.error === "forbidden_origin", crossAdd.text);
const crossRemove = await host.remove(roomId, hostBallId, { Origin: "https://evil.example" });
const afterCross = await host.list(roomId);
check("다른 출처의 떼기 → 403, 장식은 남는다", crossRemove.status === 403 && Boolean(find(afterCross, hostBallId)), crossRemove.text);

// 7. 방 밖에서는 읽지도 바꾸지도 못한다
const stranger = new Browser("세션 없음");
const noSession = await stranger.list(roomId);
check("세션 없이 장식 목록 → 404 room_not_found", noSession.status === 404 && noSession.json?.error === "room_not_found" && noDecorationData(noSession), noSession.text);
const outsiderList = await outsider.list(roomId);
check("다른 방 참여자가 이 방 장식 목록 → 404", outsiderList.status === 404 && noDecorationData(outsiderList), outsiderList.text);
const outsiderAdd = await outsider.add(roomId, { kind: "ball", x: 100, y: 80 });
check("다른 방 참여자가 이 방에 달기 → 404", outsiderAdd.status === 404, outsiderAdd.text);
const outsiderMove = await outsider.move(roomId, hostBallId, { x: 100, y: 60 });
check("다른 방 참여자가 이 방 장식 옮기기 → 404", outsiderMove.status === 404, outsiderMove.text);
const crossRoomMove = await outsider.move(otherRoomId, hostBallId, { x: 100, y: 60 });
check("자기 방 경로로 남의 방 장식 옮기기 → 404 decoration_not_found(있다는 것도 알리지 않음)", crossRoomMove.status === 404 && crossRoomMove.json?.error === "decoration_not_found", crossRoomMove.text);
const crossRoomRemove = await outsider.remove(otherRoomId, hostBallId);
check("자기 방 경로로 남의 방 장식 떼기 → 404", crossRoomRemove.status === 404, crossRoomRemove.text);
const outsiderOwn = await outsider.list(otherRoomId);
check("다른 방 목록에는 이 방 장식이 섞이지 않는다", outsiderOwn.status === 200 && outsiderOwn.json?.decorations?.length === 0, outsiderOwn.text);
const hostOther = await host.list(otherRoomId);
check("방장도 참여하지 않은 방 장식은 못 읽는다 → 404", hostOther.status === 404, hostOther.text);
for (const path of [`/api/rooms/${roomId}/decorations/not-a-uuid`, `/api/rooms/${roomId.toUpperCase()}/decorations`, `/api/rooms/${roomId}/decorations/${hostBallId}/x`]) {
  const res = await host.request("GET", path);
  check(`장식 경로 모양이 아니면 404 (${path.slice(-16)})`, res.status === 404 && noDecorationData(res), res.text);
}
const wrongMethod = await host.request("PUT", `/api/rooms/${roomId}/decorations/${hostBallId}`, { body: { x: 100, y: 60 } });
check("지원하지 않는 메서드 → 404", wrongMethod.status === 404, wrongMethod.text);

// 8. 응답 유실·늦게 도착한 요청·동시 저장 반복
// 8-1. 같은 장식 ID로 다시 보낸 달기(첫 응답을 잃은 경우)는 한 행만 만든다
const retryId = randomUUID();
const firstTry = await guest.add(roomId, { id: retryId, kind: "bell", x: 100, y: 64 });
const retryTag = (await host.list(roomId)).headers.get("ETag");
const secondTry = await guest.add(roomId, { id: retryId, kind: "bell", x: 100, y: 64 });
const concurrentTries = await Promise.all([0, 1, 2].map(() => guest.add(roomId, { id: retryId, kind: "bell", x: 100, y: 64 })));
const afterRetry = await host.list(roomId);
check(
  "같은 ID로 다시 보낸 달기 → 처음 201, 다시는 200과 같은 장식, 목록에는 하나",
  firstTry.status === 201 && secondTry.status === 200 && secondTry.json?.decoration?.id === retryId &&
    concurrentTries.every((r) => r.status === 200 && r.json?.decoration?.id === retryId) &&
    afterRetry.json?.decorations?.filter((d) => d.id === retryId).length === 1,
  [firstTry.status, secondTry.status, concurrentTries.map((r) => r.status)],
);
const noChange = await host.list(roomId, { "If-None-Match": retryTag });
check("같은 ID 재전송은 목록 버전을 바꾸지 않는다", noChange.status === 304, noChange.status);
const hijack = await host.add(roomId, { id: retryId, kind: "star", x: 100, y: 64 });
check("다른 참여자가 남의 장식 ID로 달기 → 400, 원래 장식은 그대로", hijack.status === 400 && find(await host.list(roomId), retryId)?.kind === "bell" && noDecorationData(hijack), hijack.text);
const otherRoomHijack = await outsider.add(otherRoomId, { id: retryId, kind: "star", x: 100, y: 64 });
check("다른 방에서 이 방 장식 ID로 달기 → 400(있다는 것도 알리지 않음)", otherRoomHijack.status === 400 && noDecorationData(otherRoomHijack), otherRoomHijack.text);
const noId = await guest.request("POST", `/api/rooms/${roomId}/decorations`, { body: { kind: "ball", x: 100, y: 80 } });
check("장식 ID 없는 달기 → 400", noId.status === 400 && noId.json?.error === "invalid_decoration", noId.text);

// 8-2. 옮기기는 서버 버전이 같을 때만 반영한다: 늦게 도착한 옛 이동(낡은 버전)은 새 이동을 덮지 않는다
const v1 = find(await guest.list(roomId), retryId)?.version;
const newer = await guest.move(roomId, retryId, { x: 96, y: 90, version: v1 });
const afterMove = await host.list(roomId, { "If-None-Match": retryTag });
check("옮긴 장식은 이전 ETag로도 새 좌표를 받는다", afterMove.status === 200 && find(afterMove, retryId)?.x === 96, afterMove.status);
const older = await guest.move(roomId, retryId, { x: 104, y: 70, version: v1 });
check(
  "버전 v로 옮긴 뒤 늦게 온 같은 버전 v의 옛 이동 → 409 decoration_conflict, 위치는 새 이동 그대로",
  v1 === 1 && newer.status === 200 && newer.json?.decoration?.version === v1 + 1 &&
    older.status === 409 && older.json?.error === "decoration_conflict" && noDecorationData(older) &&
    find(await guest.list(roomId), retryId)?.x === 96,
  [v1, newer.json?.decoration, older.status],
);
const future = await guest.move(roomId, retryId, { x: 104, y: 70, version: 999 });
check("서버보다 앞선 버전의 이동도 409(기기 시계·번호를 믿지 않는다)", future.status === 409, future.text);
const noVersion = await guest.request("PATCH", `/api/rooms/${roomId}/decorations/${retryId}`, { body: { x: 100, y: 80 } });
check("버전 없는 이동 → 400", noVersion.status === 400 && noVersion.json?.error === "invalid_decoration", noVersion.text);

// 8-3. 경쟁 없는 재입장 뒤 정상 이동: 개인 코드로 다른 브라우저에서 같은 참여자로 들어와 목록의 버전으로 옮긴다
const personal = await guest.request("GET", `/api/rooms/${roomId}/personal-code`);
const otherDevice = new Browser("친구의 다른 기기");
const reentered = await otherDevice.request("POST", "/api/rooms/reenter", { body: { personalCode: personal.json?.personalCode } });
const seenThere = find(await otherDevice.list(roomId), retryId);
const movedThere = await otherDevice.move(roomId, retryId, { x: 100, y: 70, version: seenThere?.version });
const backHere = find(await guest.list(roomId), retryId);
check(
  "개인 코드로 재입장한 다른 기기에서 같은 참여자로 옮기기 → 200, 실제 좌표가 바뀌고 원래 기기 목록에도 보인다",
  reentered.json?.me?.id === guestId && movedThere.status === 200 && backHere?.x === 100 && backHere?.y === 70 && backHere?.version === seenThere?.version + 1,
  [reentered.status, movedThere.status, backHere],
);
const staleOriginal = await guest.move(roomId, retryId, { x: 92, y: 90, version: seenThere?.version });
check("원래 기기가 낡은 버전으로 옮기면 409, 다른 기기의 이동이 남는다", staleOriginal.status === 409 && find(await guest.list(roomId), retryId)?.x === 100, staleOriginal.text);

const removedFirst = await guest.remove(roomId, retryId);
const lateMove = await guest.move(roomId, retryId, { x: 100, y: 80, version: backHere?.version });
check("뗀 뒤 늦게 도착한 이동 → 404, 장식은 되살아나지 않는다", removedFirst.status === 204 && lateMove.status === 404 && !ids(await guest.list(roomId)).includes(retryId), lateMove.text);

// 8-4. 두 참여자가 같은 순간 달고 옮기기를 여러 번 반복해도 서로의 장식이 남는다
let rounds = 0;
const roundFailures = [];
for (let round = 0; round < 5; round++) {
  const [a, b] = await Promise.all([
    host.add(roomId, { kind: "ball", x: 96, y: 70 + round * 4 }),
    guest.add(roomId, { kind: "heart", x: 104, y: 70 + round * 4 }),
  ]);
  const aId = a.json?.decoration?.id;
  const bId = b.json?.decoration?.id;
  const [am, bm] = await Promise.all([
    host.move(roomId, aId, { x: 92, y: 74 + round * 4 }),
    guest.move(roomId, bId, { x: 108, y: 74 + round * 4 }),
  ]);
  const view = await host.list(roomId);
  const ok = a.status === 201 && b.status === 201 && am.status === 200 && bm.status === 200 &&
    find(view, aId)?.x === 92 && find(view, aId)?.participantId === hostId &&
    find(view, bId)?.x === 108 && find(view, bId)?.participantId === guestId;
  if (ok) rounds++;
  else roundFailures.push({ round, a: a.status, b: b.status, am: am.status, bm: bm.status });
}
check("두 참여자가 동시에 달고 옮기기 5회 반복 → 매번 둘 다 저장되고 위치·소유자 보존", rounds === 5, roundFailures);
const many = await Promise.all(Array.from({ length: 15 }, (_, i) => guest.add(roomId, { kind: "star", x: 100, y: 60 + i })));
check("한 참여자가 동시에 15개를 달아도 모두 저장된다(개수 제한 없음)", many.every((r) => r.status === 201), many.map((r) => r.status));

// 9. 떼기와 재방문
const beforeRemove = (await host.list(roomId)).headers.get("ETag");
const removeOwn = await guest.remove(roomId, guestStarId);
check("자기 장식 떼기 → 204", removeOwn.status === 204, removeOwn.text);
const removeAgain = await guest.remove(roomId, guestStarId);
check("이미 뗀 장식 다시 떼기 → 404 decoration_not_found", removeAgain.status === 404 && removeAgain.json?.error === "decoration_not_found", removeAgain.text);
const moveRemoved = await guest.move(roomId, guestStarId, { x: 100, y: 80 });
check("뗀 장식 옮기기 → 404", moveRemoved.status === 404, moveRemoved.text);
const hostView = await host.list(roomId, { "If-None-Match": beforeRemove });
check("뗀 장식은 이전 ETag로 조회한 다른 사람 목록에서도 사라진다", hostView.status === 200 && !ids(hostView).includes(guestStarId) && ids(hostView).includes(hostBallId), ids(hostView));

const revisit = guest.reopen("친구가 다시 연 탭");
const rejoin = await revisit.request("POST", "/api/rooms/join", { body: { code: created.json?.room?.code, name: "친구" } });
const revisitList = await revisit.list(roomId);
check(
  "다시 입장하면 저장된 장식과 위치를 그대로 읽는다",
  rejoin.json?.rejoined === true &&
    revisitList.status === 200 &&
    JSON.stringify(revisitList.json?.decorations) === JSON.stringify(hostView.json?.decorations),
  [rejoin.status, ids(revisitList).length, ids(hostView).length],
);
const forged = new Browser("위조 쿠키");
forged.cookies.set("tadak_session", randomBytes(32).toString("base64url"));
const forgedRemove = await forged.remove(roomId, hostBallId);
check("모르는 세션 토큰으로 떼기 → 404", forgedRemove.status === 404, forgedRemove.text);
const unknownId = await host.remove(roomId, randomUUID());
check("없는 장식 ID 떼기 → 404 decoration_not_found", unknownId.status === 404 && unknownId.json?.error === "decoration_not_found", unknownId.text);

if (failures) {
  console.log(`트리 장식 여정 점검 실패: ${failures}개`);
  process.exit(1);
}
console.log("트리 장식 여정 점검 모두 통과");
