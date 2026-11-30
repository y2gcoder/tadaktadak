// 열린 거실의 트리 장식 동기화(#8). React와 분리해 두어 재조회 간격·실패 처리·저장 경합을 단위 테스트로 확인한다.
//
// - 화면이 보이는 동안 pollMs마다 목록을 다시 읽는다(ETag가 같으면 304). 숨겨지면 멈추고, 다시 보이면 바로 읽는다.
// - 읽기에 실패하면 간격을 두 배씩(최대 maxBackoffMs) 늘려 다시 시도하고, 성공하면 원래 간격으로 돌아간다.
// - 내 변경(달기·옮기기·떼기)은 화면에 먼저 반영하고, 거절되면 되돌리며 이유를 notice로 알린다.
// - 변경이 진행 중이거나 목록 요청이 출발한 뒤 변경이 끝났으면 그 목록은 버린다. 낡은 목록이 방금 단 장식을 지우지 않게 한다.
// - 읽기와 쓰기 모두 requestTimeoutMs 안에 끝낸다. 쓰기의 응답을 못 받으면(시간 초과·연결 끊김·5xx) 저장됐는지 모르므로
//   화면 변경을 되돌리고 서버 목록을 다시 읽어 실제 상태로 맞춘다. 연결이 돌아오면(reconnect) 기다리던 쓰기를 끊고 바로 읽는다.
// - 달기는 화면이 만든 장식 ID로 보낸다. 서버는 같은 ID를 한 번만 저장한다. 저장됐는지 모르는 달기는 결과가 확정될 때까지
//   (목록에 그 ID가 나타나거나, 같은 ID로 다시 보낸 달기가 응답을 받을 때까지) 기억해 두고, 같은 모양·같은 자리의 달기는
//   그 ID를 다시 쓴다. 목록에 없거나 304라는 것만으로는 늦게 도착할 첫 요청이 저장되지 않는다고 확정할 수 없기 때문이다.
// - 같은 장식의 쓰기는 하나씩 차례로 보낸다(달기 → 옮기기 → 떼기 순서 유지). 옮기기에는 화면이 마지막으로 본 서버 버전을 붙인다.
//   서버는 버전이 같을 때만 옮기므로, 끊어 둔 옛 요청이 늦게 도착하거나 다른 기기가 먼저 옮겼으면 409로 거절하고
//   화면은 서버 목록으로 맞춘다. 순서에 기기 시계를 쓰지 않는다.
import type { Decoration, DecorationKind } from "../../../shared/decorations.ts";
import { ApiFailure } from "../../lib/api.ts";

export type DecorationApi = {
  list(roomId: string, etag: string | null, signal: AbortSignal): Promise<{ decorations: Decoration[]; etag: string | null } | "not-modified">;
  add(roomId: string, input: { id: string; kind: DecorationKind; x: number; y: number }, signal: AbortSignal): Promise<Decoration>;
  move(roomId: string, id: string, input: { x: number; y: number; version: number }, signal: AbortSignal): Promise<Decoration>;
  remove(roomId: string, id: string, signal: AbortSignal): Promise<void>;
};

// unconfirmed: 응답을 못 받아 저장됐는지 모른다(서버 목록으로 다시 맞춘다).
// conflict: 그 사이 다른 곳에서 먼저 바뀌어 옮기지 않았다(서버 목록으로 다시 맞춘다).
export type NoticeKind = "not_owner" | "gone" | "off_tree" | "unconfirmed" | "conflict";

export type SyncSnapshot = {
  decorations: readonly Decoration[];
  // 쓰기를 보내는 중이거나 차례를 기다리는 장식 ID.
  pending: ReadonlySet<string>;
  // loading: 아직 한 번도 못 읽음, ready: 읽음, denied: 세션이 방 참여자가 아님(재조회 중단)
  phase: "loading" | "ready" | "denied";
  // retrying: 마지막 읽기가 실패해 다시 시도하는 중
  connection: "ok" | "retrying";
  lastSyncedAt: number | null;
  notice: { kind: NoticeKind; id: number } | null;
};

export type Timers = {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
};

export type SyncOptions = {
  roomId: string;
  api: DecorationApi;
  pollMs: number;
  maxBackoffMs?: number;
  requestTimeoutMs?: number;
  timers?: Timers;
  now?: () => number;
  newId?: () => string;
};

type Outcome = "ok" | "rejected" | "unconfirmed" | "denied";

