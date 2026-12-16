// Unit tests for the context panel's formatting helpers.

import test from "node:test";
import assert from "node:assert/strict";
import { compact, percent, money, duration, clock, signed } from "./format.ts";

test("compact keeps two significant units and rounds large values", () => {
  assert.equal(compact(0), "0");
  assert.equal(compact(-5), "0");
  assert.equal(compact(Number.NaN), "0");
  assert.equal(compact(999), "999");
  assert.equal(compact(1_000), "1k");
  assert.equal(compact(1_250), "1.3k");
  assert.equal(compact(10_000), "10k");
  assert.equal(compact(12_400), "12k");
  assert.equal(compact(1_000_000), "1M");
  assert.equal(compact(1_250_000), "1.3M");
  assert.equal(compact(12_500_000), "13M");
});

test("percent prints a dash for missing values and fixed digits otherwise", () => {
  assert.equal(percent(null), "—");
  assert.equal(percent(Number.NaN), "—");
  assert.equal(percent(12.345), "12.3%");
  assert.equal(percent(12.345, 0), "12%");
});

test("money keeps enough precision for small charges", () => {
  assert.equal(money(0), "$0");
  assert.equal(money(-1), "$0");
  assert.equal(money(0.00042), "$0.0004");
  assert.equal(money(0.042), "$0.042");
  assert.equal(money(4.2), "$4.20");
});

test("duration switches units at a second and a minute", () => {
  assert.equal(duration(null), "—");
  assert.equal(duration(-1), "—");
  assert.equal(duration(420), "420ms");
  assert.equal(duration(1_500), "1.5s");
  assert.equal(duration(12_400), "12s");
  assert.equal(duration(65_000), "1m05s");
  assert.equal(duration(75_000), "1m15s");
});

test("clock pads a wall-clock time and rejects an unset timestamp", () => {
  assert.equal(clock(0), "—");
  assert.equal(clock(Number.NaN), "—");
  const ts = new Date(2026, 0, 2, 9, 5, 7).getTime();
  assert.equal(clock(ts), "09:05:07");
});

test("signed writes + and a true minus sign around compact figures", () => {
  assert.equal(signed(null), "—");
  assert.equal(signed(0), "+0");
  assert.equal(signed(1_200), "+1.2k");
  assert.equal(signed(-1_200), "−1.2k");
});
