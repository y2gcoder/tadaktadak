import assert from "node:assert/strict";
import { test } from "node:test";
import type { Decoration, DecorationKind } from "../shared/decorations.ts";
import { ApiFailure } from "../src/lib/api.ts";
import { DecorationSync, randomUuid, type DecorationApi, type Timers } from "../src/features/decorations/sync.ts";

const ROOM = "c6067cdd-e7a6-4c06-848f-4f1e1a63039a";
const POLL = 3000;
const TIMEOUT = 10_000;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
// 가짜 응답. fetch처럼 signal이 끊기면 AbortError로 끝난다.
function deferred<T>(signal: AbortSignal): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  promise.catch(() => {});
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

// 가짜 시계: 예약한 콜백을 직접 실행한다.
class FakeTimers implements Timers {
  now = 1_000_000;
  #next = 1;
  pending = new Map<number, { at: number; ms: number; callback: () => void }>();
  set(callback: () => void, ms: number) {
    const id = this.#next++;
    this.pending.set(id, { at: this.now + ms, ms, callback });
    return id;
  }
  clear(handle: unknown) {
    this.pending.delete(handle as number);
  }
  // 다음 재조회까지 남은 시간(요청 시간 제한 예약은 뺀다).
  nextPollIn(): number | null {
    const delays = [...this.pending.values()].filter((t) => t.ms !== TIMEOUT).map((t) => t.at - this.now);
    return delays.length ? Math.min(...delays) : null;
  }
  async advance(ms: number) {
    this.now += ms;
    for (const [id, t] of [...this.pending]) {
      if (t.at <= this.now) {
        this.pending.delete(id);
        t.callback();
      }
    }
    await flush();
  }
}

type ListResult = Awaited<ReturnType<DecorationApi["list"]>>;

class FakeApi implements DecorationApi {
  lists: { etag: string | null; signal: AbortSignal; reply: Deferred<ListResult> }[] = [];
  adds: { input: { id: string; kind: DecorationKind; x: number; y: number }; signal: AbortSignal; reply: Deferred<Decoration> }[] = [];
  moves: { id: string; input: { x: number; y: number; version: number }; signal: AbortSignal; reply: Deferred<Decoration> }[] = [];
  removes: { id: string; signal: AbortSignal; reply: Deferred<void> }[] = [];
  list(_roomId: string, etag: string | null, signal: AbortSignal) {
    const reply = deferred<ListResult>(signal);
    this.lists.push({ etag, signal, reply });
    return reply.promise;
  }
  add(_roomId: string, input: { id: string; kind: DecorationKind; x: number; y: number }, signal: AbortSignal) {
    const reply = deferred<Decoration>(signal);
    this.adds.push({ input, signal, reply });
    return reply.promise;
  }
  move(_roomId: string, id: string, input: { x: number; y: number; version: number }, signal: AbortSignal) {
    const reply = deferred<Decoration>(signal);
    this.moves.push({ id, input, signal, reply });
    return reply.promise;
  }
  remove(_roomId: string, id: string, signal: AbortSignal) {
    const reply = deferred<void>(signal);
    this.removes.push({ id, signal, reply });
    return reply.promise;
  }
}

function deco(id: string, participantId: string, x = 100, y = 80, kind: DecorationKind = "ball", version = 1): Decoration {
  return { id, participantId, kind, x, y, version, updatedAt: "2026-11-30T00:00:00.000Z" };
}

function setup() {
  const timers = new FakeTimers();
  const api = new FakeApi();
  let n = 0;
  const sync = new DecorationSync({
    roomId: ROOM,
    api,
    pollMs: POLL,
    maxBackoffMs: 30_000,
    requestTimeoutMs: TIMEOUT,
    timers,
    now: () => timers.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  });
  return { timers, api, sync };
}

async function startReady(initial: Decoration[] = []) {
  const ctx = setup();
  ctx.sync.start();
  ctx.api.lists[0]!.reply.resolve({ decorations: initial, etag: '"v1"' });
  await flush();
  return ctx;
}

const ids = (sync: DecorationSync) => sync.getSnapshot().decorations.map((d) => d.id);

