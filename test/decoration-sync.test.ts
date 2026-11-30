import assert from "node:assert/strict";
import { test } from "node:test";
import type { Decoration, DecorationKind } from "../shared/decorations.ts";
import { ApiFailure } from "../src/lib/api.ts";
import { DecorationSync, PENDING_PREFIX, type DecorationApi, type Timers } from "../src/features/decorations/sync.ts";

const ROOM = "c6067cdd-e7a6-4c06-848f-4f1e1a63039a";
const POLL = 3000;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

// 가짜 시계: 예약한 콜백을 직접 실행한다.
class FakeTimers implements Timers {
  now = 0;
  #next = 1;
  pending = new Map<number, { at: number; callback: () => void }>();
  set(callback: () => void, ms: number) {
    const id = this.#next++;
    this.pending.set(id, { at: this.now + ms, callback });
    return id;
  }
  clear(handle: unknown) {
    this.pending.delete(handle as number);
  }
  // 가장 이른 예약(요청 시간 제한 제외)까지의 남은 시간.
  nextPollIn(timeoutMs: number): number | null {
    const delays = [...this.pending.values()].map((t) => t.at - this.now).filter((d) => d !== timeoutMs);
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

type ListCall = { etag: string | null; signal: AbortSignal; reply: Deferred<Awaited<ReturnType<DecorationApi["list"]>>> };

class FakeApi implements DecorationApi {
  lists: ListCall[] = [];
  adds: { input: { kind: DecorationKind; x: number; y: number }; reply: Deferred<Decoration> }[] = [];
  moves: { id: string; position: { x: number; y: number }; reply: Deferred<Decoration> }[] = [];
  removes: { id: string; reply: Deferred<void> }[] = [];
  list(_roomId: string, etag: string | null, signal: AbortSignal) {
    const reply = deferred<Awaited<ReturnType<DecorationApi["list"]>>>();
    this.lists.push({ etag, signal, reply });
    return reply.promise;
  }
  add(_roomId: string, input: { kind: DecorationKind; x: number; y: number }) {
    const reply = deferred<Decoration>();
    this.adds.push({ input, reply });
    return reply.promise;
  }
  move(_roomId: string, id: string, position: { x: number; y: number }) {
    const reply = deferred<Decoration>();
    this.moves.push({ id, position, reply });
    return reply.promise;
  }
  remove(_roomId: string, id: string) {
    const reply = deferred<void>();
    this.removes.push({ id, reply });
    return reply.promise;
  }
}

function deco(id: string, participantId: string, x = 100, y = 80, kind: DecorationKind = "ball"): Decoration {
  return { id, participantId, kind, x, y, updatedAt: "2026-11-30T00:00:00.000Z" };
}

function setup() {
  const timers = new FakeTimers();
  const api = new FakeApi();
  const sync = new DecorationSync({ roomId: ROOM, api, pollMs: POLL, maxBackoffMs: 30_000, requestTimeoutMs: 10_000, timers, now: () => timers.now });
  return { timers, api, sync };
}

async function startReady(initial: Decoration[] = []) {
  const ctx = setup();
  ctx.sync.start();
  ctx.api.lists[0]!.reply.resolve({ decorations: initial, etag: '"v1"' });
  await flush();
  return ctx;
}

test("시작하면 바로 읽고, 화면이 보이는 동안 3초마다 다시 읽는다(ETag 전달, 304는 그대로)", async () => {
  const { timers, api, sync } = await startReady([deco("a", "me")]);
  assert.equal(sync.getSnapshot().phase, "ready");
  assert.equal(sync.getSnapshot().decorations.length, 1);
  assert.equal(timers.nextPollIn(10_000), POLL);

  await timers.advance(POLL);
  assert.equal(api.lists.length, 2);
  assert.equal(api.lists[1]!.etag, '"v1"');
  api.lists[1]!.reply.resolve("not-modified");
  await flush();
  assert.equal(sync.getSnapshot().decorations.length, 1);
  assert.equal(sync.getSnapshot().lastSyncedAt, POLL);

  await timers.advance(POLL);
  api.lists[2]!.reply.resolve({ decorations: [deco("a", "me"), deco("b", "friend", 95, 90)], etag: '"v2"' });
  await flush();
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["a", "b"]);
});

test("화면이 숨겨지면 재조회를 멈추고, 다시 보이면 바로 읽는다", async () => {
  const { timers, api, sync } = await startReady();
  sync.setActive(false);
  assert.equal(timers.nextPollIn(10_000), null);
  await timers.advance(POLL * 10);
  assert.equal(api.lists.length, 1);
  sync.setActive(true);
  assert.equal(api.lists.length, 2);
});

test("읽기가 실패하면 간격을 두 배씩 늘리고(최대 30초) 성공하면 3초로 돌아간다", async () => {
  const { timers, api, sync } = await startReady();
  const delays: number[] = [];
  for (let i = 1; i <= 5; i++) {
    await timers.advance(timers.nextPollIn(10_000)!);
    api.lists[i]!.reply.reject(new ApiFailure(0, "network"));
    await flush();
    assert.equal(sync.getSnapshot().connection, "retrying");
    delays.push(timers.nextPollIn(10_000)!);
  }
  assert.deepEqual(delays, [6000, 12_000, 24_000, 30_000, 30_000]);
  assert.equal(sync.getSnapshot().phase, "ready", "이미 읽은 장식은 그대로 보여 준다");

  await timers.advance(30_000);
  api.lists[6]!.reply.resolve("not-modified");
  await flush();
  assert.equal(sync.getSnapshot().connection, "ok");
  assert.equal(timers.nextPollIn(10_000), POLL);
});

test("응답이 10초 안에 오지 않으면 요청을 끊고 다시 시도한다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  const hanging = api.lists[1]!;
  hanging.reply.promise.catch(() => {});
  hanging.signal.addEventListener("abort", () => hanging.reply.reject(new DOMException("timeout", "AbortError")));
  await timers.advance(10_000);
  assert.equal(hanging.signal.aborted, true);
  assert.equal(sync.getSnapshot().connection, "retrying");
  assert.equal(timers.nextPollIn(10_000), 6000);
});

