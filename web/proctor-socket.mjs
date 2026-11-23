import pg from 'pg';
import WebSocket, { WebSocketServer } from 'ws';
import { createRedisConnection, redisKey, redisUrl } from './redis.mjs';

const channel = 'di_proctoring_event';
const socketPath = /^\/live-proctor\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/;
const heartbeatMs = 15_000;
const maxBufferBytes = 256_000;

function databaseConnection() {
  const env = process.env;
  const config = env.DATABASE_URL?.trim()
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.DB_HOST || 'localhost',
        port: Number(env.DB_PORT || 5432),
        database: env.DB_NAME || 'di_test',
        user: env.DB_USER || 'postgres',
        password: env.DB_PASSWORD || '',
        ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
      };
  return new pg.Client({ ...config, connectionTimeoutMillis: 5000, keepAlive: true });
}

function sameOrigin(request) {
  try {
    const origin = new URL(request.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) &&
      origin.host === request.headers.host?.toLowerCase();
  } catch {
    return false;
  }
}

function reject(socket, status) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachProctorSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const subscriptions = new Map();
  let listener;
  let subscriber;
  let ready = false;
  let stopped = false;
  let retry;
  let pendingUpgrades = 0;

  async function authorize(examId, cookie) {
    const port = server.address()?.port;
    const response = await fetch(`http://127.0.0.1:${port}/api/teacher/exams/${examId}/proctor/events`, {
      method: 'HEAD',
      headers: { cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 204) {
      const institutionId = response.headers.get('X-DI-Institution');
      if (institutionId) return { institutionId };
    }
    return { status: response.status === 401 ? '401 Unauthorized' :
      response.status === 403 ? '403 Forbidden' :
      response.status === 404 ? '404 Not Found' : '503 Service Unavailable' };
  }

  function sendNotification(payload) {
    if (!ready || !payload) return;
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      return;
    }
    const { institutionId, examId, ...summary } = event ?? {};
    const sockets = subscriptions.get(`${institutionId}:${examId}`);
    if (!sockets) return;
    const data = JSON.stringify({ type: 'event', event: summary });
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (socket.bufferedAmount > maxBufferBytes) socket.close(1013, 'Refresh required');
      else socket.send(data);
    }
  }

  function closeFeed() {
    ready = false;
    for (const socket of wss.clients) socket.close(1012, 'Reconnect for recent events');
  }

  function listenRedis(url) {
    const topic = redisKey('proctoring');
    subscriber = createRedisConnection(url, { autoResubscribe: false });
    subscriber.on('close', closeFeed);
    subscriber.on('ready', async () => {
      try {
        await subscriber.subscribe(topic);
        ready = !stopped && subscriber.status === 'ready';
      } catch {
        // Reconnect so a failed subscription cannot leave the stream silently idle.
        if (!stopped) subscriber.disconnect(true);
      }
    });
    subscriber.on('message', (name, body) => {
      if (name === topic) sendNotification(body);
    });
  }

  async function listenPostgres() {
    const client = databaseConnection();
    listener = client;
    function disconnected() {
      if (listener !== client) return;
      listener = undefined;
      closeFeed();
      void client.end().catch(() => {});
      if (!stopped) retry = setTimeout(listenPostgres, 1500);
    }
    client.on('error', disconnected);
    client.on('end', disconnected);
    client.on('notification', message => {
      if (message.channel === channel) sendNotification(message.payload);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${channel}`);
      if (listener === client && !stopped) ready = true;
    } catch {
      disconnected();
    }
  }

  async function upgrade(request, socket, head) {
    const examId = request.url?.match(socketPath)?.[1];
    if (!examId) return;
    socket.on('error', () => socket.destroy());
    if (!sameOrigin(request)) return reject(socket, '403 Forbidden');
    if (!request.headers.cookie) return reject(socket, '401 Unauthorized');
    if (!ready || stopped || pendingUpgrades >= 32) return reject(socket, '503 Service Unavailable');

    pendingUpgrades += 1;
    try {
      const access = await authorize(examId, request.headers.cookie);
      if (socket.destroyed) return;
      if (access.status) return reject(socket, access.status);
      if (!ready || stopped) return reject(socket, '503 Service Unavailable');

      const key = `${access.institutionId}:${examId}`;
      wss.handleUpgrade(request, socket, head, ws => {
        const sockets = subscriptions.get(key) || new Set();
        subscriptions.set(key, sockets);
        sockets.add(ws);
        let alive = true;
        let checking = false;
        ws.on('error', () => ws.terminate());
        ws.on('pong', () => { alive = true; });
        ws.on('message', () => ws.close(1008, 'Read-only stream'));
        const timer = setInterval(async () => {
          if (!alive) return ws.terminate();
          alive = false;
          ws.ping();
          if (checking) return;
          checking = true;
          try {
            const fresh = await authorize(examId, request.headers.cookie);
            if (fresh.institutionId !== access.institutionId) ws.close(1008, 'Access expired');
          } catch {
            ws.close(1012, 'Reconnect for recent events');
          } finally {
            checking = false;
          }
        }, heartbeatMs);
        ws.once('close', () => {
          clearInterval(timer);
          sockets.delete(ws);
          if (!sockets.size) subscriptions.delete(key);
        });
      });
    } catch {
      if (!socket.destroyed) reject(socket, '503 Service Unavailable');
    } finally {
      pendingUpgrades -= 1;
    }
  }

  server.on('upgrade', upgrade);
  const url = redisUrl();
  if (url) listenRedis(url);
  else void listenPostgres();
  return () => {
    stopped = true;
    ready = false;
    clearTimeout(retry);
    server.off('upgrade', upgrade);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    subscriber?.disconnect();
    if (listener) void listener.end().catch(() => {});
  };
}
