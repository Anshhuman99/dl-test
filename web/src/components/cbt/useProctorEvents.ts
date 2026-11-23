'use client';

import { useEffect, useState } from 'react';
import type { ProctoringEventType, ProctoringSeverity } from '@/lib/proctoring-types';

interface LiveEvent {
  id: string;
  attemptId: string;
  eventType: ProctoringEventType;
  severity: ProctoringSeverity;
  durationMs: number;
  serverCreatedAt: string;
  recovered: boolean;
  evidenceId?: string | null;
  evidenceChangedAt?: string | null;
}

function mergeEvents(previous: LiveEvent[], incoming: LiveEvent[]) {
  const byId = new Map(previous.map(event => [event.id, event]));
  for (const event of incoming) {
    const current = byId.get(event.id);
    if ((event.evidenceChangedAt || '') >= (current?.evidenceChangedAt || '')) byId.set(event.id, event);
  }
  return [...byId.values()].sort((a, b) =>
    Date.parse(b.serverCreatedAt) - Date.parse(a.serverCreatedAt) || b.id.localeCompare(a.id)
  ).slice(0, 100);
}

export function useProctorEvents(examId: string, enabled: boolean) {
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let delay = 1000;
    let syncing = false;
    let syncRequired = false;
    let arrivalSequence = 0;
    const receivedAt = new Map<string, number>();

    async function syncRecent() {
      if (syncing) {
        syncRequired = true;
        return;
      }
      syncing = true;
      const syncStartedAt = arrivalSequence;
      try {
        const result = await fetch(`/api/teacher/exams/${examId}/proctor/events`, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        if (!result.ok) return;
        const data = await result.json();
        if (!controller.signal.aborted && Array.isArray(data.events)) {
          const history = data.events as LiveEvent[];
          const ids = new Set(history.map(event => event.id));
          const preserve = new Set([...receivedAt].filter(([, sequence]) => sequence > syncStartedAt).map(([id]) => id));
          setEvents(previous => mergeEvents(previous.filter(event => ids.has(event.id) || preserve.has(event.id)), history));
          for (const [id, sequence] of receivedAt) if (sequence <= syncStartedAt) receivedAt.delete(id);
        }
      } catch {
        // A reconnect or a subsequent refresh can retrieve persisted events.
      } finally {
        syncing = false;
        if (syncRequired && !controller.signal.aborted) {
          syncRequired = false;
          void syncRecent();
        }
      }
    }

    function connect() {
      socket = new WebSocket(`${protocol}//${location.host}/live-proctor/${examId}`);
      socket.onopen = () => {
        if (controller.signal.aborted) return;
        delay = 1000;
        setOnline(true);
        void syncRecent();
      };
      socket.onmessage = message => {
        if (controller.signal.aborted) return;
        try {
          const data = JSON.parse(message.data);
          if (data.type === 'event' && typeof data.event?.id === 'string') {
            receivedAt.set(data.event.id, ++arrivalSequence);
            setEvents(previous => mergeEvents(previous, [data.event]));
          }
        } catch {
          // Ignore an unreadable message. History is also available over HTTP.
        }
      };
      socket.onclose = () => {
        if (controller.signal.aborted) return;
        setOnline(false);
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15_000);
      };
    }

    void syncRecent();
    connect();
    const fallback = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) void syncRecent();
    }, 5000);
    const refresh = setInterval(() => void syncRecent(), 60000);
    return () => {
      controller.abort();
      clearInterval(fallback);
      clearInterval(refresh);
      clearTimeout(retry);
      socket?.close();
    };
  }, [enabled, examId]);

  return { events, online: enabled && online };
}
