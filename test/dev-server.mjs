// Local stand-in for Cloudflare: serves ./public and runs the Worker for /api/*.
// Email and PDF are stubbed. Run: node test/dev-server.mjs  then open http://localhost:8787/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../src/index.js';

const PUBLIC = path.resolve('public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.pdf': 'application/pdf' };
const kv = new Map();
const sent = [];
const env = {
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'devpass',
  FROM_EMAIL: 'reports@elephantinmind.com', FROM_NAME: 'Elephant in Mind',
  DEFAULT_ADMIN_EMAIL: 'disc.assessment.report@gmail.com', REPORT_TIMEZONE: 'America/New_York',
  STORE: {
    async get(k, type) { const v = kv.get(k); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { kv.set(k, String(v)); },
    async delete(k) { kv.delete(k); },
  },
  EMAIL: { async send(m) { sent.push(m); console.log('email ->', m.to, m.bcc ? '(bcc ' + m.bcc + ')' : '', '|', m.subject); return { messageId: 'dev-' + sent.length }; } },
  PDF_RENDERER: async () => new Uint8Array([37, 80, 68, 70]),
  ASSETS: {
    async fetch(request) {
      let p = decodeURIComponent(new URL(request.url).pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(PUBLIC, p);
      if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return new Response(fs.readFileSync(path.join(PUBLIC, '404.html')), { status: 404, headers: { 'Content-Type': TYPES['.html'] } });
      }
      return new Response(fs.readFileSync(file), { headers: { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' } });
    },
  },
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request('http://localhost:8787' + req.url, {
    method: req.method, headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const r = await worker.fetch(request, env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8787, () => console.log('dev server on http://localhost:8787'));