test("세션이 방 참여자가 아니면(404) 재조회를 멈춘다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  api.lists[1]!.reply.reject(new ApiFailure(404, "room_not_found"));
  await flush();
  assert.equal(sync.getSnapshot().phase, "denied");
  assert.equal(timers.nextPollIn(10_000), null);
  await sync.refresh();
  assert.equal(api.lists.length, 2);
});

test("단 장식은 바로 보이고, 저장되면 서버 ID로 바뀐 뒤 목록을 다시 읽는다", async () => {
  const { api, sync } = await startReady();
  const added = sync.add("star", 100, 70, "me");
  const temp = sync.getSnapshot().decorations[0]!;
  assert.ok(temp.id.startsWith(PENDING_PREFIX));
  assert.ok(sync.getSnapshot().pending.has(temp.id));
  assert.deepEqual(api.adds[0]!.input, { kind: "star", x: 100, y: 70 });

  api.adds[0]!.reply.resolve(deco("s1", "me", 100, 70, "star"));
  assert.equal(await added, true);
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["s1"]);
  assert.equal(sync.getSnapshot().pending.size, 0);
  assert.equal(api.lists.length, 2, "저장 직후 다시 읽는다");
  assert.equal(api.lists[1]!.etag, null, "저장 뒤에는 ETag 없이 전체를 읽는다");
});

test("저장 중에 출발한 목록과 저장 중에 도착한 목록은 버린다(방금 단 장식이 사라지지 않는다)", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  const stale = api.lists[1]!; // 저장 전에 출발한 목록
  const added = sync.add("ball", 100, 80, "me");
  api.adds[0]!.reply.resolve(deco("b1", "me"));
  await added;
  stale.reply.resolve({ decorations: [], etag: '"old"' });
  await flush();
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["b1"]);

  // 그 뒤에 읽은 목록(서버 상태)은 받아들이고, 버린 목록의 ETag는 쓰지 않는다.
  const fresh = api.lists.at(-1)!;
  assert.notEqual(fresh, stale);
  assert.equal(fresh.etag, null);
  fresh.reply.resolve({ decorations: [deco("b1", "me"), deco("f1", "friend")], etag: '"v3"' });
  await flush();
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["b1", "f1"]);
});

