// 열린 거실의 트리 장식 동기화(#8). React와 분리해 두어 재조회 간격·실패 처리·저장 경합을 단위 테스트로 확인한다.
//
// - 화면이 보이는 동안 pollMs마다 목록을 다시 읽는다(ETag가 같으면 304). 숨겨지면 멈추고, 다시 보이면 바로 읽는다.
// - 읽기에 실패하면 간격을 두 배씩(최대 maxBackoffMs) 늘려 다시 시도하고, 성공하면 원래 간격으로 돌아간다.
// - 내 변경(달기·옮기기·떼기)은 화면에 먼저 반영하고, 실패하면 되돌리며 이유를 notice로 알린다.
// - 변경이 진행 중이거나 목록 요청이 출발한 뒤 변경이 끝났으면 그 목록은 버린다. 낡은 목록이 방금 단 장식을 지우지 않게 한다.
import type { Decoration, DecorationKind } from "../../../shared/decorations.ts";
import { ApiFailure } from "../../lib/api.ts";

export type DecorationApi = {
  list(roomId: string, etag: string | null, signal: AbortSignal): Promise<{ decorations: Decoration[]; etag: string | null } | "not-modified">;
  add(roomId: string, input: { kind: DecorationKind; x: number; y: number }): Promise<Decoration>;
  move(roomId: string, id: string, position: { x: number; y: number }): Promise<Decoration>;
  remove(roomId: string, id: string): Promise<void>;
};

export type NoticeKind = "limit" | "not_owner" | "gone" | "off_tree" | "save_failed";

export type SyncSnapshot = {
  decorations: readonly Decoration[];
  // 저장 중인 장식 ID(달기 중인 장식은 "pending:" 임시 ID).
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
};

export const PENDING_PREFIX = "pending:";

export class DecorationSync {
  readonly #roomId: string;
  readonly #api: DecorationApi;
  readonly #pollMs: number;
  readonly #maxBackoffMs: number;
  readonly #requestTimeoutMs: number;
  readonly #timers: Timers;
  readonly #now: () => number;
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
  #tempIds = 0;
  #noticeIds = 0;

  constructor(options: SyncOptions) {
    this.#roomId = options.roomId;
    this.#api = options.api;
    this.#pollMs = options.pollMs;
    this.#maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
    this.#timers = options.timers ?? { set: (cb, ms) => setTimeout(cb, ms), clear: (h) => clearTimeout(h as number) };
    this.#now = options.now ?? Date.now;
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
  }

  // 화면이 보이는지. 숨겨지면 예약된 재조회를 멈추고, 다시 보이면 바로 읽는다.
  setActive(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    if (active) void this.refresh();
    else this.#clearTimer();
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
      if (this.#listing !== controller) return; // stop()으로 버려진 요청
      ok = true;
      if (startedEpoch !== this.#epoch || this.#inFlight > 0) {
        // 낡았을 수 있는 목록. 변경이 모두 끝나면 다시 읽는다(변경이 끝날 때 refresh를 부른다).
        this.#update({ connection: "ok" });
      } else if (result === "not-modified") {
        this.#update({ connection: "ok", phase: "ready", lastSyncedAt: this.#now() });
      } else {
        this.#etag = result.etag;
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

  async add(kind: DecorationKind, x: number, y: number, participantId: string): Promise<boolean> {
    const tempId = `${PENDING_PREFIX}${++this.#tempIds}`;
    const temp: Decoration = { id: tempId, participantId, kind, x, y, updatedAt: new Date(this.#now()).toISOString() };
    this.#begin(tempId, (items) => [...items, temp]);
    try {
      const saved = await this.#api.add(this.#roomId, { kind, x, y });
      this.#settle(tempId, (items) => items.map((d) => (d.id === tempId ? saved : d)));
      return true;
    } catch (error) {
      this.#settle(tempId, (items) => items.filter((d) => d.id !== tempId), error);
      return false;
    }
  }

  async move(id: string, x: number, y: number): Promise<boolean> {
    const before = this.#snapshot.decorations.find((d) => d.id === id);
    if (!before || id.startsWith(PENDING_PREFIX)) return false;
    if (before.x === x && before.y === y) return true;
    this.#begin(id, (items) => items.map((d) => (d.id === id ? { ...d, x, y } : d)));
    try {
      const saved = await this.#api.move(this.#roomId, id, { x, y });
      this.#settle(id, (items) => items.map((d) => (d.id === id ? saved : d)));
      return true;
    } catch (error) {
      const gone = error instanceof ApiFailure && error.code === "decoration_not_found";
      this.#settle(
        id,
        (items) =>
          gone
            ? items.filter((d) => d.id !== id)
            : // 그 사이 다시 옮겼으면 나중 위치를 남긴다.
              items.map((d) => (d.id === id && d.x === x && d.y === y ? { ...d, x: before.x, y: before.y } : d)),
        error,
      );
      return false;
    }
  }

  async remove(id: string): Promise<boolean> {
    const index = this.#snapshot.decorations.findIndex((d) => d.id === id);
    const before = this.#snapshot.decorations[index];
    if (!before || id.startsWith(PENDING_PREFIX)) return false;
    this.#begin(id, (items) => items.filter((d) => d.id !== id));
    try {
      await this.#api.remove(this.#roomId, id);
      this.#settle(id, (items) => items);
      return true;
    } catch (error) {
      const gone = error instanceof ApiFailure && error.code === "decoration_not_found";
      this.#settle(
        id,
        (items) => (gone || items.some((d) => d.id === id) ? items : insertAt(items, index, before)),
        gone ? undefined : error,
      );
      return gone;
    }
  }

  dismissNotice(): void {
    if (this.#snapshot.notice) this.#update({ notice: null });
  }

  #begin(id: string, apply: (items: readonly Decoration[]) => readonly Decoration[]): void {
    this.#epoch++;
    this.#inFlight++;
    const pending = new Set(this.#snapshot.pending).add(id);
    this.#update({ decorations: apply(this.#snapshot.decorations), pending });
  }

  #settle(id: string, apply: (items: readonly Decoration[]) => readonly Decoration[], error?: unknown): void {
    this.#epoch++;
    this.#inFlight--;
    const pending = new Set(this.#snapshot.pending);
    pending.delete(id);
    const patch: Partial<SyncSnapshot> = { decorations: apply(this.#snapshot.decorations), pending };
    if (error !== undefined) {
      if (error instanceof ApiFailure && error.status === 404 && error.code === "room_not_found") patch.phase = "denied";
      else patch.notice = { kind: noticeKind(error), id: ++this.#noticeIds };
    }
    this.#update(patch);
    // 서버 상태로 맞춘다. 다른 사람의 변경도 이때 함께 들어온다.
    this.#etag = null;
    if (this.#inFlight === 0) void this.refresh();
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

function noticeKind(error: unknown): NoticeKind {
  if (!(error instanceof ApiFailure)) return "save_failed";
  switch (error.code) {
    case "decoration_limit":
      return "limit";
    case "not_owner":
      return "not_owner";
    case "decoration_not_found":
      return "gone";
    case "invalid_decoration":
      return "off_tree";
    default:
      return "save_failed";
  }
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  const copy = [...items];
  copy.splice(Math.min(index, copy.length), 0, item);
  return copy;
}
