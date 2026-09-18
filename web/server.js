const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');

const port = parseInt(process.env.PORT || '3000', 10);
const dev = process.env.NODE_ENV !== 'production';
const app = next({ dev, dir: __dirname });
const handle = app.getRequestHandler();

let isShuttingDown = false;
let activeRequests = 0;

app.prepare().then(() => {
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

  server.listen(port, (err) => {
    if (err) throw err;
    console.log(`> [DI Test] Production Server ready on http://localhost:${port}`);
  });

  // Graceful shutdown handler
  const gracefulShutdown = (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n> [DI Test] Received ${signal}. Initiating graceful shutdown...`);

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
