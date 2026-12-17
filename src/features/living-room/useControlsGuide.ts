import { useState } from "react";

// 거실 조작 안내(#111)는 이 브라우저에서 한 번만 보여 준다. 저장소를 쓸 수 없으면 이번 화면에서만 닫힌 상태를 기억한다.
const GUIDE_KEY = "tadaktadak:living-room-guide";

function readSeen(): boolean {
  try {
    return localStorage.getItem(GUIDE_KEY) === "seen";
  } catch {
    return false;
  }
}

function storeSeen() {
  try {
    localStorage.setItem(GUIDE_KEY, "seen");
  } catch {
    // 저장소가 막힌 환경: 다음 방문에 다시 보여 준다.
  }
}

export function useControlsGuide() {
  const [seen, setSeen] = useState(readSeen);
  function dismiss() {
    storeSeen();
    setSeen(true);
  }
  return { seen, dismiss };
}
