import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoomPath, roomPath } from "../src/lib/router.ts";

const roomId = "c6067cdd-e7a6-4c06-848f-4f1e1a63039a";

test("정상 방 주소는 방 ID를 돌려준다", () => {
  assert.equal(matchRoomPath(`/rooms/${roomId}`), roomId);
  assert.equal(matchRoomPath(`/rooms/${roomId}/`), roomId);
  assert.equal(matchRoomPath(roomPath(roomId)), roomId);
});

test("잘못 인코딩된 방 주소는 예외 없이 방 경로가 아니다", () => {
  for (const path of ["/rooms/%E0%A4%A", "/rooms/%", "/rooms/%ZZ", `/rooms/${roomId}%`]) {
    assert.doesNotThrow(() => matchRoomPath(path), path);
    assert.equal(matchRoomPath(path), null, path);
  }
});

test("방 ID 모양이 아닌 주소는 방 경로가 아니다", () => {
  for (const path of [
    "/rooms/smoke",
    "/rooms/",
    `/rooms/${roomId.toUpperCase()}`,
    `/rooms/${encodeURIComponent(roomId)}x`,
    `/rooms/${roomId}/extra`,
    `/rooms/%63${roomId.slice(1)}`,
    "/",
  ]) {
    assert.equal(matchRoomPath(path), null, path);
  }
});
