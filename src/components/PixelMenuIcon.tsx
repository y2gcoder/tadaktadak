import type { ReactNode } from "react";

// 8×8 칸 픽셀 아이콘. 글자 버튼 옆 장식이라 낭독기에는 숨긴다.
export type PixelMenuIconKind = "invite" | "personal" | "people" | "door" | "house";

export function PixelMenuIcon({ kind }: { kind: PixelMenuIconKind }) {
  const pixels: Record<PixelMenuIconKind, ReactNode> = {
    invite: (
      <>
        <rect x="0" y="1" width="8" height="6" fill="#fff0db" />
        <rect x="1" y="2" width="1" height="1" fill="#b4565a" />
        <rect x="2" y="3" width="1" height="1" fill="#b4565a" />
        <rect x="3" y="4" width="2" height="1" fill="#b4565a" />
        <rect x="5" y="3" width="1" height="1" fill="#b4565a" />
        <rect x="6" y="2" width="1" height="1" fill="#b4565a" />
      </>
    ),
    personal: (
      <>
        <rect x="0" y="2" width="3" height="3" fill="#ffd592" />
        <rect x="1" y="3" width="1" height="1" fill="#2c222c" />
        <rect x="3" y="3" width="5" height="1" fill="#ffd592" />
        <rect x="5" y="4" width="1" height="2" fill="#ffd592" />
        <rect x="7" y="4" width="1" height="1" fill="#ffd592" />
      </>
    ),
    people: (
      <>
        <rect x="1" y="1" width="2" height="2" fill="#fff0db" />
        <rect x="0" y="4" width="4" height="3" fill="#6fb6a6" />
        <rect x="5" y="1" width="2" height="2" fill="#fff0db" />
        <rect x="4" y="4" width="4" height="3" fill="#d66f6f" />
      </>
    ),
    door: (
      <>
        <rect x="1" y="0" width="6" height="8" fill="#8e665f" />
        <rect x="2" y="1" width="4" height="7" fill="#c29c7b" />
        <rect x="3" y="2" width="2" height="2" fill="#a6806f" />
        <rect x="5" y="5" width="1" height="1" fill="#ffd592" />
      </>
    ),
    house: (
      <>
        <path d="M3 0h2v1h1v1h1v1h1v1H0V3h1V2h1V1h1z" fill="#d66f6f" />
        <rect x="1" y="4" width="6" height="4" fill="#fff0db" />
        <rect x="3" y="5" width="2" height="3" fill="#8e665f" />
        <rect x="6" y="0" width="1" height="2" fill="#a6806f" />
      </>
    ),
  };
  return (
    <svg className="pixel-menu-icon" viewBox="0 0 8 8" width="16" height="16" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {pixels[kind]}
    </svg>
  );
}
