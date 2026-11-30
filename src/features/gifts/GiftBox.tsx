import type { CSSProperties } from "react";
import "./gifts.css";

export const GIFT_BOX_SIZE = 8;
const COLORS = ["rose", "teal", "gold", "plum", "green"] as const;

export function GiftBox({ giftId, className, style, fresh }: {
  giftId: string;
  className: string;
  style?: CSSProperties;
  fresh?: boolean;
}) {
  return (
    <svg
      className={`gift-box ${className}`}
      data-gift-id={giftId}
      data-color={COLORS[parseInt(giftId.slice(0, 6), 16) % COLORS.length]}
      data-fresh={fresh || undefined}
      style={style}
      viewBox={`0 0 ${GIFT_BOX_SIZE} ${GIFT_BOX_SIZE}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <path className="gift-box__outline" d="M0 2h8v6h-8z" />
      <path className="gift-box__fill" d="M1 3h6v4h-6z" />
      <path className="gift-box__shade" d="M1 6h6v1h-6z" />
      <path className="gift-box__ribbon" d="M3 2h2v6h-2zM1 0h2v1h-2zM5 0h2v1h-2zM2 1h4v1h-4z" />
    </svg>
  );
}
