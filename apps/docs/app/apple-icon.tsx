import fs from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

const mark = fs.readFileSync(path.join(process.cwd(), 'public/brand/logo-dark.png')).toString('base64');

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8f6ea' }}>
        <img width={120} height={120} src={`data:image/png;base64,${mark}`} alt="" />
      </div>
    ),
    size,
  );
}
