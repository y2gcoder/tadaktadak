// 로컬 배포 빌드와 가짜 Sentry 수집기로 방 만들기 요청 ID와 전송 필드를 확인한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [base, serverLog, mode] = process.argv.slice(2);
if (!base || !serverLog || !process.env.PLAYWRIGHT_CORE || new URL(base).hostname !== "127.0.0.1"
  || new URL(base).origin !== base || ![undefined, "--no-dsn"].includes(mode)) {
  throw new Error("PLAYWRIGHT_CORE, 로컬 base-url, clock 서버의 server.log, 선택 --no-dsn을 넘기세요");
}
const { chromium, webkit } = createRequire(join(process.env.PLAYWRIGHT_CORE, "package.json"))(process.env.PLAYWRIGHT_CORE);
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const collector = "https://sentry.invalid";
const testName = "검증전용이름";
const privateMarker = "room-create-private-fixture";
const browserIds = new Set();
const scenarios = {
  success: { status: 201 },
  fetch: { status: 201, message: "서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요." },
  response_body: { status: 201, message: "알 수 없는 문제가 생겼어요. 다시 시도해 주세요." },
  rejected: { status: 400, message: "이름은 1~12자로 적어 주세요." },
};

function logText() {
  return readFileSync(serverLog, "utf8");
}

async function workerRecords(offset, status, label, expectedId) {
  const received = /^\{\s*event: 'room_create_received',\s*requestId: '([^']+)'\s*\}$/;
  const completed = /^\{\s*event: 'room_create_completed',\s*requestId: '([^']+)',\s*saved: (true|false),\s*status: (\d+),\s*durationMs: (\d+)\s*\}$/;
  for (let attempt = 0; attempt < 40; attempt++) {
    const added = logText().slice(offset);
    if (added.includes("room_create_completed") && added.includes(`POST /api/rooms ${status}`)) {
      const records = [...added.matchAll(/^\{\s*event: 'room_create_(?:received|completed)'[^{}]*\}/gm)];
      assert.equal(records.length, 2, label + " Worker 로그 두 건");
      const start = received.exec(records[0][0]);
      const end = completed.exec(records[1][0]);
      assert.ok(start && end, label + " Worker 로그 필드");
      const [, requestId, saved, responseStatus, durationMs] = end;
      assert.ok(requestId.length === 36 && requestIdPattern.test(requestId) && requestId === start[1], label + " Worker 요청 ID");
      if (expectedId !== undefined) assert.equal(requestId, expectedId, label + " 브라우저와 Worker 요청 ID 일치");
      assert.equal(saved, String(status === 201), label + " Worker 저장 결과");
      assert.equal(Number(responseStatus), status, label + " Worker 응답 상태");
      assert.ok(Number.isSafeInteger(Number(durationMs)), label + " Worker 처리 시간");
      assert.ok(!added.includes(privateMarker) && !added.includes(testName), label + " Worker 원문 비노출");
      return requestId;
    }
    await delay(50);
  }
  throw new Error(label + " Worker 로그 도착 시간 초과");
}

function keysAre(value, names, label) {
  assert.ok(value && JSON.stringify(Object.keys(value).sort()) === JSON.stringify(names.sort()), label);
}

function verifyEnvelope({ url, headers, raw, method }, requestId, scenario, label) {
  assert.equal(url.pathname, "/api/63/envelope/", label);
  assert.equal(method, "POST", label);
  assert.ok([...url.searchParams.keys()].sort().join() === "sentry_client,sentry_key,sentry_version", label + " SDK URL 쿼리");
  assert.equal(url.searchParams.get("sentry_version"), "7", label);
  assert.ok(!("referer" in headers) && !("cookie" in headers), label + " Sentry HTTP Referrer·Cookie 없음");
  assert.ok(!Object.values(headers).some((value) => value.includes(privateMarker)), label + " Sentry HTTP 원문 비노출");
  assert.ok(raw && !raw.includes(base) && !raw.includes(privateMarker) && !raw.includes(testName) && !raw.includes("tadak_session"), label + " Sentry envelope 원문 비노출");
  const lines = raw.trimEnd().split("\n");
  assert.equal(lines.length, 3, label + " envelope 항목 한 건");
  let envelopeHeader, itemHeader, event;
  try {
    [envelopeHeader, itemHeader, event] = lines.map((line) => JSON.parse(line));
  } catch {
    throw new Error(label + " envelope JSON 파싱");
  }
  keysAre(envelopeHeader, ["event_id", "sent_at", "sdk"], label + " envelope 헤더 필드");
  keysAre(envelopeHeader.sdk, ["name", "version"], label + " envelope SDK 필드");
  keysAre(itemHeader, ["type"], label + " envelope 항목 헤더 필드");
  assert.equal(itemHeader.type, "event", label);
  keysAre(event, ["event_id", "timestamp", "platform", "release", "environment", "message", "level", "tags", "extra", "sdk"], label + " Sentry 이벤트 필드");
  assert.match(event.event_id, /^[0-9a-f]{32}$/, label);
  assert.equal(event.event_id, envelopeHeader.event_id, label);
  assert.ok(Number.isFinite(event.timestamp), label);
  assert.equal(event.platform, "javascript", label);
  assert.equal(event.release, "room-create-browser-test", label);
  assert.equal(event.environment, "production", label);
  assert.equal(event.level, "error", label);
  assert.equal(event.message, "Room creation response unavailable", label);
  assert.deepEqual(event.tags, { operation: "room_create", stage: scenario, requestId }, label);
  keysAre(event.extra, ["durationMs", "errorType", ...(scenario === "response_body" ? ["status"] : [])], label);
  assert.ok(Number.isSafeInteger(event.extra.durationMs) && event.extra.durationMs >= 0, label);
  assert.equal(event.extra.errorType, scenario === "fetch" ? "TypeError" : "SyntaxError", label);
  assert.equal(event.extra.status, scenario === "response_body" ? 201 : undefined, label);
  keysAre(event.sdk, ["name", "version", "integrations", "packages", "settings"], label + " 이벤트 SDK 필드");
  assert.deepEqual(event.sdk.integrations, [], label + " 기본 통합 없음");
  assert.deepEqual(event.sdk.settings, { infer_ip: "never" }, label + " IP 추론 없음");
}

