import { useState, useSyncExternalStore } from "react";

// 움직임 켜고 끄기(WCAG 2.2.2). 기기의 동작 줄이기가 켜져 있으면 그것이 우선하고 버튼은 꺼진 상태를 보여 준다.
// 선택은 이 브라우저에 기억한다. 저장소를 쓸 수 없어도 지금 화면에서는 버튼대로 동작한다.
const MOTION_KEY = "tadaktadak:living-room-motion";
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function readStoredPaused(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) === "paused";
  } catch {
    return false;
  }
}

function storePaused(paused: boolean) {
  try {
    if (paused) localStorage.setItem(MOTION_KEY, "paused");
    else localStorage.removeItem(MOTION_KEY);
  } catch {
    // 저장소가 막힌 환경: 이번 화면에서만 적용한다.
  }
}

function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const reducedSnapshot = () => window.matchMedia(REDUCED_QUERY).matches;

export function useRoomMotion() {
  const reduced = useSyncExternalStore(subscribeReduced, reducedSnapshot, () => false);
  const [userPaused, setUserPaused] = useState(readStoredPaused);
  function toggle() {
    storePaused(!userPaused);
    setUserPaused(!userPaused);
  }
  return { reduced, paused: reduced || userPaused, toggle };
}