test("시작하면 바로 읽고, 화면이 보이는 동안 3초마다 다시 읽는다(ETag 전달, 304는 그대로)", async () => {
  const { timers, api, sync } = await startReady([deco("a", "me")]);
  assert.equal(sync.getSnapshot().phase, "ready");
  assert.equal(timers.nextPollIn(), POLL);

  await timers.advance(POLL);
  assert.equal(api.lists.length, 2);
  assert.equal(api.lists[1]!.etag, '"v1"');
  api.lists[1]!.reply.resolve("not-modified");
  await flush();
  assert.deepEqual(ids(sync), ["a"]);
  assert.equal(sync.getSnapshot().lastSyncedAt, timers.now);

  await timers.advance(POLL);
  api.lists[2]!.reply.resolve({ decorations: [deco("a", "me"), deco("b", "friend", 95, 90)], etag: '"v2"' });
  await flush();
  assert.deepEqual(ids(sync), ["a", "b"]);
});

test("화면이 숨겨지면 재조회를 멈추고, 다시 보이면 바로 읽는다", async () => {
  const { timers, api, sync } = await startReady();
  sync.setActive(false);
  assert.equal(timers.nextPollIn(), null);
  await timers.advance(POLL * 10);
  assert.equal(api.lists.length, 1);
  sync.setActive(true);
  assert.equal(api.lists.length, 2);
});

test("읽기가 실패하면 간격을 두 배씩 늘리고(최대 30초) 성공하면 3초로 돌아간다", async () => {
  const { timers, api, sync } = await startReady();
  const delays: number[] = [];
  for (let i = 1; i <= 5; i++) {
    await timers.advance(timers.nextPollIn()!);
    api.lists[i]!.reply.reject(new ApiFailure(0, "network"));
    await flush();
    assert.equal(sync.getSnapshot().connection, "retrying");
    delays.push(timers.nextPollIn()!);
  }
  assert.deepEqual(delays, [6000, 12_000, 24_000, 30_000, 30_000]);
  assert.equal(sync.getSnapshot().phase, "ready", "이미 읽은 장식은 그대로 보여 준다");

  await timers.advance(30_000);
  api.lists[6]!.reply.resolve("not-modified");
  await flush();
  assert.equal(sync.getSnapshot().connection, "ok");
  assert.equal(timers.nextPollIn(), POLL);
});

test("읽기 응답이 10초 안에 오지 않으면 요청을 끊고 다시 시도한다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  await timers.advance(TIMEOUT);
  assert.equal(api.lists[1]!.signal.aborted, true);
  assert.equal(sync.getSnapshot().connection, "retrying");
  assert.equal(timers.nextPollIn(), 6000);
});

test("세션이 방 참여자가 아니면(404) 재조회를 멈춘다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  api.lists[1]!.reply.reject(new ApiFailure(404, "room_not_found"));
  await flush();
  assert.equal(sync.getSnapshot().phase, "denied");
  assert.equal(timers.nextPollIn(), null);
  await sync.refresh();
  assert.equal(api.lists.length, 2);
});

test("단 장식은 화면이 만든 ID로 바로 보이고, 저장되면 목록을 다시 읽는다", async () => {
  const { api, sync } = await startReady();
  const added = sync.add("star", 100, 70, "me");
  await flush();
  const id = api.adds[0]!.input.id;
  assert.deepEqual(ids(sync), [id]);
  assert.ok(sync.getSnapshot().pending.has(id));
  assert.deepEqual(api.adds[0]!.input, { id, kind: "star", x: 100, y: 70 });

  api.adds[0]!.reply.resolve(deco(id, "me", 100, 70, "star"));
  assert.equal(await added, true);
  await flush();
  assert.deepEqual(ids(sync), [id]);
  assert.equal(sync.getSnapshot().pending.size, 0);
  assert.equal(api.lists.length, 2, "저장 직후 다시 읽는다");
  assert.equal(api.lists[1]!.etag, null, "저장 뒤에는 ETag 없이 전체를 읽는다");
});

test("저장 중에 출발한 목록과 저장 중에 도착한 목록은 버린다(방금 단 장식이 사라지지 않는다)", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  const stale = api.lists[1]!;
  const added = sync.add("ball", 100, 80, "me");
  await flush();
  const id = api.adds[0]!.input.id;
  api.adds[0]!.reply.resolve(deco(id, "me"));
  await added;
  stale.reply.resolve({ decorations: [], etag: '"old"' });
  await flush();
  assert.deepEqual(ids(sync), [id]);

  const fresh = api.lists.at(-1)!;
  assert.notEqual(fresh, stale);
  assert.equal(fresh.etag, null);
  fresh.reply.resolve({ decorations: [deco(id, "me"), deco("f1", "friend")], etag: '"v3"' });
  await flush();
  assert.deepEqual(ids(sync), [id, "f1"]);
});

