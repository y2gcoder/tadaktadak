// 검증 스크립트(card-browsers.mjs, entry-browsers.mjs)가 띄우는 헤드리스 Chrome의 수명을 한곳에서 다룬다.
// - Chrome을 새 프로세스 그룹(detached, 그룹 번호 = Chrome PID)으로 띄우고, 종료 신호는 항상 그 그룹 전체에 보낸다.
//   대표 프로세스가 먼저 끝나도 남은 하위 프로세스까지 끝낸다.
// - 그룹이 모두 끝난 것을 확인한 뒤에만 임시 프로필을 지운다. SIGKILL 뒤에도 그룹이 남거나 프로필이 남으면 shutdown이 실패한다.
// - 디버깅 포트는 Chrome이 빈 포트를 고르게 하고(--remote-debugging-port=0) 프로필의 DevToolsActivePort에서 읽는다.
// - SIGINT·SIGTERM·SIGHUP을 받으면 Chrome을 정리하고 130·143·129로 끝낸다(정리에 실패하면 1).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function launchChrome(chromePath, name) {
  const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), `tadak-${name}-`));
  let spawnError = null;
  const chrome = spawn(chromePath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", detached: true });
  chrome.once("error", (error) => {
    spawnError = error;
  });
  // 여정 도중 Chrome이 끝나면 거부된다. 여정을 이 약속과 경주시켜 멈추지 않고 실패하게 한다.
  let stopping = null;
  const exited = new Promise((_, reject) => {
    chrome.once("exit", (code, signal) => {
      if (!stopping) reject(new Error(`Chrome이 여정 도중 끝났습니다(code ${code}, signal ${signal})`));
    });
    chrome.once("error", (error) => reject(new Error(`Chrome을 시작하지 못했습니다(${error.code ?? error.message}). CHROME_PATH를 확인하세요.`)));
  });
  exited.catch(() => {});

  const group = () => chrome.pid;
  const groupAlive = () => {
    if (!group()) return false;
    try {
      process.kill(-group(), 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  };
  const signalGroup = (signal) => {
    if (!group()) return;
    try {
      process.kill(-group(), signal);
    } catch {
      // 그룹이 이미 없다
    }
  };
  async function groupGone(ms) {
    const end = Date.now() + ms;
    while (groupAlive()) {
      if (Date.now() > end) return false;
      await sleep(100);
    }
    return true;
  }

  function shutdown() {
    stopping ??= (async () => {
      signalGroup("SIGTERM");
      if (!(await groupGone(5000))) {
        signalGroup("SIGKILL");
        if (!(await groupGone(5000))) throw new Error(`Chrome 프로세스 그룹 ${group()}이 SIGKILL 뒤에도 남았습니다`);
      }
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      if (existsSync(profile)) throw new Error("Chrome 임시 프로필을 지우지 못했습니다");
    })();
    return stopping;
  }

  async function debuggerUrl() {
    // CI 러너의 첫 Chrome 기동(빈 캐시)은 10초를 넘길 때가 있어 30초까지 기다린다.
    const portFile = join(profile, "DevToolsActivePort");
    for (let i = 0; i < 300; i++) {
      if (spawnError) throw new Error(`Chrome을 시작하지 못했습니다(${spawnError.code ?? spawnError.message}). CHROME_PATH를 확인하세요.`);
      if (chrome.exitCode !== null || chrome.signalCode !== null) throw new Error("Chrome이 시작 직후 종료됐습니다.");
      if (existsSync(portFile)) {
        const [port] = readFileSync(portFile, "utf8").split("\n");
        try {
          return (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl;
        } catch {
          // 아직 듣기 전
        }
      }
      await sleep(100);
    }
    throw new Error("30초 안에 Chrome 디버깅 포트에 붙지 못했습니다.");
  }

  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    process.on(signal, () => {
      console.error(`${signal}: 이 스크립트가 띄운 Chrome을 종료합니다`);
      shutdown().then(
        () => process.exit(code),
        (error) => {
          console.error("FAIL ", String(error));
          process.exit(1);
        },
      );
    });
  }

  return { debuggerUrl, shutdown, exited, profile };
}

// 여정을 실행하고 Chrome을 정리한다. 여정·정리 중 하나라도 실패하면 false.
export async function runWithChrome(browser, main) {
  let ok = true;
  try {
    await Promise.race([main(), browser.exited]);
  } catch (error) {
    ok = false;
    console.error("FAIL ", String(error));
  }
  try {
    await browser.shutdown();
  } catch (error) {
    ok = false;
    console.error("FAIL ", String(error));
  }
  return ok;
}
