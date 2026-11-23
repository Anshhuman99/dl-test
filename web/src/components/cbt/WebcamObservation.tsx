'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { EvidenceMode } from '@/lib/biometric-privacy';

export function WebcamObservation({ attemptId, intervalMs, streamRef, initialEvidenceMode = 'metadata' }: {
  attemptId: string;
  intervalMs: number;
  streamRef: RefObject<MediaStream | null>;
  initialEvidenceMode?: EvidenceMode;
}) {
  const [camera, setCamera] = useState<'standby' | 'opening' | 'active' | 'unavailable'>('standby');
  const [monitoring, setMonitoring] = useState(true);
  const [status, setStatus] = useState('');
  const [evidenceMode, setEvidenceMode] = useState(initialEvidenceMode);
  const evidenceModeRef = useRef(initialEvidenceMode);
  const videoRef = useRef<HTMLVideoElement>(null);
  const openRequest = useRef(0);

  useEffect(() => () => {
    openRequest.current += 1;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, [streamRef]);

  const stopCamera = useCallback(() => {
    openRequest.current += 1;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera('unavailable');
  }, [streamRef]);

  async function openCamera() {
    const request = ++openRequest.current;
    setCamera('opening');
    setStatus('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 360 } },
        audio: false,
      });
      const video = videoRef.current;
      if (!video || request !== openRequest.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      streamRef.current = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (streamRef.current === stream) stopCamera();
        }, { once: true });
      }
      video.srcObject = stream;
      await video.play();
      if (request === openRequest.current) setCamera('active');
    } catch {
      if (request === openRequest.current) {
        stopCamera();
        setStatus('Camera unavailable. You can continue the exam.');
      }
    }
  }

  useEffect(() => {
    if (!monitoring || camera === 'standby' || camera === 'opening') return;
    const controller = new AbortController();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let timer: ReturnType<typeof setTimeout>;
    let clipTimer: ReturnType<typeof setTimeout>;
    let recorder: MediaRecorder | null = null;
    const clipTargets = new Set<string>();

    function captureClip(ids: string[]) {
      const stream = streamRef.current;
      const mimeType = 'video/webm;codecs=vp8';
      if (!stream?.active || !window.MediaRecorder?.isTypeSupported(mimeType)) return;
      for (const id of ids) if (clipTargets.size < 12) clipTargets.add(id);
      if (recorder) return;

      const recording = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 500_000 });
      const chunks: Blob[] = [];
      let size = 0;
      recorder = recording;
      recording.ondataavailable = event => {
        size += event.data.size;
        if (size > 2_000_000) {
          if (recording.state !== 'inactive') recording.stop();
        } else if (event.data.size) {
          chunks.push(event.data);
        }
      };
      recording.onstop = () => {
        clearTimeout(clipTimer);
        const targets = [...clipTargets];
        clipTargets.clear();
        recorder = null;
        if (controller.signal.aborted || !size || size > 2_000_000) return;
        const clip = new Blob(chunks, { type: 'video/webm' });
        for (const id of targets) {
          void fetch(`/api/proctoring/evidence/${id}`, {
            method: 'POST', body: clip,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          }).catch(() => {});
        }
      };
      recording.onerror = () => {
        clipTargets.clear();
        clearTimeout(clipTimer);
      };
      try {
        recording.start(250);
        clipTimer = setTimeout(() => {
          if (recording.state !== 'inactive') recording.stop();
        }, 3000);
      } catch {
        recorder = null;
        clipTargets.clear();
      }
    }

    // A stable phase spreads each window, including after a reload or camera restart.
    const phase = [...attemptId].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0) % intervalMs;
    let lastSampleStarted = -Infinity;
    function schedule() {
      const now = Date.now();
      const elapsed = ((now - phase) % intervalMs + intervalMs) % intervalMs;
      const nextDelay = intervalMs - elapsed;
      const tooSoon = now + nextDelay - lastSampleStarted < intervalMs / 2;
      timer = setTimeout(sample, nextDelay + (tooSoon ? intervalMs : 0));
    }

    async function sample() {
      lastSampleStarted = Date.now();
      try {
        const video = videoRef.current;
        let body: { kind: string; image?: string } = { kind: 'camera-unavailable' };
        if (camera === 'active' && streamRef.current?.active && video && context &&
            video.videoWidth && video.videoHeight && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          const scale = Math.min(1, (evidenceModeRef.current === 'metadata' ? 320 : 480) / Math.max(video.videoWidth, video.videoHeight));
          const width = Math.round(video.videoWidth * scale);
          const height = Math.round(video.videoHeight * scale);
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          body = { kind: 'frame', image: canvas.toDataURL('image/jpeg', 0.7) };
        }

        const response = await fetch(`/api/student/attempts/${attemptId}/webcam-observations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(body),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          stopCamera();
          setMonitoring(false);
          return;
        }
        if (!response.ok) {
          if (camera === 'active' && response.status !== 429) {
            setStatus('Webcam analysis is temporarily unavailable. You can continue the exam.');
          }
          return;
        }
        const result: { enabled: boolean; active: boolean; evidenceMode?: EvidenceMode; clipEventIds?: string[] } = await response.json();
        if (controller.signal.aborted) return;
        if (!result.enabled || !result.active) {
          stopCamera();
          setMonitoring(false);
          return;
        }
        if (camera === 'active') {
          setStatus('');
          if (result.evidenceMode) {
            evidenceModeRef.current = result.evidenceMode;
            setEvidenceMode(result.evidenceMode);
          }
          if (result.clipEventIds?.length) {
            try { captureClip(result.clipEventIds); } catch { /* Media is optional. */ }
          }
        }
      } catch {
        // Webcam errors never interrupt the exam or its answer requests.
        if (!controller.signal.aborted && camera === 'active') {
          setStatus('Webcam analysis is temporarily unavailable. You can continue the exam.');
        }
      } finally {
        if (!controller.signal.aborted) {
          schedule();
        }
      }
    }

    // Spread initial frame requests when a whole lab enables cameras together.
    if (camera === 'active') schedule();
    else void sample();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(clipTimer);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    };
  }, [attemptId, camera, intervalMs, monitoring, stopCamera, streamRef]);

  if (!monitoring) return null;
  return (
    <section aria-label="Webcam monitoring" className="mx-6 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-sm text-neutral-100">
      <p className="w-full text-xs text-neutral-400">
        {evidenceMode === 'clip' ? 'Short video clips may be saved after webcam alerts.'
          : evidenceMode === 'snapshot' ? 'Snapshots may be saved when webcam alerts occur.'
          : 'Webcam alerts are saved as event details only.'}
      </p>
      <video ref={videoRef} autoPlay muted playsInline aria-label="Webcam preview"
        hidden={camera !== 'active'} className="max-h-20 rounded" />
      {camera === 'active' ? (
        <>
          <span role="status">{status || 'Webcam monitoring active'}</span>
          <button type="button" onClick={stopCamera} className="rounded border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">Stop camera</button>
        </>
      ) : (
        <>
          <button type="button" onClick={openCamera} disabled={camera === 'opening'}
            className="rounded border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800 disabled:opacity-50">
            {camera === 'opening' ? 'Opening camera…' : 'Enable webcam monitoring'}
          </button>
          {status && <span role="status">{status}</span>}
        </>
      )}
    </section>
  );
}