test("달기가 실패하면 임시 장식을 지우고 이유를 알린다", async () => {
  const { api, sync } = await startReady();
  const added = sync.add("ball", 100, 80, "me");
  api.adds[0]!.reply.reject(new ApiFailure(409, "decoration_limit"));
  assert.equal(await added, false);
  assert.equal(sync.getSnapshot().decorations.length, 0);
  assert.equal(sync.getSnapshot().notice?.kind, "limit");

  const again = sync.add("ball", 100, 80, "me");
  api.adds[1]!.reply.reject(new ApiFailure(0, "network"));
  await again;
  assert.equal(sync.getSnapshot().notice?.kind, "save_failed");
  sync.dismissNotice();
  assert.equal(sync.getSnapshot().notice, null);
});

test("옮기기가 거절되면 원래 자리로 되돌린다", async () => {
  const { api, sync } = await startReady([deco("f1", "friend", 100, 80)]);
  const moved = sync.move("f1", 95, 90);
  assert.deepEqual(
    sync.getSnapshot().decorations.map((d) => [d.x, d.y]),
    [[95, 90]],
  );
  api.moves[0]!.reply.reject(new ApiFailure(403, "not_owner"));
  assert.equal(await moved, false);
  assert.deepEqual(
    sync.getSnapshot().decorations.map((d) => [d.x, d.y]),
    [[100, 80]],
  );
  assert.equal(sync.getSnapshot().notice?.kind, "not_owner");
});

test("옮기기는 서버가 돌려준 장식으로 맞추고, 없어진 장식이면 목록에서 뺀다", async () => {
  const { api, sync } = await startReady([deco("a", "me", 100, 80), deco("b", "me", 100, 60)]);
  const ok = sync.move("a", 96, 90);
  api.moves[0]!.reply.resolve({ ...deco("a", "me", 96, 90), updatedAt: "2026-11-30T00:01:00.000Z" });
  assert.equal(await ok, true);
  assert.equal(sync.getSnapshot().decorations[0]!.updatedAt, "2026-11-30T00:01:00.000Z");

  const gone = sync.move("b", 100, 70);
  api.moves[1]!.reply.reject(new ApiFailure(404, "decoration_not_found"));
  await gone;
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["a"]);
  assert.equal(sync.getSnapshot().notice?.kind, "gone");
});

test("떼기가 실패하면 같은 자리에 되돌리고, 이미 없는 장식이면 그대로 둔다", async () => {
  const { api, sync } = await startReady([deco("a", "me"), deco("b", "me", 100, 60), deco("c", "me", 100, 50)]);
  const removed = sync.remove("b");
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["a", "c"]);
  api.removes[0]!.reply.reject(new ApiFailure(0, "network"));
  assert.equal(await removed, false);
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["a", "b", "c"]);
  assert.equal(sync.getSnapshot().notice?.kind, "save_failed");

  sync.dismissNotice();
  const already = sync.remove("c");
  api.removes[1]!.reply.reject(new ApiFailure(404, "decoration_not_found"));
  assert.equal(await already, true);
  assert.deepEqual(sync.getSnapshot().decorations.map((d) => d.id), ["a", "b"]);
  assert.equal(sync.getSnapshot().notice, null);
});

test("멈추면 진행 중인 요청을 끊고 더 읽지 않는다", async () => {
  const { timers, api, sync } = await startReady();
  await timers.advance(POLL);
  sync.stop();
  assert.equal(api.lists[1]!.signal.aborted, true);
  await timers.advance(POLL * 3);
  assert.equal(api.lists.length, 2);
});
