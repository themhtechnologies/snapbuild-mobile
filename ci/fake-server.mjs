#!/usr/bin/env node
// A stand-in for an app, for the simulator smoke test only: serves one page whose script checks that the native sign-in
// plugin is registered in the web view, then navigates to /auth/login like a signed-out visit would. Every request is
// logged to stdout as "REQ <method> <path>" so the test can see what the app did. The page answers 401, as an app's
// signed-out page does: the shell must show it, not its own "cannot be reached" page.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8787);
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>smoke</title>
<p id="s">starting</p>
<script>
const ping = (q) => fetch('/ping?' + q).catch(() => {});
window.addEventListener('load', async () => {
  const cap = window.Capacitor;
  const plugin = cap && cap.Plugins && cap.Plugins.NativeAuth;
  const have = !!plugin;
  document.getElementById('s').textContent = 'plugin:' + have;
  await ping('plugin=' + have);
  if (!have) return;
  plugin.addListener('signInStarted', () => ping('started=1'));
  plugin.addListener('signInFailed', (e) => ping('failed=' + encodeURIComponent((e && e.message) || '')));
  setTimeout(() => { location.href = '/auth/login?return=/after'; }, 800);
});
</script>`;

createServer((req, res) => {
  console.log(`REQ ${req.method} ${req.url}`);
  if (req.url.startsWith("/ping")) return void res.writeHead(204).end();
  if (req.url === "/" || req.url.startsWith("/?")) return void res.writeHead(401, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
  res.writeHead(404, { "content-type": "text/plain" }).end("not found");
}).listen(port, "127.0.0.1", () => console.log(`LISTEN ${port}`));
