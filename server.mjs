#!/usr/bin/env node
/**
 * FENG — tiny zero-dependency local server.
 * Usage: node server.mjs [--no-open] [--port 8787]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const noOpen = args.includes('--no-open') || process.env.FENG_NO_OPEN === '1';
const portFlagIndex = args.indexOf('--port');
const basePort = Number(
  (portFlagIndex >= 0 ? args[portFlagIndex + 1] : null) || process.env.FENG_PORT || 8787
);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function safeResolve(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, relative || 'index.html');
  if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) return null;
  return resolved;
}

const page = (title, detail) => `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080706;color:#f4efe4;font-family:"Microsoft YaHei",sans-serif;text-align:center;padding:24px}
h1{font-size:20px;letter-spacing:.08em;margin:0 0 12px}p{color:rgba(244,239,228,.55);font-size:13px;line-height:1.8;margin:0}a{color:#ff4d0a}</style>
<body><div><h1>${title}</h1><p>${detail}</p></div></body></html>`;

const server = http.createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end('Method Not Allowed');
    return;
  }

  const filePath = safeResolve(request.url || '/');
  if (!filePath) {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Bad Request');
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(page('404 — 风停了', '这个地址不存在。<a href="/">回到 FENG 首页</a>'));
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    const contentType = MIME[extension] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };

    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match) {
        let start = match[1] === '' ? null : Number(match[1]);
        let end = match[2] === '' ? null : Number(match[2]);
        if (start === null && end !== null) {
          start = Math.max(0, stats.size - end);
          end = stats.size - 1;
        } else if (start !== null && end === null) {
          end = stats.size - 1;
        } else if (start === null && end === null) {
          start = 0;
          end = stats.size - 1;
        }
        if (start !== null && end !== null && start <= end && start < stats.size) {
          end = Math.min(end, stats.size - 1);
          const length = end - start + 1;
          response.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${start}-${end}/${stats.size}`,
            'Content-Length': String(length),
          });
          if (request.method === 'HEAD') {
            response.end();
          } else {
            fs.createReadStream(filePath, { start, end }).pipe(response);
          }
          return;
        }
        response.writeHead(416, { 'Content-Range': `bytes */${stats.size}` });
        response.end();
        return;
      }
    }

    response.writeHead(200, { ...headers, 'Content-Length': String(stats.size) });
    if (request.method === 'HEAD') {
      response.end();
    } else {
      fs.createReadStream(filePath).pipe(response);
    }
  });
});

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {});
    child.unref();
  } catch {
    /* opening a browser is optional */
  }
}

function listen(port, attempt = 0) {
  const onError = (error) => {
    server.off('listening', onListening);
    if (error.code === 'EADDRINUSE' && attempt < 20) {
      listen(port + 1, attempt + 1);
      return;
    }
    console.error(`FENG server could not start: ${error.message}`);
    process.exit(1);
  };
  const onListening = () => {
    server.off('error', onError);
    const url = `http://127.0.0.1:${port}/`;
    console.log('');
    console.log('  ███████╗███████╗███╗   ██╗ ██████╗ ');
    console.log('  ██╔════╝██╔════╝████╗  ██║██╔════╝ ');
    console.log('  █████╗  █████╗  ██╔██╗ ██║██║  ███╗');
    console.log('  ██╔══╝  ██╔══╝  ██║╚██╗██║██║   ██║');
    console.log('  ██║     ███████╗██║ ╚████║╚██████╔╝');
    console.log('  ╚═╝     ╚══════╝╚═╝  ╚═══╝ ╚═════╝ ');
    console.log('');
    console.log('  FENG — RIDE THE WIND');
    console.log(`  Local:   ${url}`);
    console.log('  Stop:    Ctrl + C');
    console.log('');
    if (!noOpen) setTimeout(() => openBrowser(url), 260);
  };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
}

listen(Number.isFinite(basePort) && basePort > 0 ? basePort : 8787);
