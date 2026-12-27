/** Chrome launch and a minimal browser-level CDP WebSocket connection (server only). */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CDP_COMMAND_TIMEOUT_MS = 60_000;

export interface CdpEventMessage {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

function searchPath(command: string, env: NodeJS.ProcessEnv): string | null {
  if (command.includes("/") || command.includes("\\")) {
    try {
      return fs.existsSync(command) ? command : null;
    } catch {
      return null;
    }
  }
  const pathValue = env.PATH ?? env.Path ?? "";
  for (const dir of pathValue.split(path.delimiter)) {
    if (dir === "") continue;
    const candidate = path.join(dir, command);
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) return candidate;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** Candidate Chrome-family binaries, in priority order. */
export function chromeBinaryCandidates(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string[] {
  const candidates: string[] = [];
  for (const name of [env.PI_WEB_BROWSER_CHROME, env.PI_WEB_CHROME]) {
    if (typeof name === "string" && name.trim() !== "") candidates.push(name.trim());
  }
  if (platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    );
  } else if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((value): value is string => typeof value === "string" && value !== "");
    for (const root of roots) {
      candidates.push(
        path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(root, "Chromium", "Application", "chrome.exe"),
        path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      );
    }
  } else {
    candidates.push(
      "/opt/google/chrome/chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "/usr/bin/microsoft-edge",
      "/usr/bin/brave-browser",
    );
  }
  candidates.push("google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser", "chrome", "msedge");
  return candidates;
}

export function findChromeBinary(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string | null {
  for (const candidate of chromeBinaryCandidates(env, platform)) {
    const found = searchPath(candidate, env);
    if (found !== null) return found;
  }
  return null;
}

export interface ChromeLaunchOptions {
  profileDir?: string;
  binary?: string;
  env?: NodeJS.ProcessEnv;
  width?: number;
  height?: number;
  headless?: boolean;
}

/** Whether the sidebar browser should open a real desktop window instead of headless Chrome. */
export function isHeadfulBrowser(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.PI_WEB_BROWSER_HEADFUL ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export interface ChromeProcess {
  child: ChildProcess;
  binary: string;
  profileDir: string;
  wsUrl: string;
}

export function defaultBrowserProfileDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.PI_WEB_BROWSER_PROFILE_DIR?.trim();
  if (configured) return configured;
  return path.join(os.homedir(), ".pi-web-browser");
}

function headfulGpuArgs(env: NodeJS.ProcessEnv): string[] {
  if (process.platform !== "linux") return [];
  const mode = (env.PI_WEB_BROWSER_GPU ?? "").trim().toLowerCase();
  // Vulkan/ANGLE on the server's Tesla P40 cut the headful screencast to about
  // 21 fps and made CDP input take about 45 ms per event (vs about 40 fps and
  // 16 ms without GPU flags), so GPU acceleration is opt-in here.
  if (mode === "" || mode === "0" || mode === "off" || mode === "false" || mode === "no") return [];
  const args = ["--enable-gpu", "--ignore-gpu-blocklist"];
  if (mode !== "vulkan") return args;
  try {
    if (fs.existsSync("/dev/nvidiactl") && fs.existsSync("/usr/share/vulkan/icd.d/nvidia_icd.json")) {
      args.push("--use-gl=angle", "--use-angle=vulkan", "--enable-features=Vulkan");
    }
  } catch {
    /* keep the generic GPU flags */
  }
  return args;
}

function chromeLaunchArgs(options: { profileDir: string; width: number; height: number; env: NodeJS.ProcessEnv; headless: boolean }): string[] {
  const args = [
    ...(options.headless ? ["--headless=new"] : []),
    "--remote-debugging-port=0",
    `--user-data-dir=${options.profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
    "--disable-blink-features=AutomationControlled",
    "--disable-background-networking",
    "--disable-dev-shm-usage",
    "--mute-audio",
    "--password-store=basic",
    `--window-size=${options.width},${options.height}`,
    ...(options.headless
      ? ["about:blank"]
      : [
          "--no-startup-window",
          "--keep-alive-for-test",
          "--disable-background-timer-throttling",
          "--disable-backgrounding-occluded-windows",
          "--disable-renderer-backgrounding",
          ...headfulGpuArgs(options.env),
        ]),
  ];
  const noSandbox = options.env.PI_WEB_BROWSER_NO_SANDBOX === "1" || (typeof process.getuid === "function" && process.getuid() === 0);
  if (noSandbox) args.unshift("--no-sandbox");
  return args;
}

async function waitForDevTools(profileDir: string, child: ChildProcess, stderr: () => string): Promise<{ port: number; wsPath: string }> {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  const deadline = Date.now() + 15_000;
  let exited: number | null = null;
  let spawnError: Error | null = null;
  const onExit = (code: number | null) => {
    exited = code ?? -1;
  };
  const onError = (error: Error) => {
    spawnError = error;
  };
  child.once("exit", onExit);
  child.once("error", onError);
  try {
    while (Date.now() < deadline) {
      if (spawnError !== null) throw spawnError;
      if (exited !== null) {
        const tail = stderr().trim();
        throw new Error(`Chrome exited before opening its CDP port (code ${exited})${tail === "" ? "" : `: ${tail.slice(-600)}`}`);
      }
      try {
        const raw = fs.readFileSync(portFile, "utf8").trim();
        const [portText, wsPath] = raw.split(/\r?\n/);
        const port = Number(portText);
        if (Number.isInteger(port) && port > 0 && typeof wsPath === "string" && wsPath.startsWith("/devtools/browser/")) {
          return { port, wsPath };
        }
      } catch {
        /* not written yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const tail = stderr().trim();
    throw new Error(`Chrome did not open its CDP port within 15s${tail === "" ? "" : `: ${tail.slice(-600)}`}`);
  } finally {
    child.off("exit", onExit);
    child.off("error", onError);
  }
}

/** Launch one headless Chrome process and resolve its browser-level DevTools WebSocket URL. */
export async function launchChrome(options: ChromeLaunchOptions = {}): Promise<ChromeProcess> {
  const env = options.env ?? process.env;
  const binary = options.binary ?? findChromeBinary(env);
  if (binary === null) throw new Error("No Chrome or Chromium browser binary was found for the sidebar browser");
  const headless = options.headless !== false;
  if (!headless && !env.DISPLAY) {
    throw new Error("The headful sidebar browser requires DISPLAY (set PI_WEB_BROWSER_HEADFUL=1 with DISPLAY=:0)");
  }
  const spawnEnv: NodeJS.ProcessEnv = { ...env };
  if (!headless && !spawnEnv.XAUTHORITY && typeof process.getuid === "function") {
    const fallbackXauthority = `/run/user/${process.getuid()}/gdm/Xauthority`;
    if (fs.existsSync(fallbackXauthority)) spawnEnv.XAUTHORITY = fallbackXauthority;
  }
  const profileDir = options.profileDir ?? defaultBrowserProfileDir(env);
  fs.mkdirSync(profileDir, { recursive: true });
  try {
    fs.rmSync(path.join(profileDir, "DevToolsActivePort"), { force: true });
  } catch {
    /* ignore */
  }
  const args = chromeLaunchArgs({
    profileDir,
    width: options.width ?? 1280,
    height: options.height ?? 800,
    env: spawnEnv,
    headless,
  });
  const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], env: spawnEnv });
  let stderrText = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrText = `${stderrText}${chunk}`.slice(-8_000);
  });
  const killOnExit = () => {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  };
  process.once("exit", killOnExit);
  try {
    const { port, wsPath } = await waitForDevTools(profileDir, child, () => stderrText);
    return { child, binary, profileDir, wsUrl: `ws://127.0.0.1:${port}${wsPath}` };
  } catch (error) {
    killOnExit();
    process.off("exit", killOnExit);
    throw error;
  }
}

export class CdpConnection {
  private readonly socket: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, {
    method: string;
    resolve: (value: Record<string, unknown>) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly handlers = new Set<(event: CdpEventMessage) => void>();
  private readonly closeHandlers = new Set<() => void>();
  private closed = false;
  private closeError: string | null = null;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => this.onMessage(event));
    socket.addEventListener("close", () => this.markClosed("CDP connection closed"));
    socket.addEventListener("error", () => this.markClosed("CDP connection failed"));
  }

  static connect(url: string): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {
          /* ignore */
        }
        reject(new Error("CDP connection timed out"));
      }, 10_000);
      socket.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new CdpConnection(socket));
      }, { once: true });
      socket.addEventListener("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("CDP connection failed"));
      }, { once: true });
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  onEvent(handler: (event: CdpEventMessage) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  onClose(handler: () => void): () => void {
    if (this.closed) {
      handler();
      return () => {};
    }
    this.closeHandlers.add(handler);
    return () => {
      this.closeHandlers.delete(handler);
    };
  }

  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error(this.closeError ?? "CDP connection is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP ${method} timed out`));
      }, CDP_COMMAND_TIMEOUT_MS);
      this.pending.set(id, {
        method,
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.socket.send(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }), ...(sessionId === undefined ? {} : { sessionId }) }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    this.markClosed("CDP connection closed by the client");
    try {
      this.socket.close();
    } catch {
      /* ignore */
    }
  }

  private onMessage(event: MessageEvent): void {
    const raw = typeof event.data === "string" ? event.data : String(event.data);
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof payload.id === "number") {
      const pending = this.pending.get(payload.id);
      if (pending === undefined) return;
      this.pending.delete(payload.id);
      clearTimeout(pending.timer);
      const error = payload.error;
      if (typeof error === "object" && error !== null) {
        const record = error as Record<string, unknown>;
        const message = typeof record.message === "string" ? record.message : "CDP command failed";
        const data = typeof record.data === "string" && record.data !== "" ? ` (${record.data})` : "";
        pending.reject(new Error(`${pending.method}: ${message}${data}`));
        return;
      }
      const result = typeof payload.result === "object" && payload.result !== null
        ? payload.result as Record<string, unknown>
        : {};
      pending.resolve(result);
      return;
    }
    if (typeof payload.method !== "string") return;
    const message: CdpEventMessage = {
      method: payload.method,
      params: typeof payload.params === "object" && payload.params !== null ? payload.params as Record<string, unknown> : {},
      ...(typeof payload.sessionId === "string" ? { sessionId: payload.sessionId } : {}),
    };
    for (const handler of [...this.handlers]) {
      try {
        handler(message);
      } catch {
        /* one handler must not break the rest */
      }
    }
  }

  private markClosed(error: string): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = error;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(error));
    }
    this.pending.clear();
    for (const handler of [...this.closeHandlers]) {
      try {
        handler();
      } catch {
        /* ignore */
      }
    }
    this.closeHandlers.clear();
  }
}
