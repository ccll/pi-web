import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const shared = await jiti.import("./browser-proxy-shared.ts");
const rewrite = await jiti.import("./browser-proxy-rewrite.ts");
const server = await jiti.import("./browser-proxy-server.ts");
const client = await jiti.import("./browser-proxy-client.ts");

test("loopback dev targets are proxied only for a remote Pi Web page", () => {
  assert.equal(shared.isLoopbackHostname("localhost"), true);
  assert.equal(shared.isLoopbackHostname("app.localhost"), true);
  assert.equal(shared.isLoopbackHostname("127.0.0.1"), true);
  assert.equal(shared.isLoopbackHostname("127.255.0.4"), true);
  assert.equal(shared.isLoopbackHostname("[::1]"), true);
  assert.equal(shared.isLoopbackHostname("0.0.0.0"), true);
  assert.equal(shared.isLoopbackHostname("192.168.1.2"), false);
  assert.equal(shared.isLoopbackHostname("127.0.0.999"), false);

  assert.equal(shared.needsBrowserProxy("http://127.0.0.1:30141/", "https://ml-1.tail1c2a2a.ts.net:4082"), true);
  assert.equal(shared.needsBrowserProxy("http://localhost:8000/", "https://ml-1.tail1c2a2a.ts.net:4082"), true);
  assert.equal(shared.needsBrowserProxy("http://127.0.0.1:30141/", "http://127.0.0.1:4082"), false);
  assert.equal(shared.needsBrowserProxy("http://localhost:30141/", "http://localhost:4082"), false);
  assert.equal(shared.needsBrowserProxy("https://example.com/", "https://ml-1.tail1c2a2a.ts.net:4082"), false);
  assert.equal(shared.needsBrowserProxy("http://192.168.1.5:8000/", "https://ml-1.tail1c2a2a.ts.net:4082"), false);
});

test("proxy URLs map target paths and back, preserving query and hash", () => {
  const base = shared.browserProxyBasePath("abcdefghijklmnopqrstuvwx");
  assert.equal(base, "/browser-proxy/abcdefghijklmnopqrstuvwx/");
  assert.equal(shared.browserProxyUrl("http://127.0.0.1:30141/", base), "/browser-proxy/abcdefghijklmnopqrstuvwx/__pi_web_proxy_root__");
  assert.equal(shared.browserProxyUrl("http://127.0.0.1:30141/docs/", base), "/browser-proxy/abcdefghijklmnopqrstuvwx/docs/__pi_web_proxy_root__");
  assert.equal(
    shared.browserProxyUrl("http://127.0.0.1:30141/second/page?q=1#frag", base),
    "/browser-proxy/abcdefghijklmnopqrstuvwx/second/page?q=1#frag",
  );
  assert.equal(
    shared.browserProxyOriginalUrl("/browser-proxy/abcdefghijklmnopqrstuvwx/__pi_web_proxy_root__", base, "http://127.0.0.1:30141"),
    "http://127.0.0.1:30141/",
  );
  assert.equal(
    shared.browserProxyOriginalUrl("/browser-proxy/abcdefghijklmnopqrstuvwx/docs/__pi_web_proxy_root__?q=1", base, "http://127.0.0.1:30141"),
    "http://127.0.0.1:30141/docs/?q=1",
  );
  assert.equal(
    shared.browserProxyOriginalUrl("/browser-proxy/abcdefghijklmnopqrstuvwx/second/page?q=1#frag", base, "http://127.0.0.1:30141"),
    "http://127.0.0.1:30141/second/page?q=1#frag",
  );
  assert.equal(shared.browserProxyOriginalUrl("/other/path", base, "http://127.0.0.1:30141"), null);
});

