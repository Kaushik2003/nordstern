'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImageUp, X } from 'lucide-react';
import { ScanMark } from '@/components/scan-mark';
import { Button, Field } from '@/components/ui';

async function readCode(input: HTMLVideoElement | ImageBitmap) {
  const video = input instanceof HTMLVideoElement;
  const width = video ? input.videoWidth : input.width;
  const height = video ? input.videoHeight : input.height;
  if (!width || !height) return;
  const scale = Math.min(1, (video ? 640 : 1600) / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image processing unavailable');
  context.drawImage(input, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const {default: decodeQR} = await import('@/lib/vendor/jsQR');
  return decodeQR(pixels.data, pixels.width, pixels.height)?.data;
}

export function QrReader({value, onChange, onCode, busy}: {
  value: string; onChange: (value: string) => void; onCode: (value: string) => void; busy: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);
  const [upload, setUpload] = useState(false);
  const [available, setAvailable] = useState(false);
  useEffect(() => { setAvailable(Boolean(navigator.mediaDevices?.getUserMedia)); setUpload(typeof createImageBitmap === 'function'); }, []);

  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const release = () => stream?.getTracks().forEach(track => track.stop());
    const stop = () => { stopped = true; clearTimeout(timer); release(); };
    const pause = () => { if (document.hidden) { stop(); setCamera(false); } };
    document.addEventListener('visibilitychange', pause);
    async function start() {
      try {

        stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
        if (stopped || !video.current) return release();
        video.current.srcObject = stream;
        await video.current.play();
        async function frame() {
          if (stopped || !video.current) return;
          try {
            const match = await readCode(video.current);
            if (stopped) return;
            if (match) {
              stop(); setCamera(false); onCode(match); return;
            }
          } catch {
            if (stopped) return;
            stop(); setCamera(false); setMessage('Camera scan failed. Paste the QR text instead.'); return;
          }
          timer = setTimeout(frame, 300);
        }
        void frame();
      } catch {
        if (!stopped) { stop(); setCamera(false); setMessage('Camera unavailable. Choose a QR image or paste its text.'); }
      }
    }
    void start();
    return () => { stop(); document.removeEventListener('visibilitychange',pause); };
  }, [camera, onCode]);

  async function decode(image: File) {
    if (image.size > 12 * 1024 * 1024) { setMessage('Choose an image under 12 MB.'); return; }
    setReading(true); setMessage('');
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(image);
      const match = await readCode(bitmap);
      if (!match) setMessage('Choose an image showing one clear QR code.');
      else onCode(match);
    } catch { setMessage('Could not read this image. Try another or paste the QR text.'); }
    finally { bitmap?.close(); setReading(false); }
  }

  const locked = camera || busy || reading;
  return <div className="scan-workspace">
    <div className="scan-area">
      {camera ? <video ref={video} autoPlay muted playsInline aria-label="Camera preview" /> : null}
      <div className="scan-frame" data-live={camera || undefined}>{!camera && <ScanMark />}</div>
      {camera ? <Button variant="outline" onClick={() => setCamera(false)}><X size={17} /> Stop camera</Button>
        : available ? <Button variant="outline" disabled={busy || reading} onClick={() => { setMessage(''); setCamera(true); }}><Camera size={17} /> Scan with camera</Button>
        : <p>No camera is available here.<br />Choose an image or paste the code.</p>}
    </div>
    <div className="scan-controls">
      <h2>Scan the merchant’s QR code</h2>
      <p>You see who you are paying before you ask for a quote. Nothing is sent at this step.</p>
      {upload && <>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => {
          const selected = e.target.files?.[0]; e.target.value = ''; if (selected) void decode(selected);
        }} />
        <Button variant="outline" busy={reading} disabled={locked} onClick={() => file.current?.click()}>{!reading && <ImageUp size={17} />} {reading ? 'Reading image' : 'Choose a QR image'}</Button>
      </>}
      <Field label="Or paste the code’s text">
        <textarea id="payload" aria-label="QR text" className="field font-mono !text-sm" disabled={locked} value={value} onChange={e => { setMessage(''); onChange(e.target.value); }} />
      </Field>
      {message && <p role="alert" className="!text-danger">{message}</p>}
      <Button size="block" busy={busy} disabled={locked || value.trim().length < 10} onClick={() => onCode(value.trim())}>{busy ? 'Reading the code' : 'Continue'}</Button>
    </div>
  </div>;
}