test("거절된 달기(트리 밖)는 화면에서 빼고 이유를 알린다", async () => {
  const { api, sync } = await startReady();
  const added = sync.add("ball", 100, 80, "me");
  await flush();
  api.adds[0]!.reply.reject(new ApiFailure(400, "invalid_decoration"));
  assert.equal(await added, false);
  assert.equal(sync.getSnapshot().decorations.length, 0);
  assert.equal(sync.getSnapshot().notice?.kind, "off_tree");
  sync.dismissNotice();
  assert.equal(sync.getSnapshot().notice, null);
});

test("쓰기 응답이 10초 안에 오지 않으면 끊고, 그동안 막혀 있던 목록 갱신을 다시 받는다", async () => {
  const { timers, api, sync } = await startReady();
  const added = sync.add("ball", 100, 80, "me");
  await flush();
  const id = api.adds[0]!.input.id;
  // 무응답 동안 도착한 목록은 버린다.
  await timers.advance(POLL);
  api.lists[1]!.reply.resolve({ decorations: [deco("f1", "friend")], etag: '"v2"' });
  await flush();
  assert.deepEqual(ids(sync), [id]);

  await timers.advance(TIMEOUT - POLL);
  assert.equal(api.adds[0]!.signal.aborted, true);
  assert.equal(await added, false);
  assert.equal(sync.getSnapshot().notice?.kind, "unconfirmed");
  assert.equal(sync.getSnapshot().pending.size, 0);
  // 쓰기가 끝났으니 바로 서버 상태를 읽는다. 서버는 같은 ID로 저장해 두었다(응답만 잃음).
  const after = api.lists.at(-1)!;
  assert.equal(after.etag, null);
  after.reply.resolve({ decorations: [deco("f1", "friend"), deco(id, "me")], etag: '"v3"' });
  await flush();
  assert.deepEqual(ids(sync), ["f1", id], "저장된 장식이 같은 ID로 한 번만 보인다");
  // 그 뒤로는 평소처럼 3초마다 받아들인다.
  await timers.advance(POLL);
  api.lists.at(-1)!.reply.resolve({ decorations: [deco("f1", "friend"), deco(id, "me"), deco("f2", "friend")], etag: '"v4"' });
  await flush();
  assert.deepEqual(ids(sync), ["f1", id, "f2"]);
});

test("전송이 늦어진 달기는 빈 목록·304를 받아도 미확인으로 남아, 같은 자리 재시도가 같은 ID를 쓴다", async () => {
  const { timers, api, sync } = await startReady();
  const added = sync.add("ball", 100, 80, "me");
  await flush();
  const first = api.adds[0]!.input.id;
  // 첫 요청이 네트워크에서 늦어지는 사이 화면에는 오류가 난다.
  api.adds[0]!.reply.reject(new ApiFailure(0, "network"));
  assert.equal(await added, false);
  assert.equal(sync.getSnapshot().notice?.kind, "unconfirmed");
  // 아직 비어 있는 서버 목록과 304를 받아도 저장되지 않았다고 확정하지 않는다.
  api.lists.at(-1)!.reply.resolve({ decorations: [], etag: '"v2"' });
  await flush();
  assert.deepEqual(ids(sync), []);
  await timers.advance(POLL);
  assert.equal(api.lists.at(-1)!.etag, '"v2"');
  api.lists.at(-1)!.reply.resolve("not-modified");
  await flush();

  const retried = sync.add("ball", 100, 80, "me");
  await flush();
  assert.equal(api.adds[1]!.input.id, first, "같은 모양·같은 자리는 같은 ID로 다시 보낸다");
  api.adds[1]!.reply.resolve(deco(first, "me")); // 201: 이 재시도가 먼저 저장됐다(늦은 첫 요청은 서버에서 같은 ID라 중복되지 않는다)
  assert.equal(await retried, true);
  api.lists.at(-1)!.reply.resolve({ decorations: [deco(first, "me")], etag: '"v3"' });
  await flush();
  assert.deepEqual(ids(sync), [first]);

  // 결과가 확정된 뒤 같은 자리에 또 달면 의도한 새 장식이다.
  void sync.add("ball", 100, 80, "me");
  await flush();
  assert.notEqual(api.adds[2]!.input.id, first);
});

