/** Per-session serial command execution for the browser bridge client. */

export class BrowserSessionQueue {
  private readonly queues = new Map<string, Promise<void>>();

  /** Run `task` after earlier tasks for the same session; other sessions run concurrently. */
  run(sessionId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(sessionId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task).finally(() => {
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId);
    });
    this.queues.set(sessionId, next);
    return next;
  }
}
