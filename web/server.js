const { createServer } = require('http');
const { randomBytes } = require('node:crypto');
const { parse } = require('url');

if (process.argv.includes('--production')) process.env.NODE_ENV = 'production';
const next = require('next');
const portOption = process.argv.findIndex(arg => arg === '--port' || arg === '-p');
const port = parseInt((portOption >= 0 ? process.argv[portOption + 1] : process.env.PORT) || '3000', 10);
const dev = process.env.NODE_ENV !== 'production';
const app = next({ dev, dir: __dirname, port });
const handle = app.getRequestHandler();

let isShuttingDown = false;
let activeRequests = 0;

app.prepare().then(async () => {
  const { attachProctorSocket } = await import('./proctor-socket.mjs');
  const { getRedis, redisKey } = await import('./redis.mjs');
  const redis = getRedis();
  const server = createServer(async (req, res) => {
    // If shutting down and not an ongoing keepalive or health check, reject new requests
    if (isShuttingDown && req.url !== '/api/health' && req.url !== '/api/health/live') {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Connection': 'close' });
      res.end(JSON.stringify({ error: 'Server is undergoing graceful shutdown.' }));
      return;
    }

    activeRequests++;
    try {
      const parsedUrl = parse(req.url, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error('Error handling request:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal Server Error');
      }
    } finally {
      activeRequests--;
    }
  });

  const upgradedSockets = new Set();
  server.prependListener('upgrade', (_request, socket) => {
    if (isShuttingDown) {
      socket.destroy();
      return;
    }
    upgradedSockets.add(socket);
    socket.once('close', () => upgradedSockets.delete(socket));
  });

  const webcamWorker = process.env.WEBCAM_QUEUE_WORKER === 'true';
  const stopProctorSocket = webcamWorker ? () => {} : attachProctorSocket(server);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  const queueStop = new AbortController();
  function startWebcamQueue(port) {
    const token = randomBytes(32).toString('hex');
    process.env.DI_INTERNAL_WEBCAM_TOKEN = token;
    const endpoint = `http://127.0.0.1:${port}/api/internal/webcam-queue`;
    const headers = { 'X-DI-Webcam-Token': token };
    const concurrency = Math.min(8, Math.max(1, Number(process.env.WEBCAM_QUEUE_WORKERS) || 3));
    const poll = async () => {
      if (queueStop.signal.aborted) return;
      let delay = 100;
      try {
        const response = await fetch(endpoint, {
          method: 'POST', headers, signal: AbortSignal.any([queueStop.signal, AbortSignal.timeout(12_000)]),
        });
        if (response.status === 200) delay = 0;
        else if (response.status !== 204) delay = 500;
      } catch {
        delay = 500;
      }
      if (!queueStop.signal.aborted) setTimeout(poll, delay).unref();
    };
    for (let i = 0; i < concurrency; i++) void poll();
    const sample = async () => {
      if (queueStop.signal.aborted) return;
      try {
        const response = await fetch(endpoint, {
          headers, signal: AbortSignal.any([queueStop.signal, AbortSignal.timeout(4000)]),
        });
        if (response.ok) console.info('[webcam-queue]', JSON.stringify(await response.json()));
      } catch {
        if (!queueStop.signal.aborted) console.warn('Webcam queue metrics unavailable.');
      }
      if (!queueStop.signal.aborted) setTimeout(sample, 10_000).unref();
    };
    setTimeout(sample, 10_000).unref();
  }
  let retentionTimer;
  let retentionRequest;
  server.listen(port, () => {
    console.log(`> [DI Test] Server ready on http://localhost:${server.address().port}`);
    if (webcamWorker) {
      startWebcamQueue(server.address().port);
      return;
    }
    if (process.env.PROCTORING_RETENTION_ENABLED === 'true' ||
        (!dev && process.env.PROCTORING_RETENTION_ENABLED !== 'false')) {
      const token = randomBytes(32).toString('hex');
      process.env.DI_INTERNAL_RETENTION_TOKEN = token;
      const run = async () => {
        const lease = redisKey('retention');
        let acquired = false;
        let nextRun = 60_000;
        try {
          if (redis) {
            acquired = await redis.set(lease, token, 'PX', 3_600_000, 'NX') === 'OK';
            if (!acquired) return;
          }
          retentionRequest = new AbortController();
          const response = await fetch(`http://127.0.0.1:${server.address().port}/api/internal/proctoring-retention`, {
            method: 'POST',
            headers: { 'X-DI-Retention-Token': token },
            signal: AbortSignal.any([retentionRequest.signal, AbortSignal.timeout(120000)]),
          });
          if (!response.ok) {
            console.warn('Proctoring retention did not complete for all institutions.');
          } else {
            nextRun = 3_600_000;
          }
        } catch {
          if (!isShuttingDown) console.warn('Proctoring retention could not run.');
        } finally {
          if (acquired && nextRun !== 3_600_000) {
            await redis.eval(
              "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end",
              1, lease, token,
            ).catch(() => {});
          }
          if (!isShuttingDown) retentionTimer = setTimeout(run, nextRun).unref();
        }
      };
      retentionTimer = setTimeout(run, 60000).unref();
    }
  });

  // Graceful shutdown handler
  const gracefulShutdown = (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n> [DI Test] Received ${signal}. Initiating graceful shutdown...`);
    stopProctorSocket();
    queueStop.abort();
    redis?.disconnect();
    for (const socket of upgradedSockets) socket.destroy();
    clearTimeout(retentionTimer);
    retentionRequest?.abort();

    // Stop accepting new incoming TCP connections
    server.close(() => {
      console.log('> [DI Test] HTTP server closed to new connections.');
      process.exit(0);
    });

    // Enforce shutdown deadline (10 seconds)
    const shutdownTimeout = setTimeout(() => {
      console.warn(`> [DI Test] Shutdown timeout reached with ${activeRequests} active requests remaining. Force terminating.`);
      process.exit(1);
    }, 10000);

    // Unref timeout so it doesn't hold event loop open if server closes sooner
    if (shutdownTimeout.unref) {
      shutdownTimeout.unref();
    }
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
});