test("HTML, CSS and JS root-relative URLs move under the proxy prefix", () => {
  const prefix = "/browser-proxy/abcdefghijklmnopqrstuvwx/";
  const target = "http://127.0.0.1:30141";
  assert.equal(
    rewrite.rewriteProxyCss("a{background:url(/bg.svg)} b{background:url('../rel.svg')} c{background:url(data:image/png;base64,AA)} d{background:url(//cdn.test/x.png)} e{background:url(/)} @import \"/site.css\";", prefix, target),
    `a{background:url(${prefix}bg.svg)} b{background:url('../rel.svg')} c{background:url(data:image/png;base64,AA)} d{background:url(//cdn.test/x.png)} e{background:url(${prefix}__pi_web_proxy_root__)} @import "${prefix}site.css";`,
  );
  assert.equal(
    rewrite.rewriteProxyJs('import "/src/main.tsx"; const u = "/_next/static/a.js"; export { x } from "/mod.js"; const t = "/api/x";', prefix, target),
    `import "${prefix}src/main.tsx"; const u = "${prefix}_next/static/a.js"; export { x } from "${prefix}mod.js"; const t = "/api/x";`,
  );
  const html = rewrite.rewriteProxyHtml(
    '<html><head><link rel="stylesheet" href="/app.css"></head><body><a href="/next">Next</a><img srcset="/a.png 1x, /b.png 2x" style="background:url(/bg.svg)"><style>.x{background:url(/s.svg)}</style><script src="/app.js"></script><script>self.__next_f.push([1,"b:\\"/_next/static/chunks/a.js\\""])</script></body></html>',
    prefix,
    target,
    "/browser-proxy-ws/abcdefghijklmnopqrstuvwx",
  );
  assert.match(html, new RegExp(`href="${prefix}app\\.css"`));
  assert.match(html, new RegExp(`href="${prefix}next"`));
  assert.match(html, new RegExp(`srcset="${prefix}a\\.png 1x, ${prefix}b\\.png 2x"`));
  assert.match(html, new RegExp(`background:url\\(${prefix}bg\\.svg\\)`));
  assert.match(html, new RegExp(`background:url\\(${prefix}s\\.svg\\)`));
  assert.match(html, new RegExp(`src="${prefix}app\\.js"`));
  assert.match(html, new RegExp(`b:\\\\"${prefix}_next/static/chunks/a\\.js`));
  assert.match(html, /data-pi-web-proxy-runtime="1"/);
  assert.match(html, /data-pi-web-polyfill="storage"/);
  assert.equal((html.match(/data-pi-web-proxy-runtime="1"/g) ?? []).length, 1);
  const rewrittenAgain = rewrite.rewriteProxyHtml(html, prefix, target, "/browser-proxy-ws/abcdefghijklmnopqrstuvwx");
  assert.equal((rewrittenAgain.match(/data-pi-web-proxy-runtime="1"/g) ?? []).length, 1);
});

test("target tokens allow only local dev origins and reuse an origin token", () => {
  const local = server.createBrowserProxyTarget("http://127.0.0.1:30141/", { appOrigin: "https://ml-1.tail1c2a2a.ts.net:4082", serverPort: "4082" });
  assert.equal(local.ok, true);
  assert.match(local.token, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(local.baseUrl, `/browser-proxy/${local.token}/`);
  const again = server.createBrowserProxyTarget("http://127.0.0.1:30141/other", { appOrigin: "https://ml-1.tail1c2a2a.ts.net:4082", serverPort: "4082" });
  assert.equal(again.ok, true);
  assert.equal(again.token, local.token);
  assert.equal(server.getBrowserProxyTarget(local.token)?.targetOrigin, "http://127.0.0.1:30141");

  assert.equal(server.createBrowserProxyTarget("http://192.168.1.20:5173/").ok, true);
  assert.equal(server.createBrowserProxyTarget("http://mydev:3000/").ok, true);
  assert.equal(server.createBrowserProxyTarget("https://example.com/").ok, false);
  assert.equal(server.createBrowserProxyTarget("http://8.8.8.8/").ok, false);
  assert.equal(server.createBrowserProxyTarget("ftp://127.0.0.1/").ok, false);
  assert.equal(server.createBrowserProxyTarget("http://user:pass@127.0.0.1:30141/").ok, false);
  assert.equal(server.createBrowserProxyTarget("http://127.0.0.1:4082/", { serverPort: "4082" }).ok, false);
  assert.equal(server.createBrowserProxyTarget("http://127.0.0.1:30141/", { appOrigin: "http://127.0.0.1:30141" }).ok, false);
  assert.equal(server.getBrowserProxyTarget("short"), null);
  assert.equal(server.getBrowserProxyTarget("a".repeat(24)), null);
});

test("upstream URL reconstruction refuses authority switches", () => {
  const target = "http://127.0.0.1:30141";
  const token = "abcdefghijklmnopqrstuvwx";
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}/a/b?x=1`, token, target)?.href, "http://127.0.0.1:30141/a/b?x=1");
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}/`, token, target)?.href, "http://127.0.0.1:30141/");
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}/__pi_web_proxy_root__`, token, target)?.href, "http://127.0.0.1:30141/");
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}/docs/__pi_web_proxy_root__?x=1`, token, target)?.href, "http://127.0.0.1:30141/docs/?x=1");
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}/%2Fkeep`, token, target)?.href, "http://127.0.0.1:30141/%2Fkeep");
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/browser-proxy/${token}//evil.test/x`, token, target), null);
  assert.equal(server.browserProxyUpstreamUrl(`https://pi.test/elsewhere`, token, target), null);
});