test("미확인 달기는 목록에 그 ID가 나타나면 확정되고, 그 뒤 같은 자리 달기는 새 ID다", async () => {
  const { timers, api, sync } = await startReady();
  void sync.add("star", 96, 84, "me");
  await flush();
  const first = api.adds[0]!.input.id;
  api.adds[0]!.reply.reject(new ApiFailure(0, "network"));
  await flush();
  api.lists.at(-1)!.reply.resolve({ decorations: [], etag: '"v2"' });
  await flush();
  // 늦어진 첫 요청이 서버에 도착해 다음 재조회 목록에 나타난다.
  await timers.advance(POLL);
  api.lists.at(-1)!.reply.resolve({ decorations: [deco(first, "me", 96, 84, "star")], etag: '"v3"' });
  await flush();
  assert.deepEqual(ids(sync), [first]);
  void sync.add("star", 96, 84, "me");
  await flush();
  assert.notEqual(api.adds[1]!.input.id, first);
});

test("같은 장식의 쓰기는 차례로 보낸다: 달기 → 옮기기 → 떼기, 옮기기는 앞선 저장이 돌려준 서버 버전을 쓴다", async () => {
  const { timers, api, sync } = await startReady();
  const added = sync.add("ball", 100, 80, "me");
  await flush();
  const id = api.adds[0]!.input.id;
  const moved1 = sync.move(id, 96, 84);
  const moved2 = sync.move(id, 104, 90);
  const removed = sync.remove(id);
  await flush();
  assert.equal(api.moves.length, 0, "달기가 끝나기 전에는 옮기기를 보내지 않는다");
  assert.deepEqual(ids(sync), [], "화면에는 마지막 의도(떼기)가 바로 보인다");

  api.adds[0]!.reply.resolve(deco(id, "me"));
  await flush();
  assert.equal(api.moves.length, 1);
  assert.equal(api.removes.length, 0);
  assert.equal(api.moves[0]!.input.version, 1, "달기 응답의 버전");
  api.moves[0]!.reply.resolve(deco(id, "me", 96, 84, "ball", 2));
  await flush();
  assert.equal(api.moves.length, 2);
  assert.equal(api.moves[1]!.input.version, 2, "첫 옮기기 응답의 버전");
  assert.equal(api.removes.length, 0, "두 번째 옮기기가 끝나기 전에는 떼기를 보내지 않는다");
  api.moves[1]!.reply.resolve(deco(id, "me", 104, 90, "ball", 3));
  await flush();
  assert.equal(api.removes.length, 1);
  assert.deepEqual(ids(sync), [], "늦게 끝난 옮기기가 뗀 장식을 되살리지 않는다");
  api.removes[0]!.reply.resolve();
  assert.deepEqual(await Promise.all([added, moved1, moved2, removed]), [true, true, true, true]);
  await timers.advance(0);
  assert.equal(sync.getSnapshot().pending.size, 0);
});

test("달기가 확인되지 않으면 뒤에 줄 선 옮기기·떼기는 보내지 않는다", async () => {
  const { timers, api, sync } = await startReady();
  void sync.add("ball", 100, 80, "me");
  await flush();
  const id = api.adds[0]!.input.id;
  const moved = sync.move(id, 96, 84);
  await timers.advance(TIMEOUT);
  assert.equal(await moved, false);
  assert.equal(api.moves.length, 0);
  assert.deepEqual(ids(sync), []);
});

