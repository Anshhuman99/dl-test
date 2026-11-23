'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ReverificationPrompt } from '@/lib/exam-types';

export function FaceReverificationPrompt({ attemptId, monitoringStream }: {
  attemptId: string;
  monitoringStream?: RefObject<MediaStream | null>;
}) {
  const endpoint = `/api/student/attempts/${attemptId}/face-verify`;
  const [prompt, setPrompt] = useState<ReverificationPrompt>(null);
  const [camera, setCamera] = useState<'off' | 'opening' | 'preview' | 'ready'>('off');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureSession = useRef(0);
  const verificationSequence = useRef(0);

  const closeCamera = useCallback(() => {
    captureSession.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera('off');
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const sequence = verificationSequence.current;
      try {
        const response = await fetch(endpoint, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        if (response.ok) {
          const data: { prompt: ReverificationPrompt } = await response.json();
          if (!controller.signal.aborted &&
              sequence % 2 === 0 && sequence === verificationSequence.current) {
            setPrompt(data.prompt);
            if (!data.prompt) closeCamera();
          }
        }
      } catch {
        // A failed status check must not interrupt the exam.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 30000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, closeCamera]);

  useEffect(() => {
    return () => {
      captureSession.current += 1;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function openCamera() {
    const session = ++captureSession.current;
    setFeedback('');
    setCamera('opening');
    try {
      const activeTrack = monitoringStream?.current?.getVideoTracks().find(track => track.readyState === 'live');
      const stream = activeTrack
        ? new MediaStream([activeTrack.clone()])
        : await navigator.mediaDevices.getUserMedia({ video: true });
      if (session !== captureSession.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setCamera('preview');
      videoRef.current.srcObject = stream;
    } catch {
      if (session !== captureSession.current) return;
      setCamera('off');
      setFeedback('Camera access is unavailable. You can keep working and try again.');
    }
  }

  async function sendSnapshot() {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight || !streamRef.current?.active) {
      closeCamera();
      setFeedback('Camera preview is unavailable. Enable the camera to try again.');
      return;
    }

    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) {
      setFeedback('The snapshot could not be captured. Try again.');
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const snapshotData = canvas.toDataURL('image/jpeg', 0.9);
    closeCamera();
    verificationSequence.current += 1;
    setSending(true);
    setFeedback('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshotData, verificationType: 'PERIODIC' }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        if (response.status === 409) setPrompt(null);
        throw new Error('The verification check could not be completed.');
      }
      const { verification } = await response.json();
      setPrompt(null);
      setFeedback(verification.isVerified
        ? 'Identity verified.'
        : 'Identity could not be confirmed. You can keep working.');
    } catch {
      setFeedback('The verification check could not be completed. You can keep working.');
    } finally {
      verificationSequence.current += 1;
      setSending(false);
    }
  }

  if (!prompt && camera === 'off' && !sending && !feedback) return null;

  return (
    <section aria-label="Identity check" className="mx-6 mt-4 space-y-3 rounded-lg border border-indigo-800 bg-neutral-900 p-4 text-sm text-neutral-100">
      {prompt && (
        <p role="status">
          {prompt === 'INVIGILATOR'
            ? 'Your invigilator requested an identity check.'
            : 'An identity check is due.'}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      {sending && <p role="status">Checking identity…</p>}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-label="Camera preview"
        className="max-h-48 rounded-lg"
        hidden={camera !== 'preview' && camera !== 'ready'}
        onPlaying={() => {
          if (streamRef.current?.active) setCamera('ready');
        }}
      />
      <div className="flex flex-wrap gap-2">
        {prompt && camera === 'off' && !sending && (
          <button type="button" onClick={openCamera} className="rounded bg-indigo-600 px-3 py-2 text-white hover:bg-indigo-500">
            Enable camera
          </button>
        )}
        {camera !== 'off' && (
          <>
            <button type="button" onClick={sendSnapshot} disabled={camera !== 'ready'} className="rounded bg-indigo-600 px-3 py-2 text-white hover:bg-indigo-500 disabled:opacity-50">
              Capture and verify
            </button>
            <button type="button" onClick={closeCamera} className="rounded border border-neutral-700 px-3 py-2 hover:bg-neutral-800">
              Cancel camera
            </button>
          </>
        )}
        {feedback && (
          <button type="button" onClick={() => setFeedback('')} className="rounded border border-neutral-700 px-3 py-2 hover:bg-neutral-800">
            Dismiss message
          </button>
        )}
      </div>
    </section>
  );
}
