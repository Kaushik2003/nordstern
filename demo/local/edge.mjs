// Single-origin edge on :9000: stands in for Traefik (path routing + CORS) so the anchor looks like a real one at one host.
//   /sep24/interactive*, /biz/* -> business-server (:3000)      everything else (toml, /auth, /sep24, /sep45, ...) -> Anchor Platform (:8080)
import http from 'node:http';
const AP = 8080, BIZ = 3000, PORT = Number(process.env.EDGE_PORT ?? 9000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': '*' };
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const url = new URL(req.url, 'http://x'); let port = AP, path = url.pathname + url.search;
  if (url.pathname.startsWith('/sep24/interactive') || url.pathname === '/sep24/more-info') port = BIZ;   // same split as the provisioner's Traefik rule; /sep24/transaction is the SEP-24 status API and stays with the AP
  else if (url.pathname.startsWith('/biz/')) { port = BIZ; path = path.slice(4); }
  const p = http.request({ host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
    res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res);
  });
  p.on('error', (e) => { res.writeHead(502, cors); res.end(String(e)); });
  req.pipe(p);
}).listen(PORT, '127.0.0.1', () => console.log('edge on', PORT));
