/** Cross-page command bridge for `sidebar_browser` / `sidebar_page`. Server only, no Next imports. */

import { randomUUID } from "node:crypto";
import type {
  BrowserCarrier,
  BrowserCommandEntry,
  BrowserCommandFields,
  BrowserCommandResult,
  BrowserPollQuery,
} from "./browser-protocol";

export const BROWSER_POLL_HOLD_MS = 15_000;
export const BROWSER_CLIENT_WAIT_MS = 5_000;
export const BROWSER_CLIENT_STALE_MS = 120_000;
export const BROWSER_RESULT_TIMEOUT_MS = 30_000;
export const BROWSER_BATCH_RESULT_TIMEOUT_MS = 330_000;

export interface BrowserBridgeOptions {
  pollHoldMs?: number;
  clientWaitMs?: number;
  clientStaleMs?: number;
  resultTimeoutMs?: number;
  now?: () => number;
  newId?: () => string;
}

export interface BrowserBridgeStatus {
  connected: boolean;
  waiters: number;
  queued: number;
  pending: number;
  lastPollAt: number;
  carrier: BrowserCarrier | null;
  sessionId: string;
  tabCount: number | null;
  stale: boolean;
}

export class BrowserBridge {
  readonly pollHoldMs: number;
  readonly clientWaitMs: number;
  readonly clientStaleMs: number;
  readonly resultTimeoutMs: number;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly waiters = new Map<string, PollWaiter>();
  private queue: BrowserCommandEntry[] = [];
  private readonly pending = new Map<string, { settle: (result: BrowserCommandResult) => void }>();
  private lastPollAt = 0;
  private lastCarrier: BrowserCarrier | null = null;
  private lastSessionId = "";
  private lastTabCount: number | null = null;

  constructor(options: BrowserBridgeOptions = {}) {
    this.pollHoldMs = options.pollHoldMs ?? BROWSER_POLL_HOLD_MS;
    this.clientWaitMs = options.clientWaitMs ?? BROWSER_CLIENT_WAIT_MS;
    this.clientStaleMs = options.clientStaleMs ?? BROWSER_CLIENT_STALE_MS;
    this.resultTimeoutMs = options.resultTimeoutMs ?? BROWSER_RESULT_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? randomUUID;
  }

  /** Whether a page currently has a poll parked. */
  get connected(): boolean {
    return this.waiters.size > 0;
  }

