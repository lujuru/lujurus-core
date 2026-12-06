// Lujurus Core: the server's own status page for now. The Discord bot, storage, and HQ move here next.
// No outside packages yet: plain Node.
const http = require('http');
const os = require('os');
const fs = require('fs');
const { execSync } = require('child_process');
const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/srv/lujurus/data';
const started = Date.now();

function disk() {
  try {
    const s = fs.statfsSync(DATA);
    return { totalGB: +(s.blocks * s.bsize / 1e9).toFixed(1), freeGB: +(s.bavail * s.bsize / 1e9).toFixed(1) };
  } catch { return null; }
}
function deployed() { try { return fs.readFileSync('/srv/lujurus/.deployed', 'utf8').trim().slice(0, 7); } catch { return null; } }
function status() {
  return {
    ok: true, service: 'lujurus-core', version: deployed(),
    uptimeSec: Math.round((Date.now() - started) / 1000), serverUptimeSec: Math.round(os.uptime()),
    cpus: os.cpus().length, load: os.loadavg().map(x => +x.toFixed(2)),
    memoryGB: { total: +(os.totalmem() / 1e9).toFixed(1), free: +(os.freemem() / 1e9).toFixed(1) },
    disk: disk(), node: process.version, time: new Date().toISOString()
  };
}
const page = s => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Lujurus Core</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0e0d;color:#efe9e1;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif}
main{width:min(560px,90vw)}h1{font-size:44px;letter-spacing:-.04em;margin:0 0 6px}em{font-family:Georgia,serif;color:#e2b56a}
.m{font:11px ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:#8b847a}
dl{display:grid;grid-template-columns:auto 1fr;gap:8px 24px;margin:28px 0 0}dt{color:#8b847a}dd{margin:0}
i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#4fd8a3;margin-right:8px}</style></head><body><main>
<div class="m">Lujurus Core · ${s.version || 'starting'}</div><h1>Online. <em>Always.</em></h1><p><i></i>Running on your own server.</p>
<dl><dt>Cores</dt><dd>${s.cpus}</dd><dt>Memory</dt><dd>${s.memoryGB.free} GB free of ${s.memoryGB.total} GB</dd>
<dt>Disk</dt><dd>${s.disk ? `${s.disk.freeGB} GB free of ${s.disk.totalGB} GB` : '--'}</dd><dt>Server up</dt><dd>${Math.round(s.serverUptimeSec / 3600)} h</dd><dt>Node</dt><dd>${s.node}</dd></dl>
</main></body></html>`;
http.createServer((req, res) => {
  const s = status();
  if (req.url === '/api/status') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(s)); }
  if (req.url === '/' ) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(page(s)); }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, '127.0.0.1', () => console.log('lujurus-core on', PORT));