async function verifyCase(browser, engine, viewport, scenario) {
  const label = `${engine} ${scenario}`;
  const { status, message } = scenarios[scenario];
  const context = await browser.newContext({ viewport, hasTouch: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const envelopes = [];
    let unexpectedRequests = 0;
    let requestId;
    await context.addCookies([
      { name: "app_probe", value: privateMarker, url: base },
      { name: "collector_probe", value: privateMarker, url: collector, sameSite: "None", secure: true },
    ]);
    await context.route((url) => url.origin !== base, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== collector) {
        unexpectedRequests++;
        return route.abort();
      }
      envelopes.push({ url, raw: request.postData(), method: request.method(), headers: await request.allHeaders() });
      await route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } });
    });
    await page.route(base + "/api/rooms", async (route) => {
      requestId = route.request().headers()["x-tadak-request-id"];
      if (scenario === "rejected") {
        const response = await route.fetch({ postData: { name: "" } });
        return route.fulfill({ response });
      }
      // route.fetch가 로컬 Worker의 실제 응답을 받은 뒤 브라우저 쪽 전달만 바꾼다.
      const response = await route.fetch();
      if (scenario === "fetch") return route.abort("failed");
      if (scenario === "response_body") {
        return route.fulfill({ status: response.status(), contentType: "application/json", body: `{${privateMarker}` });
      }
      return route.fulfill({ response });
    });
    await page.goto(`${base}/?probe=${privateMarker}#entry-create`, { referer: `${base}/${privateMarker}` });
    assert.ok(await page.evaluate((marker) => document.referrer.includes(marker) && location.search.includes(marker), privateMarker), label + " URL·referrer 검증값");
    const form = page.locator("#entry-create");
    const offset = logText().length;
    await form.getByRole("textbox", { name: "방에서 쓸 이름" }).fill(testName);
    await form.getByRole("button", { name: "방 만들기" }).tap();
    if (scenario === "success") {
      await page.waitForURL((url) => url.pathname.startsWith("/rooms/"));
      await page.getByRole("link", { name: "처음 화면으로" }).waitFor();
    } else {
      const feedback = scenario === "rejected"
        ? form.getByText(message, { exact: true })
        : form.getByRole("alert").filter({ hasText: message });
      await feedback.waitFor();
      assert.equal(new URL(page.url()).pathname, "/", label + " 오류 뒤 입장 화면 유지");
    }
    assert.ok(requestId?.length === 36 && requestIdPattern.test(requestId), label + " 브라우저 요청 ID");
    assert.ok(!browserIds.has(requestId), label + " 요청마다 다른 ID");
    browserIds.add(requestId);
    await workerRecords(offset, status, label, requestId);

    const expectedEnvelope = mode !== "--no-dsn" && (scenario === "fetch" || scenario === "response_body");
    if (expectedEnvelope) {
      for (let attempt = 0; !envelopes.length && attempt < 120; attempt++) await delay(50);
      assert.ok(envelopes.length > 0, label + " Sentry 이벤트 도착");
      verifyEnvelope(envelopes[0], requestId, scenario, label);
    }
    if (scenario === "success") {
      await page.evaluate((marker) => {
        console.warn(marker);
        setTimeout(() => { throw new Error(marker); }, 0);
        void Promise.reject(new Error(marker));
      }, privateMarker);
    }
    await delay(300);
    assert.equal(envelopes.length, Number(expectedEnvelope), label + " Sentry 전송 건수");
    assert.equal(unexpectedRequests, 0, label + " 검증 출처 외 요청 없음");
    console.log("ok", label, `Worker ${status}, envelope ${envelopes.length}, requestId ${requestId}`);
  } finally {
    await context.close();
  }
}