  /** Hand queued commands to a page, or park its poll for at most the hold deadline. */
  poll(query: BrowserPollQuery, signal?: AbortSignal): Promise<{ commands: BrowserCommandEntry[] }> {
    if (signal?.aborted) return Promise.resolve({ commands: [] });
    this.lastPollAt = this.now();
    this.lastCarrier = query.carrier;
    this.lastSessionId = query.sessionId;
    this.lastTabCount = query.tabCount ?? null;

    const previous = this.waiters.get(query.clientId);
    if (previous !== undefined) {
      this.waiters.delete(query.clientId);
      previous.answer([]);
    }

    const immediate = this.queue.splice(0, this.queue.length);
    if (immediate.length > 0) return Promise.resolve({ commands: immediate });

    return new Promise((resolve) => {
      const waiter = new PollWaiter(query.clientId, query.sessionId, query.ownedSessionIds ?? [], resolve);
      waiter.timer = setTimeout(() => {
        if (this.waiters.get(query.clientId) === waiter) this.waiters.delete(query.clientId);
        waiter.answer([]);
      }, this.pollHoldMs);
      const onAbort = () => {
        if (this.waiters.get(query.clientId) === waiter) this.waiters.delete(query.clientId);
        waiter.answer([]);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      waiter.onAnswer = () => signal?.removeEventListener("abort", onAbort);
      this.waiters.set(query.clientId, waiter);
    });
  }

  /** Settle one in-flight command; false when the command id is unknown or already settled. */
  result(id: string, result: BrowserCommandResult): boolean {
    const pending = this.pending.get(id);
    if (pending === undefined) return false;
    this.pending.delete(id);
    pending.settle(result);
    return true;
  }

  /** Send one command to a parked page (or queue it) and wait for its answer. */
  async dispatch(
    command: BrowserCommandFields,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<BrowserCommandResult> {
    const { signal } = options;
    if (signal?.aborted) throw abortError(signal.reason);
    await this.ensureClient(signal);

    const id = this.newId();
    const entry: BrowserCommandEntry = { ...command, id };
    const timeoutMs = options.timeoutMs ?? this.resultTimeoutMs;
    return new Promise<BrowserCommandResult>((resolve, reject) => {
      let settled = false;
      const settle = (result: BrowserCommandResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal !== undefined) signal.removeEventListener("abort", onAbort);
        this.pending.delete(id);
        resolve(result);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal !== undefined) signal.removeEventListener("abort", onAbort);
        this.pending.delete(id);
        const queuedIndex = this.queue.indexOf(entry);
        if (queuedIndex !== -1) this.queue.splice(queuedIndex, 1);
        reject(error);
      };
      const onAbort = () => {
        fail(abortError(signal?.reason));
      };
      const timer = setTimeout(() => {
        fail(new Error(
          `The Pi Web page did not answer within ${Math.round(timeoutMs / 1000)}s; retry once the page is focused.`,
        ));
      }, timeoutMs);
      if (signal !== undefined) {
        if (signal.aborted) {
          fail(abortError(signal.reason));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.pending.set(id, { settle });
      this.deliver(entry, command.sessionId);
    });
  }

  /** Diagnostics for `status` and tests. */
  status(): BrowserBridgeStatus {
    return {
      connected: this.waiters.size > 0,
      waiters: this.waiters.size,
      queued: this.queue.length,
      pending: this.pending.size,
      lastPollAt: this.lastPollAt,
      carrier: this.lastCarrier,
      sessionId: this.lastSessionId,
      tabCount: this.lastTabCount,
      stale: this.lastPollAt === 0 || this.now() - this.lastPollAt > this.clientStaleMs,
    };
  }

  /** Drop parked polls, queued commands and in-flight calls (test cleanup). */
  dispose(): void {
    for (const waiter of this.waiters.values()) waiter.answer([]);
    this.waiters.clear();
    this.queue = [];
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.settle({ ok: false, error: "the sidebar browser bridge was disposed" });
    }
    this.lastPollAt = 0;
  }

  private noClientMessage(): string {
    return "The Pi Web page is not connected to the sidebar browser bridge. Open or reload the Pi Web page and retry.";
  }

  private async ensureClient(signal?: AbortSignal): Promise<void> {
    if (this.waiters.size > 0) return;
    if (this.lastPollAt === 0 || this.now() - this.lastPollAt > this.clientStaleMs) {
      throw new Error(this.noClientMessage());
    }
    const deadline = this.now() + this.clientWaitMs;
    while (this.waiters.size === 0 && this.now() < deadline) {
      await delay(50, signal);
    }
    if (this.waiters.size === 0) throw new Error(this.noClientMessage());
  }

  private deliver(entry: BrowserCommandEntry, sessionId: string): void {
    const parked = [...this.waiters.values()];
    const owners = parked.filter((waiter) => waiter.owns(sessionId));
    const preferred = owners.find((waiter) => waiter.sessionId === sessionId)
      ?? owners[0]
      ?? parked.find((waiter) => waiter.sessionId === sessionId)
      ?? parked[0];
    if (preferred !== undefined) {
      this.waiters.delete(preferred.clientId);
      preferred.answer([entry]);
      return;
    }
    this.queue.push(entry);
  }
}

class PollWaiter {
  readonly clientId: string;
  readonly sessionId: string;
  readonly ownedSessionIds: Set<string>;
  readonly respond: (result: { commands: BrowserCommandEntry[] }) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  onAnswer: (() => void) | undefined;
  answered = false;

  constructor(
    clientId: string,
    sessionId: string,
    ownedSessionIds: readonly string[],
    respond: (result: { commands: BrowserCommandEntry[] }) => void,
  ) {
    this.clientId = clientId;
    this.sessionId = sessionId;
    this.ownedSessionIds = new Set(ownedSessionIds);
    this.respond = respond;
  }

  owns(sessionId: string): boolean {
    return this.ownedSessionIds.has(sessionId);
  }

  answer(commands: BrowserCommandEntry[]): void {
    if (this.answered) return;
    this.answered = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.onAnswer?.();
    this.respond({ commands });
  }
}

function abortError(reason: unknown): Error {
  const error = new Error("the tool call was aborted");
  error.name = "AbortError";
  if (reason !== undefined) error.cause = reason;
  return error;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal.reason));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const BRIDGE_KEY: symbol = Symbol.for("pi-web:browser-bridge");

function isBrowserBridge(value: unknown): value is BrowserBridge {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.poll === "function"
    && typeof candidate.result === "function"
    && typeof candidate.dispatch === "function"
    && typeof candidate.status === "function"
    && typeof candidate.dispose === "function";
}

/** Process-wide bridge shared across Next route bundles. */
export function getBrowserBridge(): BrowserBridge {
  const store = globalThis as Record<symbol, unknown>;
  const existing = store[BRIDGE_KEY];
  if (isBrowserBridge(existing)) return existing;
  const created = new BrowserBridge();
  store[BRIDGE_KEY] = created;
  return created;
}