test("the proxy forwards local content with rewriting, CORS and no cookies", async () => {
  const seenCookies = [];
  const fixture = http.createServer((req, res) => {
    seenCookies.push(req.headers.cookie ?? null);
    if (req.url === "/") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "target=1",
        "x-frame-options": "DENY",
        "content-security-policy": "default-src 'self'",
      });
      res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><a href="/next">Next</a><script src="/app.js"></script></body></html>');
      return;
    }
    if (req.url === "/app.js") {
      res.writeHead(200, { "content-type": "application/javascript" });
      res.end('import "/mod.js"; const next = "/_next/chunk.js";');
      return;
    }
    if (req.url === "/app.css") {
      res.writeHead(200, { "content-type": "text/css" });
      res.end("body{background:url(/bg.svg)}");
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/next?x=1" });
      res.end();
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("missing");
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const address = fixture.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    const created = server.createBrowserProxyTarget(`http://127.0.0.1:${port}/`, { appOrigin: "https://ml-1.tail1c2a2a.ts.net:4082", serverPort: "4082" });
    assert.equal(created.ok, true);
    const token = created.token;
    const base = `/browser-proxy/${token}`;
    const htmlResponse = await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082${base}/`, { headers: { cookie: "piweb=secret" } }), token);
    assert.equal(htmlResponse.status, 200);
    assert.equal(htmlResponse.headers.get("access-control-allow-origin"), "*");
    assert.equal(htmlResponse.headers.get("cache-control"), "no-store");
    assert.equal(htmlResponse.headers.get("referrer-policy"), "no-referrer");
    assert.equal(htmlResponse.headers.get("set-cookie"), null);
    assert.equal(htmlResponse.headers.get("x-frame-options"), null);
    assert.equal(htmlResponse.headers.get("content-security-policy"), null);
    const html = await htmlResponse.text();
    assert.match(html, new RegExp(`href="${base}/next"`));
    assert.match(html, new RegExp(`src="${base}/app.js"`));
    assert.match(html, /data-pi-web-proxy-runtime="1"/);
    assert.equal(seenCookies.at(-1), null);

    const js = await (await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082${base}/app.js`), token)).text();
    assert.equal(js, `import "${base}/mod.js"; const next = "${base}/_next/chunk.js";`);
    const css = await (await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082${base}/app.css`), token)).text();
    assert.equal(css, `body{background:url(${base}/bg.svg)}`);
    const redirect = await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082${base}/redirect`), token);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), `${base}/next?x=1`);

    const options = await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082${base}/api`, {
      method: "OPTIONS",
      headers: { "access-control-request-headers": "rsc,next-router-state-tree" },
    }), token);
    assert.equal(options.status, 204);
    assert.equal(options.headers.get("access-control-allow-origin"), "*");
    assert.equal(options.headers.get("access-control-allow-headers"), "rsc,next-router-state-tree");

    const missing = await server.handleBrowserProxyRequest(new Request(`https://ml-1.tail1c2a2a.ts.net:4082/browser-proxy/aaaaaaaaaaaaaaaaaaaaaaaa/`, {}), "aaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(missing.status, 404);
  } finally {
    fixture.close();
  }
});

test("client frame resolution keeps local pages direct and proxies remote loopback pages", async () => {
  const direct = await client.resolveBrowserFrameUrl("http://127.0.0.1:30141/", "http://127.0.0.1:4082");
  assert.deepEqual(direct, { src: "http://127.0.0.1:30141/", proxied: false });

  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body });
    return Response.json({ baseUrl: "/browser-proxy/abcdefghijklmnopqrstuvwx/", targetOrigin: "http://127.0.0.1:30141" });
  };
  try {
    client.clearBrowserProxyBaseCache();
    const root = await client.resolveBrowserFrameUrl("http://127.0.0.1:30141/", "https://ml-1.tail1c2a2a.ts.net:4082");
    assert.deepEqual(root, { src: "/browser-proxy/abcdefghijklmnopqrstuvwx/__pi_web_proxy_root__", proxied: true });
    const first = await client.resolveBrowserFrameUrl("http://127.0.0.1:30141/second?x=1", "https://ml-1.tail1c2a2a.ts.net:4082");
    assert.deepEqual(first, { src: "/browser-proxy/abcdefghijklmnopqrstuvwx/second?x=1", proxied: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/browser/proxy-target");
    assert.deepEqual(JSON.parse(calls[0].body), { url: "http://127.0.0.1:30141" });
    const second = await client.resolveBrowserFrameUrl("http://127.0.0.1:30141/other", "https://ml-1.tail1c2a2a.ts.net:4082");
    assert.deepEqual(second, { src: "/browser-proxy/abcdefghijklmnopqrstuvwx/other", proxied: true });
    assert.equal(calls.length, 1, "cached per target origin");

    globalThis.fetch = async () => Response.json({ error: "Only loopback or local-network dev server addresses can use the remote preview proxy" }, { status: 400 });
    client.clearBrowserProxyBaseCache();
    await assert.rejects(
      () => client.resolveBrowserFrameUrl("http://127.0.0.1:8000/", "https://ml-1.tail1c2a2a.ts.net:4082"),
      /Only loopback or local-network/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    client.clearBrowserProxyBaseCache();
  }
});
