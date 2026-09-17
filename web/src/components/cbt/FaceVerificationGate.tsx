'use client';

import React, { useState, useEffect, useRef } from 'react';
import type { FaceVerificationStatus } from '@/lib/exam-types';

interface FaceVerificationGateProps {
  attemptId: string;
  onVerified: () => void;
  examTitle: string;
}

export function FaceVerificationGate({
  attemptId,
  onVerified,
  examTitle,
}: FaceVerificationGateProps) {
  const [isEnrolled, setIsEnrolled] = useState<boolean | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [status, setStatus] = useState<FaceVerificationStatus | null>(null);
  const [confidence, setConfidence] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [useCamera, setUseCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Check enrollment on mount
  useEffect(() => {
    async function checkEnrollment() {
      try {
        const res = await fetch('/api/student/face/profile');
        if (res.ok) {
          const data = await res.json();
          setIsEnrolled(data.enrolled);
        } else {
          setIsEnrolled(false);
        }
      } catch {
        setIsEnrolled(false);
      }
    }
    checkEnrollment();
  }, []);

  // Cleanup webcam stream on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const startCamera = async () => {
    try {
      setError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setUseCamera(true);
    } catch {
      setError('Camera access denied or unavailable. Using simulation capture mode.');
      setUseCamera(false);
    }
  };

  const captureFrameBase64 = (): string => {
    if (useCamera && videoRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth || 320;
      canvas.height = videoRef.current.videoHeight || 240;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg');
      }
    }
    // Synthetic deterministic face snapshot for simulation/testing
    const dummyBytes = new Uint8Array(256 * 4);
    for (let i = 0; i < dummyBytes.length; i++) {
      dummyBytes[i] = i % 256;
    }
    return btoa(String.fromCharCode(...dummyBytes));
  };

  const handleEnrollAndVerify = async () => {
    try {
      setVerifying(true);
      setError(null);
      const photo = captureFrameBase64();

      // If not enrolled, enroll first
      if (!isEnrolled) {
        const enrollRes = await fetch('/api/student/face/enroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoData: photo }),
        });
        if (!enrollRes.ok) {
          const errData = await enrollRes.json();
          throw new Error(errData.error || 'Face enrollment failed');
        }
        setIsEnrolled(true);
      }

      // Now verify against attempt
      const verifyRes = await fetch(`/api/student/attempts/${attemptId}/face-verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshotData: photo, verificationType: 'PRE_EXAM' }),
      });

      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyData.error || 'Verification request failed');
      }

      const rec = verifyData.verification;
      setStatus(rec.status);
      setConfidence(rec.confidenceScore);

      if (rec.isVerified) {
        setTimeout(() => {
          onVerified();
        }, 800);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Face verification failed');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/80 backdrop-blur-md p-4">
      <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl space-y-6 text-center">
        <div className="space-y-1">
          <span className="inline-block rounded-full bg-indigo-950 border border-indigo-800 px-3 py-1 text-xs font-semibold text-indigo-300">
            Biometric Identity Gate
          </span>
          <h2 className="text-xl font-bold text-neutral-100">{examTitle}</h2>
          <p className="text-xs text-neutral-400">
            Candidate face verification is required to confirm identity before test entry.
          </p>
        </div>

        {/* Viewfinder Preview Box */}
        <div className="relative mx-auto aspect-video w-full max-w-sm rounded-xl border border-neutral-800 bg-neutral-950 overflow-hidden flex items-center justify-center">
          {useCamera ? (
            <video
              ref={videoRef}
              className="h-full w-full object-cover"
              autoPlay
              playsInline
              muted
            />
          ) : (
            <div className="flex flex-col items-center gap-2 p-4 text-neutral-400">
              <span className="text-4xl">👤</span>
              <span className="text-xs">Camera standby / Simulation mode</span>
            </div>
          )}

          {/* Verification Status Overlay Badge */}
          {status && (
            <div className="absolute inset-x-0 bottom-0 bg-neutral-950/90 py-2 text-center text-xs font-semibold">
              {status === 'MATCH' ? (
                <span className="text-emerald-400">✓ Identity Verified ({confidence}%)</span>
              ) : status === 'MISMATCH' ? (
                <span className="text-rose-400">✗ Face Mismatch ({confidence}%)</span>
              ) : (
                <span className="text-amber-400">⚠ No Face Detected</span>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-lg bg-rose-950/50 border border-rose-800 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex flex-col gap-2">
          {!useCamera && (
            <button
              type="button"
              onClick={startCamera}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-800 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-700 transition"
            >
              📹 Enable Webcam
            </button>
          )}

          <button
            type="button"
            disabled={verifying || status === 'MATCH'}
            onClick={handleEnrollAndVerify}
            className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
          >
            {verifying
              ? 'Analyzing Face Features...'
              : status === 'MATCH'
              ? 'Verification Complete!'
              : isEnrolled
              ? '📸 Capture & Verify Identity'
              : '📸 Enroll & Verify Identity'}
          </button>
        </div>

        <p className="text-[11px] text-neutral-500">
          Face telemetry data is processed server-side in compliance with institutional examination rules.
        </p>
      </div>
    </div>
  );
}
