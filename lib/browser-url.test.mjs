import assert from "node:assert/strict";
import test from "node:test";

const { browserTitleForUrl, MAX_BROWSER_URL_LENGTH, parseBrowserAddress } = await import("./browser-url.ts");

test("accepts http and https addresses and normalizes the target", () => {
  const https = parseBrowserAddress("https://example.com/a?b=1");
  assert.equal(https.ok, true);
  assert.equal(https.target.url, "https://example.com/a?b=1");
  assert.equal(https.target.title, "example.com");

  const http = parseBrowserAddress("http://example.com");
  assert.equal(http.ok, true);
  assert.equal(http.target.url, "http://example.com/");
});

test("treats scheme-less host:port as an HTTPS authority, not a scheme", () => {
  const local = parseBrowserAddress("localhost:8000/status");
  assert.equal(local.ok, true);
  assert.equal(local.target.url, "https://localhost:8000/status");
  assert.equal(local.target.title, "localhost");

  const hostPort = parseBrowserAddress("example.com:8443/path");
  assert.equal(hostPort.ok, true);
  assert.equal(hostPort.target.url, "https://example.com:8443/path");
});

test("scheme-less public names become HTTPS", () => {
  const parsed = parseBrowserAddress("example.com/docs");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.target.url, "https://example.com/docs");
});

test("rejects empty, malformed, and oversized input", () => {
  assert.deepEqual(parseBrowserAddress("   "), { ok: false, reason: "empty" });
  assert.deepEqual(parseBrowserAddress("http://"), { ok: false, reason: "invalid" });
  assert.deepEqual(parseBrowserAddress("not a url with spaces"), { ok: false, reason: "invalid" });
  assert.deepEqual(parseBrowserAddress("a".repeat(MAX_BROWSER_URL_LENGTH + 1)), { ok: false, reason: "invalid" });
  assert.equal(parseBrowserAddress("a".repeat(MAX_BROWSER_URL_LENGTH)).ok, true);
});

test("rejects credentials and non-HTTP(S) schemes", () => {
  for (const address of ["http://user:pass@example.com", "https://user@example.com"]) {
    assert.deepEqual(parseBrowserAddress(address), { ok: false, reason: "credentials" });
  }
  for (const address of ["javascript:alert(1)", "file:///etc/hosts", "data:text/html,hi", "blob:https://example.com/x"]) {
    assert.deepEqual(parseBrowserAddress(address), { ok: false, reason: "protocol" });
  }
});

test("rejects the Pi Web application origin and ignores unusable origins", () => {
  assert.deepEqual(parseBrowserAddress("http://localhost:30141/?x=1", "http://localhost:30141"), {
    ok: false,
    reason: "application-origin",
  });
  assert.equal(parseBrowserAddress("http://localhost:30142/", "http://localhost:30141").ok, true);
  assert.equal(parseBrowserAddress("https://localhost:30141/", "http://localhost:30141").ok, true);
  assert.equal(parseBrowserAddress("https://example.com/", "null").ok, true);
  assert.equal(parseBrowserAddress("https://example.com/", "not an origin").ok, true);
});

test("derives a hostname label for a URL", () => {
  assert.equal(browserTitleForUrl("http://localhost:8000/x"), "localhost");
  assert.equal(browserTitleForUrl("https://example.com/x"), "example.com");
  assert.equal(browserTitleForUrl("javascript:alert(1)"), "");
  assert.equal(browserTitleForUrl(""), "");
});