async function verifyNetworkRecovery(browser, engine, viewport) {
  const label = `${engine} 네트워크 회복`;
  const probeCode = "03721468";
  const context = await browser.newContext({ viewport, hasTouch: true });
  try {
    const page = await context.newPage();
    let offline = false;
    let blockedChunks = 0;
    const requestIds = [];
    const interrupted = [];
    const delivered = [];
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === collector) {
        const envelope = { url, raw: request.postData(), method: request.method(), headers: await request.allHeaders() };
        if (offline) {
          interrupted.push(envelope);
          return route.abort("failed");
        }
        delivered.push(envelope);
        return route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } });
      }
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/api/rooms" && request.method() === "POST") {
        requestIds.push(request.headers()["x-tadak-request-id"]);
        return route.abort("failed");
      }
      if (offline && url.pathname.startsWith("/assets/") && url.pathname.endsWith(".js")) {
        blockedChunks++;
        return route.abort("failed");
      }
      return route.continue();
    });
    await page.goto(`${base}/#invite=${probeCode}`, { waitUntil: "networkidle" });
    await page.waitForURL((url) => url.hash === "#entry-join");
    // 수집 시점에도 fragment가 남은 경우를 시험한다. hashchange 없이 주소만 바꾸므로 입장 폼은 그대로다.
    await page.evaluate((code) => history.replaceState(history.state, "", `/#invite=${code}`), probeCode);
    const form = page.locator("#entry-create");
    const submit = form.getByRole("button", { name: "방 만들기" });
    await form.getByRole("textbox", { name: "방에서 쓸 이름" }).fill(testName);
    offline = true;
    await submit.tap();
    await form.getByRole("alert").filter({ hasText: scenarios.fetch.message }).waitFor();
    for (let attempt = 0; !blockedChunks && !interrupted.length && attempt < 120; attempt++) await delay(50);
    assert.ok(blockedChunks > 0 || interrupted.length === 1, label + " 첫 장애에서 SDK 청크 또는 수집기 요청 중단");
    assert.equal(delivered.length, 0, label + " 첫 장애 때 수집 완료 건수");
    offline = false;
    await submit.tap();
    for (let attempt = 0; !delivered.length && attempt < 120; attempt++) await delay(50);
    assert.equal(requestIds.length, 2, label + " 방 만들기 요청 두 건");
    assert.equal(delivered.length, 1, label + " 회복 뒤 수집 완료 건수");
    assert.ok(requestIds.every((id) => requestIdPattern.test(id)) && requestIds[0] !== requestIds[1], label + " 서로 다른 요청 ID");
    assert.equal(interrupted.length, 1, label + " 이미 시작한 SDK의 전송 시도");
    for (const [envelope, id] of [[interrupted[0], requestIds[0]], [delivered[0], requestIds[1]]]) {
      verifyEnvelope(envelope, id, "fetch", label);
      assert.ok(!JSON.stringify(envelope).includes(probeCode), label + " 초대 코드 비노출");
    }
    assert.ok(new URL(page.url()).hash === `#invite=${probeCode}`, label + " 오류 관측 중 주소에 초대 fragment 유지");
    console.log("ok", label, "첫 수집 요청 중단, 다음 실패 envelope 1건, 초대 코드·Referer 비노출");
  } finally {
    await context.close();
  }
}

async function verifyRequestIdHeaders() {
  const validId = "12345678-9abc-4def-8abc-def012345678";
  const invalidIds = [privateMarker, validId.toUpperCase(), validId.replace("-4", "-3"), validId.replace("-8", "-7"), `${validId}, ${validId}`];
  const generatedIds = new Set();
  for (const input of [null, ...invalidIds, validId]) {
    const headers = { "content-type": "application/json" };
    if (input !== null) headers["x-tadak-request-id"] = input;
    const offset = logText().length;
    const response = await fetch(`${base}/api/rooms?probe=${privateMarker}`, { method: "POST", headers, body: "{}" });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_name" });
    const id = await workerRecords(offset, 400, "입력 요청 ID", input === validId ? validId : undefined);
    if (input !== validId) {
      assert.ok(id !== input && id !== validId && !generatedIds.has(id), "잘못되거나 없는 요청 ID를 새 난수 ID로 대체");
      generatedIds.add(id);
    }
  }
  const offset = logText().length;
  const response = await fetch(base + "/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json", "x-tadak-request-id": validId, origin: collector },
    body: JSON.stringify({ name: testName }),
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "forbidden_origin" });
  await workerRecords(offset, 403, "다른 출처", validId);
  console.log("ok 요청 헤더 없음·잘못된 형식·정상 UUID와 기존 400·403 응답");
}

for (const [name, engine, viewport] of [
  ["Chromium 390×844", chromium, { width: 390, height: 844 }],
  ["WebKit 320×568", webkit, { width: 320, height: 568 }],
]) {
  const browser = await engine.launch();
  try {
    for (const scenario of Object.keys(scenarios)) await verifyCase(browser, name, viewport, scenario);
    if (mode !== "--no-dsn") {
      await verifyNetworkRecovery(browser, name, viewport).catch((error) => {
        console.error("FAIL", error.message);
        process.exitCode = 1;
      });
    }
  } finally {
    await browser.close();
  }
}
await verifyRequestIdHeaders();