export class DecorationSync {
  readonly #roomId: string;
  readonly #api: DecorationApi;
  readonly #pollMs: number;
  readonly #maxBackoffMs: number;
  readonly #requestTimeoutMs: number;
  readonly #timers: Timers;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #listeners = new Set<() => void>();

  #snapshot: SyncSnapshot = {
    decorations: [],
    pending: new Set(),
    phase: "loading",
    connection: "ok",
    lastSyncedAt: null,
    notice: null,
  };
  #running = false;
  #active = true;
  #timer: unknown = null;
  #listing: AbortController | null = null;
  #refreshAgain = false;
  #failures = 0;
  #etag: string | null = null;
  // 변경이 시작되거나 끝날 때마다 늘어난다. 목록 요청이 출발할 때 값과 도착할 때 값이 다르면 그 목록을 버린다.
  #epoch = 0;
  #inFlight = 0;
  #noticeIds = 0;
  // 장식마다 마지막으로 본 서버 버전(목록·저장 응답으로 갱신).
  readonly #versions = new Map<string, number>();
  // 저장됐는지 모르는 달기. 결과가 확정될 때까지(목록에 그 ID가 보이거나 같은 ID 재시도가 응답을 받을 때까지) 같은 모양·자리의 달기는 이 ID를 다시 쓴다.
  readonly #unconfirmedAdds = new Map<string, { kind: DecorationKind; x: number; y: number }>();
  // 장식마다 차례를 기다리는 쓰기 사슬과, 지금 보내는 쓰기 요청들.
  readonly #queues = new Map<string, Promise<void>>();
  readonly #writing = new Set<AbortController>();
  // 달기가 저장되지 않았거나 확인되지 않은 장식. 그 뒤에 줄 선 옮기기·떼기는 보내지 않는다.
  readonly #dropped = new Set<string>();

  constructor(options: SyncOptions) {
    this.#roomId = options.roomId;
    this.#api = options.api;
    this.#pollMs = options.pollMs;
    this.#maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
    this.#timers = options.timers ?? { set: (cb, ms) => setTimeout(cb, ms), clear: (h) => clearTimeout(h as number) };
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUuid;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): SyncSnapshot => this.#snapshot;

  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.refresh();
  }

  stop(): void {
    this.#running = false;
    this.#clearTimer();
    this.#listing?.abort();
    this.#listing = null;
    for (const controller of this.#writing) controller.abort();
  }

  // 화면이 보이는지. 숨겨지면 예약된 재조회를 멈추고, 다시 보이면 바로 읽는다.
  setActive(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    if (active) void this.refresh();
    else this.#clearTimer();
  }

  // 연결이 돌아왔을 때. 끊긴 동안 기다리던 쓰기는 결과를 알 수 없으니 끊고(되돌린 뒤) 서버 목록으로 바로 맞춘다.
  reconnect(): void {
    for (const controller of this.#writing) controller.abort();
    this.#failures = 0;
    this.#relist();
  }

  // 지금 목록을 읽는다. 이미 읽는 중이면 끝난 뒤 한 번 더 읽는다.
  async refresh(): Promise<void> {
    if (!this.#running || this.#snapshot.phase === "denied") return;
    if (this.#listing) {
      this.#refreshAgain = true;
      return;
    }
    this.#clearTimer();
    const controller = new AbortController();
    this.#listing = controller;
    const timeout = this.#timers.set(() => controller.abort(), this.#requestTimeoutMs);
    const startedEpoch = this.#epoch;
    let ok = false;
    try {
      const result = await this.#api.list(this.#roomId, this.#etag, controller.signal);
      if (this.#listing !== controller) return; // stop()·reconnect()로 버려진 요청
      ok = true;
      if (startedEpoch !== this.#epoch || this.#inFlight > 0) {
        // 낡았을 수 있는 목록. 변경이 모두 끝나면 다시 읽는다(변경이 끝날 때 refresh를 부른다).
        this.#update({ connection: "ok" });
      } else if (result === "not-modified") {
        this.#update({ connection: "ok", phase: "ready", lastSyncedAt: this.#now() });
      } else {
        this.#etag = result.etag;
        // 쓰기가 모두 끝난 뒤 출발한 목록이라 서버 상태 그대로다. 목록에 보이는 미확인 달기는 저장된 것으로 확정한다.
        // 보이지 않는 것은 아직 모른다(전송이 늦어진 첫 요청이 나중에 도착할 수 있다).
        for (const d of result.decorations) this.#unconfirmedAdds.delete(d.id);
        this.#versions.clear();
        for (const d of result.decorations) this.#versions.set(d.id, d.version);
        this.#update({ decorations: result.decorations, connection: "ok", phase: "ready", lastSyncedAt: this.#now() });
      }
    } catch (error) {
      if (this.#listing !== controller) return;
      if (error instanceof ApiFailure && error.status === 404) {
        this.#update({ phase: "denied" });
        return;
      }
      this.#update({ connection: "retrying" });
    } finally {
      this.#timers.clear(timeout);
      if (this.#listing === controller) {
        this.#listing = null;
        this.#failures = ok ? 0 : this.#failures + 1;
        if (this.#refreshAgain && ok) {
          this.#refreshAgain = false;
          void this.refresh();
        } else {
          this.#refreshAgain = false;
          this.#schedule();
        }
      }
    }
  }

  // 지금 실패 횟수에 따른 다음 재조회까지의 시간.
  nextDelayMs(): number {
    if (this.#failures === 0) return this.#pollMs;
    return Math.min(this.#maxBackoffMs, this.#pollMs * 2 ** this.#failures);
  }

  // 새 장식을 단다. 저장이 확인되면 true.
  add(kind: DecorationKind, x: number, y: number, participantId: string): Promise<boolean> {
    // 저장됐는지 모르는 같은 모양·같은 자리의 달기가 있으면 다시 누른 것으로 보고 그 ID를 쓴다(서버가 한 번만 저장한다).
    const retry = [...this.#unconfirmedAdds].find(([, a]) => a.kind === kind && a.x === x && a.y === y)?.[0];
    if (retry !== undefined && (this.#queues.has(retry) || this.#snapshot.decorations.some((d) => d.id === retry))) {
      return Promise.resolve(false); // 아직 보내는 중이거나 이미 보이면 다시 보내지 않는다
    }
    const id = retry ?? this.#newId();
    this.#unconfirmedAdds.delete(id);
    const draft: Decoration = { id, participantId, kind, x, y, version: 0, updatedAt: new Date(this.#now()).toISOString() };
    this.#apply((items) => [...items, draft]);
    return this.#enqueue(id, async (signal) => {
      try {
        const saved = await this.#api.add(this.#roomId, { id, kind, x, y }, signal);
        this.#versions.set(id, saved.version);
        this.#apply((items) => items.map((d) => (d.id === id ? { ...saved, x: d.x, y: d.y } : d)));
        return "ok";
      } catch (error) {
        // 거절됐거나 저장됐는지 모른다. 화면에서 빼고, 저장됐다면 다음 목록에 같은 ID로 다시 나타난다.
        this.#dropped.add(id);
        this.#apply((items) => items.filter((d) => d.id !== id));
        const outcome = this.#fail(error);
        if (outcome === "unconfirmed") this.#unconfirmedAdds.set(id, { kind, x, y });
        return outcome;
      }
    });
  }

  move(id: string, x: number, y: number): Promise<boolean> {
    const before = this.#snapshot.decorations.find((d) => d.id === id);
    if (!before) return Promise.resolve(false);
    if (before.x === x && before.y === y) return Promise.resolve(true);
    this.#apply((items) => items.map((d) => (d.id === id ? { ...d, x, y } : d)));
    return this.#enqueue(id, async (signal) => {
      // 앞선 쓰기(달기·옮기기)가 끝난 뒤의 버전을 쓴다.
      const version = this.#versions.get(id);
      try {
        if (version === undefined) throw new ApiFailure(409, "decoration_conflict");
        const saved = await this.#api.move(this.#roomId, id, { x, y, version }, signal);
        this.#versions.set(id, saved.version);
        // 뒤에 줄 선 이동이 있으면 화면 위치는 그 이동의 것을 남기고 버전만 맞춘다.
        this.#apply((items) =>
          items.map((d) => (d.id !== id ? d : d.x === x && d.y === y ? saved : { ...d, version: saved.version, updatedAt: saved.updatedAt })),
        );
        return "ok";
      } catch (error) {
        const gone = error instanceof ApiFailure && error.code === "decoration_not_found";
        this.#apply((items) =>
          gone
            ? items.filter((d) => d.id !== id)
            : // 그 사이 다시 옮겼으면 나중 위치를 남긴다.
              items.map((d) => (d.id === id && d.x === x && d.y === y ? { ...d, x: before.x, y: before.y } : d)),
        );
        return this.#fail(error);
      }
    });
  }

  remove(id: string): Promise<boolean> {
    const index = this.#snapshot.decorations.findIndex((d) => d.id === id);
    const before = this.#snapshot.decorations[index];
    if (!before) return Promise.resolve(false);
    this.#apply((items) => items.filter((d) => d.id !== id));
    return this.#enqueue(id, async (signal) => {
      try {
        await this.#api.remove(this.#roomId, id, signal);
        return "ok";
      } catch (error) {
        if (error instanceof ApiFailure && error.code === "decoration_not_found") return "ok";
        this.#apply((items) => (items.some((d) => d.id === id) ? items : insertAt(items, index, before)));
        return this.#fail(error);
      }
    });
  }

  dismissNotice(): void {
    if (this.#snapshot.notice) this.#update({ notice: null });
  }

  // 같은 장식의 쓰기를 차례로 보낸다. 줄을 서는 순간부터 끝날 때까지 inFlight로 세어 그 사이 읽은 목록을 버린다.
  #enqueue(id: string, task: (signal: AbortSignal) => Promise<Outcome>): Promise<boolean> {
    this.#epoch++;
    this.#inFlight++;
    this.#update({ pending: new Set(this.#snapshot.pending).add(id) });
    const previous = this.#queues.get(id) ?? Promise.resolve();
    let result = false;
    const run = previous.then(async () => {
      if (this.#dropped.has(id) || !this.#running) return;
      const controller = new AbortController();
      this.#writing.add(controller);
      const timeout = this.#timers.set(() => controller.abort(), this.#requestTimeoutMs);
      try {
        result = (await task(controller.signal)) === "ok";
      } finally {
        this.#timers.clear(timeout);
        this.#writing.delete(controller);
      }
    });
    this.#queues.set(id, run);
    return run.then(() => {
      if (this.#queues.get(id) === run) {
        this.#queues.delete(id);
        this.#dropped.delete(id);
        const pending = new Set(this.#snapshot.pending);
        pending.delete(id);
        this.#update({ pending });
      }
      this.#epoch++;
      this.#inFlight--;
      // 서버 상태로 맞춘다. 다른 사람의 변경도 이때 함께 들어온다. 이미 출발한 목록 요청은 낡았으니 끊고 새로 읽는다.
      this.#etag = null;
      if (this.#inFlight === 0) this.#relist();
      return result;
    });
  }

  #relist(): void {
    this.#listing?.abort();
    this.#listing = null;
    this.#refreshAgain = false;
    void this.refresh();
  }

  #fail(error: unknown): Outcome {
    if (error instanceof ApiFailure && error.status === 404 && error.code === "room_not_found") {
      this.#update({ phase: "denied" });
      return "denied";
    }
    const kind = noticeKind(error);
    this.#update({ notice: { kind, id: ++this.#noticeIds } });
    return kind === "unconfirmed" ? "unconfirmed" : "rejected";
  }

  #apply(change: (items: readonly Decoration[]) => readonly Decoration[]): void {
    this.#update({ decorations: change(this.#snapshot.decorations) });
  }

  #schedule(): void {
    this.#clearTimer();
    if (!this.#running || !this.#active || this.#snapshot.phase === "denied") return;
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      void this.refresh();
    }, this.nextDelayMs());
  }

  #clearTimer(): void {
    if (this.#timer !== null) {
      this.#timers.clear(this.#timer);
      this.#timer = null;
    }
  }

  #update(patch: Partial<SyncSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }
}

// 거절(4xx)은 이유를 알리고, 그 밖(연결 끊김·시간 초과·5xx)은 저장됐는지 모르는 것으로 본다.
function noticeKind(error: unknown): NoticeKind {
  if (!(error instanceof ApiFailure) || error.status === 0 || error.status >= 500) return "unconfirmed";
  switch (error.code) {
    case "not_owner":
      return "not_owner";
    case "decoration_not_found":
      return "gone";
    case "invalid_decoration":
      return "off_tree";
    case "decoration_conflict":
      return "conflict";
    default:
      return "unconfirmed";
  }
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  const copy = [...items];
  copy.splice(Math.min(index, copy.length), 0, item);
  return copy;
}

// crypto.randomUUID는 https·localhost에서만 있다. 휴대폰으로 LAN 주소(http)를 열어도 되도록 getRandomValues로 만든다.
export function randomUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((v) => v.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
