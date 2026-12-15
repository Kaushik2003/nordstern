import { ImageResponse } from "next/og";
import { siteConfig } from "@/lib/site";
import { mark } from "@/lib/brand-mark";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: siteConfig.colors.plate }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img width={120} height={120} src={mark()} alt="" />
      </div>
    ),
    size,
  );
}
