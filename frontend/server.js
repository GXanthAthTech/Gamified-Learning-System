const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const port = Number(process.env.PORT || 8080);
const backendUrl = process.env.BACKEND_URL;
const browserDir = path.join(__dirname, 'dist', 'frontend', 'browser');

if (!backendUrl) {
  throw new Error(
    'BACKEND_URL is required. On Railway, set it to the backend service URL, for example http://${{Backend.RAILWAY_PRIVATE_DOMAIN}}:${{Backend.PORT}}.'
  );
}

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function proxyApi(req, res) {
  const target = new URL(req.url, backendUrl);
  const transport = target.protocol === 'https:' ? https : http;

  const headers = { ...req.headers, host: target.host };
  delete headers['content-length'];

  const proxyReq = transport.request(
    target,
    {
      method: req.method,
      headers
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (error) => {
    console.error('API proxy error:', error);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ message: 'Backend service is unavailable.' }));
  });

  req.pipe(proxyReq);
}

function serveFile(filePath, res) {
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      const indexPath = path.join(browserDir, 'index.html');
      fs.readFile(indexPath, (indexError, data) => {
        if (indexError) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Frontend build not found. Run npm run build first.');
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(data);
      });
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mimeTypes[extension] || 'application/octet-stream',
      'Cache-Control': extension === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400);
    return res.end();
  }

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ status: 'ok' }));
  }

  if (req.url === '/api' || req.url.startsWith('/api/')) {
    return proxyApi(req, res);
  }

  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const requestedPath = path.resolve(browserDir, relativePath);

  // Prevent path traversal outside the Angular build directory.
  if (!requestedPath.startsWith(path.resolve(browserDir) + path.sep) && requestedPath !== path.join(browserDir, 'index.html')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  return serveFile(requestedPath, res);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Frontend listening on port ${port}`);
  console.log(`Proxying /api requests to ${backendUrl}`);
});
