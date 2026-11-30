import type { GiftItem } from "../../../shared/gifts";
import cocoa from "./assets/cocoa.png";
import cookie from "./assets/cookie.png";
import star from "./assets/star.png";

const sprites = { cocoa, cookie, star };
export const GIFT_ITEM_NAMES: Record<GiftItem, string> = { cocoa: "코코아", cookie: "쿠키", star: "별" };

export function GiftItemArt({ item }: { item: GiftItem }) {
  return <img className="gift-item-art" src={sprites[item]} alt="" width={48} height={48} />;
}
