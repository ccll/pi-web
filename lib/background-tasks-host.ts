import { randomUUID } from "node:crypto";
import { shortenText } from "./text-cut";
import {
  BACKGROUND_TASKS_HOST_REQUEST_CHANNEL,
  BACKGROUND_TASKS_HOST_REQUEST_SCHEMA,
  BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL,
  BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA,
  type BackgroundTaskDetailResult,
  type BackgroundTaskHostErrorCode,
  type BackgroundTaskListResult,
  type BackgroundTaskLogsResult,
  type BackgroundTaskMarkSeenResult,
  type BackgroundTaskRerunResult,
  type BackgroundTaskResultView,
  type BackgroundTaskStopAllResult,
  type BackgroundTaskStopResult,
  type BackgroundTaskSubscribeResult,
} from "./background-tasks-types";

/** The part of pi's EventBus the host client uses (`createEventBus()` from the SDK). */
export interface BackgroundTasksHostEventBus {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

export interface BackgroundTasksHostOptions {
  /** Stable across resubscribes inside one host client. */
  clientId?: string;
  /** A session without pi-background-tasks fails fast instead of hanging a first paint. */
  subscribeTimeoutMs?: number;
  operationTimeoutMs?: number;
}

const DEFAULT_SUBSCRIBE_TIMEOUT_MS = 1500;
const DEFAULT_OPERATION_TIMEOUT_MS = 30_000;
const MAX_ERROR_CHARS = 512;

function boundedMessage(value: unknown): string {
  const raw = value instanceof Error ? value.message : String(value);
  const text = raw.replace(/\s+/gu, " ").trim() || "unspecified background task host error";
  return text.length <= MAX_ERROR_CHARS ? text : shortenText(text, MAX_ERROR_CHARS);
}

export class BackgroundTasksHostError extends Error {
  readonly code: BackgroundTaskHostErrorCode;

  constructor(code: BackgroundTaskHostErrorCode, message: unknown) {
    super(boundedMessage(message));
    this.name = "BackgroundTasksHostError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface LeaseState {
  leaseId: string;
  activationId: string;
  sequence: number;
}

interface PendingRequest {
  operation: string;
  resolve: (value: unknown) => void;
  reject: (error: BackgroundTasksHostError) => void;
  timer: ReturnType<typeof setTimeout>;
}

function isLeaseResetCode(code: BackgroundTaskHostErrorCode): boolean {
  return code === "ACTIVATION_MISMATCH" || code === "LEASE_INVALID" || code === "CLOSED";
}

/**
 * Server-side client over the public `pi-background-tasks:host:*:v1` EventBus
 * host API. It owns one lease per session wrapper, serializes operations with
 * strictly increasing sequence numbers, renews the lease after an activation
 * reload, and never touches extension internals.
 */
export class BackgroundTasksHost {
  private readonly bus: BackgroundTasksHostEventBus;
  private readonly clientId: string;
  private readonly subscribeTimeoutMs: number;
  private readonly operationTimeoutMs: number;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly unsubscribe: () => void;
  private queue: Promise<void> = Promise.resolve();
  private lease: LeaseState | null = null;
  private requestCounter = 0;
  private disposed = false;

  constructor(bus: BackgroundTasksHostEventBus, options: BackgroundTasksHostOptions = {}) {
    this.bus = bus;
    this.clientId = options.clientId ?? `pi-web:${randomUUID()}`;
    this.subscribeTimeoutMs = options.subscribeTimeoutMs ?? DEFAULT_SUBSCRIBE_TIMEOUT_MS;
    this.operationTimeoutMs = options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
    this.unsubscribe = bus.on(BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL, (data) => {
      this.handleResponse(data);
    });
  }

