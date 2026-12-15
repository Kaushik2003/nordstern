import { ImageResponse } from "next/og";
import { mark } from "@/lib/brand-mark";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  // eslint-disable-next-line @next/next/no-img-element
  return new ImageResponse(<img width={32} height={32} src={mark()} alt="" />, size);
}
