import type { HealthResponse } from "../shared/health";
import { isCardId } from "../shared/cards";
import { isRoomId } from "../shared/rooms";
import { listReceivedCards, readReceivedCard, sendCard } from "./cards";
import { routeDecorations } from "./decorations";
import { routeGifts } from "./gifts";
import { apiError } from "./http";
import { saveParticipantColor } from "./participant-color";
import { routePhotos } from "./photos";
import { getPersonalCode, reenterRoom } from "./reentry";
import { routeRoomManagement } from "./room-management";
import { createRoom, getRoom, joinRoom, listMyRooms } from "./rooms";
import { scheduledCheck } from "./synthetic-check";
import { recordWinter2026Return } from "./winter-2026";

const CARDS_PATH = /^\/api\/rooms\/([^/]+)\/cards$/;
const CARD_PATH = /^\/api\/rooms\/([^/]+)\/cards\/([^/]+)$/;
const ROOM_PATH = /^\/api\/rooms\/([^/]+)$/;
const PERSONAL_CODE_PATH = /^\/api\/rooms\/([^/]+)\/personal-code$/;
const COLOR_PATH = /^\/api\/rooms\/([^/]+)\/color$/;
const WINTER_RETURN_PATH = /^\/api\/rooms\/([^/]+)\/winter-2026-return$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (pathname === "/api/health") {
      const body = await health(env);
      return Response.json(body, { status: body.ok ? 200 : 503 });
    }

    try {
      if (pathname === "/api/rooms" && method === "POST") return await createRoom(request, env);
      if (pathname === "/api/rooms/join" && method === "POST") return await joinRoom(request, env);
      if (pathname === "/api/rooms/reenter" && method === "POST") return await reenterRoom(request, env);
      if (pathname === "/api/me/rooms" && method === "GET") return await listMyRooms(request, env);
      const cardRoomId = CARDS_PATH.exec(pathname)?.[1];
      if (cardRoomId && isRoomId(cardRoomId)) {
        if (method === "POST") return await sendCard(request, env, cardRoomId);
        if (method === "GET") return await listReceivedCards(request, env, cardRoomId);
      }
      const [, cardPathRoomId, cardId] = CARD_PATH.exec(pathname) ?? [];
      if (method === "GET" && cardPathRoomId && isRoomId(cardPathRoomId) && isCardId(cardId)) {
        return await readReceivedCard(request, env, cardPathRoomId, cardId);
      }
      const roomId = ROOM_PATH.exec(pathname)?.[1];
      if (roomId !== undefined && isRoomId(roomId) && method === "GET") return await getRoom(request, env, roomId);
      const codeRoomId = PERSONAL_CODE_PATH.exec(pathname)?.[1];
      if (codeRoomId !== undefined && isRoomId(codeRoomId) && method === "GET") return await getPersonalCode(request, env, codeRoomId);
      const colorRoomId = COLOR_PATH.exec(pathname)?.[1];
      if (method === "POST" && colorRoomId && isRoomId(colorRoomId)) return await saveParticipantColor(request, env, colorRoomId);
      const returnRoomId = WINTER_RETURN_PATH.exec(pathname)?.[1];
      if (method === "POST" && returnRoomId && isRoomId(returnRoomId)) return await recordWinter2026Return(request, env, returnRoomId);
      const management = await routeRoomManagement(request, env, pathname);
      if (management) return management;
      const decorations = await routeDecorations(request, env, pathname);
      if (decorations) return decorations;
      const gifts = await routeGifts(request, env, pathname);
      if (gifts) return gifts;
      const photos = await routePhotos(request, env, pathname);
      if (photos) return photos;
    } catch {
      // Cloudflare 로그 메타데이터에 방 ID가 든 요청 경로가 남을 수 있다.
      return apiError(500, "internal");
    }

    if (pathname.startsWith("/api/")) return apiError(404, "not_found");

    // 화면 경로는 정적 자산과 SPA 대체(index.html)가 처리하므로 Worker까지 오지 않는다.
    return new Response(null, { status: 404 });
  },

  // Cron 트리거(5분)의 D1·사진 R2 합성 점검. 실패만 로그로 남긴다(worker/synthetic-check.ts).
  async scheduled(_controller, env) {
    await scheduledCheck(env);
  },
} satisfies ExportedHandler<Env>;

// Worker가 응답하는지, D1 바인딩으로 쿼리가 실행되는지 확인한다.
async function health(env: Env): Promise<HealthResponse> {
  try {
    const row = await env.DB.prepare("select 1 as one").first<{ one: number }>();
    if (row?.one !== 1) throw new Error(`예상하지 못한 결과: ${JSON.stringify(row)}`);
    return { ok: true, worker: "ok", d1: { ok: true } };
  } catch {
    console.error({ event: "d1_health_check_failed" });
    return { ok: false, worker: "ok", d1: { ok: false, error: "d1_unavailable" } };
  }
}
