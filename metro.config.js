// Metro config: forward receiver API calls (/health, /ingest, /sessions) to the
// local receiver on :8010 so the app can save sessions through the same tunnel
// that serves the JS bundle when direct phone-to-computer LAN access is blocked.
const http = require('node:http');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.server = config.server || {};

const RECEIVER_PORT = Number(process.env.RECEIVER_PORT || 8010);
const PROXIED_PATHS = new Set(['/health', '/ingest', '/sessions']);

function receiverProxy(req, res) {
  const proxy = http.request(
    {
      host: '127.0.0.1',
      port: RECEIVER_PORT,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${RECEIVER_PORT}` },
    },
    (upstream) => {
      res.writeHead(upstream.statusCode || 502, upstream.headers);
      upstream.pipe(res);
    },
  );
  proxy.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end('{"ok":false,"error":"receiver offline"}');
  });
  req.pipe(proxy);
}

const previousEnhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const withReceiver = (req, res, next) => {
    const pathname = (req.url || '/').split('?')[0];
    if (PROXIED_PATHS.has(pathname)) {
      return receiverProxy(req, res);
    }
    return middleware(req, res, next);
  };
  return previousEnhance ? previousEnhance(withReceiver, server) : withReceiver;
};

module.exports = config;