  list(cursor?: string, limit?: number): Promise<BackgroundTaskListResult> {
    return this.leased("list", (lease) => ({
      ...lease,
      ...(cursor !== undefined ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    }));
  }

  detail(taskId: string): Promise<BackgroundTaskDetailResult> {
    return this.leased("detail", (lease) => ({ ...lease, taskId }));
  }

  logs(taskId: string, maxBytes?: number, tail?: boolean): Promise<BackgroundTaskLogsResult> {
    return this.leased("logs", (lease) => ({
      ...lease,
      taskId,
      ...(maxBytes !== undefined ? { maxBytes } : {}),
      ...(tail !== undefined ? { tail } : {}),
    }));
  }

  stop(taskId: string): Promise<BackgroundTaskStopResult> {
    return this.leased("stop", (lease) => ({ ...lease, taskId }));
  }

  stopAll(taskIds: readonly string[]): Promise<BackgroundTaskStopAllResult> {
    return this.leased("stop_all", (lease) => ({ ...lease, taskIds: [...taskIds] }));
  }

  rerun(taskId: string): Promise<BackgroundTaskRerunResult> {
    return this.leased("rerun", (lease) => ({ ...lease, taskId }));
  }

  result(taskId: string): Promise<BackgroundTaskResultView> {
    return this.leased("result", (lease) => ({ ...lease, taskId }));
  }

  markSeen(taskIds: readonly string[]): Promise<BackgroundTaskMarkSeenResult> {
    return this.leased("mark_seen", (lease) => ({ ...lease, taskIds: [...taskIds] }));
  }

  /** Remove the bus listener, clear the lease and settle pending requests. Never throws. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lease = null;
    try {
      this.unsubscribe();
    } catch {
      // An EventBus that already tore down its listeners is already disposed enough.
    }
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const request of pending) {
      clearTimeout(request.timer);
      try {
        request.reject(new BackgroundTasksHostError("DISPOSED", "background tasks host client was disposed"));
      } catch {
        // Rejecting is best effort during teardown.
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new BackgroundTasksHostError("DISPOSED", "background tasks host client was disposed");
    }
  }

  private clearLease(): void {
    this.lease = null;
  }

  private async ensureLease(): Promise<LeaseState> {
    this.assertAlive();
    if (this.lease) return this.lease;
    const result = await this.request<BackgroundTaskSubscribeResult>(
      "subscribe",
      { clientId: this.clientId },
      this.subscribeTimeoutMs,
      "UNAVAILABLE",
    );
    if (
      !isRecord(result) ||
      typeof result.leaseId !== "string" ||
      typeof result.activationId !== "string" ||
      result.leaseId.length === 0 ||
      result.activationId.length === 0
    ) {
      throw new BackgroundTasksHostError("PROTOCOL_ERROR", "malformed subscribe response from background tasks host");
    }
    const lease: LeaseState = {
      leaseId: result.leaseId,
      activationId: result.activationId,
      sequence: 0,
    };
    this.lease = lease;
    return lease;
  }

  private leased<T>(
    operation: string,
    buildPayload: (lease: { leaseId: string; activationId: string; sequence: number }) => Record<string, unknown>,
  ): Promise<T> {
    return this.enqueue(async () => {
      this.assertAlive();
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const lease = await this.ensureLease();
        lease.sequence += 1;
        const payload = buildPayload({
          leaseId: lease.leaseId,
          activationId: lease.activationId,
          sequence: lease.sequence,
        });
        try {
          return await this.request<T>(operation, payload, this.operationTimeoutMs, "TIMEOUT");
        } catch (error) {
          if (error instanceof BackgroundTasksHostError && isLeaseResetCode(error.code)) {
            this.clearLease();
            if (attempt === 0) continue;
          }
          throw error;
        }
      }
      throw new BackgroundTasksHostError("PROTOCOL_ERROR", `${operation} retry exhausted`);
    });
  }

  private request<T>(
    operation: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
    timeoutCode: BackgroundTaskHostErrorCode,
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new BackgroundTasksHostError("DISPOSED", "background tasks host client was disposed"));
    }
    const requestId = `req-${++this.requestCounter}-${randomUUID()}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(requestId)) return;
        reject(
          new BackgroundTasksHostError(
            timeoutCode,
            `${operation} timed out after ${timeoutMs} ms; pi-background-tasks did not answer`,
          ),
        );
      }, timeoutMs);
      this.pending.set(requestId, {
        operation,
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.bus.emit(BACKGROUND_TASKS_HOST_REQUEST_CHANNEL, {
          schema_version: BACKGROUND_TASKS_HOST_REQUEST_SCHEMA,
          request_id: requestId,
          operation,
          payload,
        });
      } catch (error) {
        if (!this.pending.delete(requestId)) return;
        clearTimeout(timer);
        reject(new BackgroundTasksHostError("OPERATION_FAILED", `could not emit ${operation}: ${boundedMessage(error)}`));
      }
    });
  }

  private handleResponse(data: unknown): void {
    if (!isRecord(data)) return;
    const requestId = data.request_id;
    if (typeof requestId !== "string") return;
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.pending.delete(requestId);
    clearTimeout(pending.timer);

    const fail = (code: BackgroundTaskHostErrorCode, message: string): void => {
      pending.reject(new BackgroundTasksHostError(code, message));
    };

    if (data.schema_version !== BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA) {
      fail("PROTOCOL_ERROR", "response schema_version does not match pi-background-tasks.host-response.v1");
      return;
    }
    if (data.operation !== pending.operation) {
      fail("PROTOCOL_ERROR", `response operation ${String(data.operation)} does not match ${pending.operation}`);
      return;
    }
    if (typeof data.ok !== "boolean") {
      fail("PROTOCOL_ERROR", "response frame has no boolean ok field");
      return;
    }
    if (!data.ok) {
      const error = data.error;
      if (!isRecord(error) || typeof error.code !== "string" || typeof error.message !== "string") {
        fail("PROTOCOL_ERROR", "malformed host error response");
        return;
      }
      pending.reject(new BackgroundTasksHostError(error.code as BackgroundTaskHostErrorCode, error.message));
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(data, "result")) {
      fail("PROTOCOL_ERROR", "successful host response has no result field");
      return;
    }
    pending.resolve(data.result);
  }
}