test("옮기기가 거절되면 원래 자리로, 확인되지 않으면 되돌린 뒤 서버 상태로 맞춘다", async () => {
  const { timers, api, sync } = await startReady([deco("f1", "friend", 100, 80), deco("a", "me", 100, 60)]);
  const stolen = sync.move("f1", 95, 90);
  await flush();
  api.moves[0]!.reply.reject(new ApiFailure(403, "not_owner"));
  assert.equal(await stolen, false);
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => [d.x, d.y]), [[100, 80], [100, 60]]);
  assert.equal(sync.getSnapshot().notice?.kind, "not_owner");

  const slow = sync.move("a", 96, 90);
  await flush();
  await timers.advance(TIMEOUT);
  assert.equal(await slow, false);
  assert.equal(sync.getSnapshot().notice?.kind, "unconfirmed");
  assert.deepEqual([sync.getSnapshot().decorations[1]!.x, sync.getSnapshot().decorations[1]!.y], [100, 60]);
  // 실제로는 서버에 반영됐다면 다음 목록이 그 위치를 보여 준다.
  api.lists.at(-1)!.reply.resolve({ decorations: [deco("f1", "friend", 100, 80), deco("a", "me", 96, 90)], etag: '"v2"' });
  await flush();
  assert.deepEqual([sync.getSnapshot().decorations[1]!.x, sync.getSnapshot().decorations[1]!.y], [96, 90]);
});

test("떼기가 확인되지 않으면 되돌리고, 이미 없는 장식이면 그대로 둔다", async () => {
  const { api, sync } = await startReady([deco("a", "me"), deco("b", "me", 100, 60), deco("c", "me", 100, 50)]);
  const removed = sync.remove("b");
  await flush();
  assert.deepEqual(ids(sync), ["a", "c"]);
  api.removes[0]!.reply.reject(new ApiFailure(503, "internal"));
  assert.equal(await removed, false);
  assert.deepEqual(ids(sync), ["a", "b", "c"]);
  assert.equal(sync.getSnapshot().notice?.kind, "unconfirmed");

  sync.dismissNotice();
  const already = sync.remove("c");
  await flush();
  api.removes[1]!.reply.reject(new ApiFailure(404, "decoration_not_found"));
  assert.equal(await already, true);
  assert.deepEqual(ids(sync), ["a", "b"]);
  assert.equal(sync.getSnapshot().notice, null);
});

test("연결이 돌아오면 기다리던 쓰기를 끊고 바로 서버 상태를 읽는다", async () => {
  const { timers, api, sync } = await startReady([deco("a", "me")]);
  await timers.advance(POLL);
  api.lists[1]!.reply.reject(new ApiFailure(0, "network"));
  await flush();
  const moving = sync.move("a", 96, 90);
  await flush();
  assert.equal(api.moves.length, 1);

  const before = api.lists.length;
  sync.reconnect();
  await flush();
  assert.equal(api.moves[0]!.signal.aborted, true);
  assert.equal(await moving, false);
  const latest = api.lists.at(-1)!;
  assert.ok(api.lists.length > before, "타이머를 기다리지 않고 바로 읽는다");
  latest.reply.resolve({ decorations: [deco("a", "me", 100, 80), deco("f1", "friend")], etag: '"v2"' });
  await flush();
  assert.deepEqual(ids(sync), ["a", "f1"]);
  assert.equal(sync.getSnapshot().connection, "ok");
  assert.equal(timers.nextPollIn(), POLL);
});

test("두 참여자의 쓰기가 섞여도 각자 자기 장식만 바뀐다(목록은 서버 기준)", async () => {
  const me = await startReady([deco("mine", "me", 100, 80), deco("theirs", "friend", 100, 60)]);
  const moved = me.sync.move("mine", 96, 90);
  await flush();
  me.api.moves[0]!.reply.resolve(deco("mine", "me", 96, 90));
  await moved;
  // 친구가 같은 때 자기 장식을 옮긴 결과가 다음 목록에 들어 있다.
  me.api.lists.at(-1)!.reply.resolve({ decorations: [deco("mine", "me", 96, 90), deco("theirs", "friend", 104, 70)], etag: '"v2"' });
  await flush();
  assert.deepEqual(
    me.sync.getSnapshot().decorations.map((d) => [d.id, d.x, d.y]),
    [["mine", 96, 90], ["theirs", 104, 70]],
  );
});

test("옮기기는 목록의 서버 버전으로 보내고, 기기 시계와 상관없다", async () => {
  const { timers, api, sync } = await startReady([deco("a", "me", 100, 80, "ball", 7)]);
  timers.now += 7 * 24 * 60 * 60 * 1000; // 기기 시계가 7일 앞서도
  const moved = sync.move("a", 96, 90);
  await flush();
  assert.equal(api.moves[0]!.input.version, 7);
  api.moves[0]!.reply.resolve(deco("a", "me", 96, 90, "ball", 8));
  assert.equal(await moved, true);
  timers.now -= 14 * 24 * 60 * 60 * 1000; // 뒤처져도 다음 옮기기는 서버 버전 8로 보낸다
  void sync.move("a", 104, 70);
  await flush();
  assert.equal(api.moves[1]!.input.version, 8);
});

test("다른 곳에서 먼저 옮겨 버전이 다르면(409) 되돌리고 알린 뒤 서버 목록으로 맞춘다", async () => {
  const { api, sync } = await startReady([deco("a", "me", 100, 80, "ball", 3)]);
  const moved = sync.move("a", 96, 90);
  await flush();
  api.moves[0]!.reply.reject(new ApiFailure(409, "decoration_conflict"));
  assert.equal(await moved, false);
  assert.equal(sync.getSnapshot().notice?.kind, "conflict");
  assert.deepEqual([sync.getSnapshot().decorations[0]!.x, sync.getSnapshot().decorations[0]!.y], [100, 80]);
  const after = api.lists.at(-1)!;
  assert.equal(after.etag, null);
  after.reply.resolve({ decorations: [deco("a", "me", 104, 70, "ball", 4)], etag: '"v2"' });
  await flush();
  assert.deepEqual([sync.getSnapshot().decorations[0]!.x, sync.getSnapshot().decorations[0]!.y], [104, 70]);
  void sync.move("a", 100, 60);
  await flush();
  assert.equal(api.moves[1]!.input.version, 4, "다시 옮길 때는 새로 읽은 버전");
});

test("저장 여부를 모르는 달기를 목록 확인 전에 같은 자리에서 다시 달면 같은 ID로 보낸다", async () => {
  const { timers, api, sync } = await startReady();
  void sync.add("ball", 100, 80, "me");
  await flush();
  const first = api.adds[0]!.input.id;
  await timers.advance(TIMEOUT); // 응답 유실
  assert.equal(sync.getSnapshot().notice?.kind, "unconfirmed");
  const slowList = api.lists.at(-1)!; // 목록 재조회가 늦어지는 동안

  const retried = sync.add("ball", 100, 80, "me");
  await flush();
  assert.equal(api.adds[1]!.input.id, first, "같은 모양·같은 자리는 같은 ID");
  api.adds[1]!.reply.resolve(deco(first, "me")); // 서버는 이미 있던 장식을 200으로 돌려준다
  assert.equal(await retried, true);
  assert.deepEqual(ids(sync), [first]);

  // 다른 자리나 다른 모양은 새 장식이다.
  void sync.add("ball", 96, 84, "me");
  void sync.add("star", 100, 80, "me");
  await flush();
  assert.notEqual(api.adds[2]!.input.id, first);
  assert.notEqual(api.adds[3]!.input.id, first);
  assert.notEqual(api.adds[2]!.input.id, api.adds[3]!.input.id);
  slowList.reply.resolve({ decorations: [], etag: '"stale"' });
  await flush();
  assert.ok(ids(sync).includes(first), "늦게 온 낡은 목록이 확인된 장식을 지우지 않는다");
});

test("서버 목록으로 확인된 뒤 같은 자리에 다시 달면 새 장식이다", async () => {
  const { timers, api, sync } = await startReady();
  void sync.add("ball", 100, 80, "me");
  await flush();
  const first = api.adds[0]!.input.id;
  await timers.advance(TIMEOUT);
  api.lists.at(-1)!.reply.resolve({ decorations: [deco(first, "me")], etag: '"v2"' }); // 저장돼 있었다
  await flush();
  assert.deepEqual(ids(sync), [first]);
  void sync.add("ball", 100, 80, "me");
  await flush();
  assert.notEqual(api.adds[1]!.input.id, first);
});

test("멈추면 진행 중인 요청을 끊고 더 읽지 않는다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  sync.stop();
  assert.equal(api.lists[1]!.signal.aborted, true);
  await timers.advance(POLL * 3);
  assert.equal(api.lists.length, 2);
});

test("장식 ID는 소문자 UUID v4 모양이다(LAN http 주소에서도 만들 수 있다)", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const id = randomUuid();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 200);
});
