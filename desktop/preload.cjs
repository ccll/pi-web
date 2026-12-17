/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const MAX_LEASE_LENGTH = 200;
const MAX_WORKSPACE_LENGTH = 4096;
const openListeners = new Map();

function validLease(lease) {
  return typeof lease === "string" && lease.length > 0 && lease.length <= MAX_LEASE_LENGTH;
}

ipcRenderer.on("pi-web-browser:open-requested", (_event, payload) => {
  if (payload === null || typeof payload !== "object") return;
  const lease = payload.lease;
  const url = payload.url;
  if (!validLease(lease) || typeof url !== "string" || url === "") return;
  const listeners = openListeners.get(lease);
  if (listeners === undefined) return;
  for (const listener of [...listeners]) {
    try {
      listener(url);
    } catch {
      /* a renderer listener must not break other listeners */
    }
  }
});

const browser = {
  acquire(workspace) {
    if (typeof workspace !== "string" || workspace.trim() === "" || workspace.length > MAX_WORKSPACE_LENGTH) {
      return Promise.reject(new Error("workspace must be a bounded non-empty string"));
    }
    return ipcRenderer.invoke("pi-web-browser:acquire", workspace);
  },
  release(lease) {
    if (!validLease(lease)) return Promise.reject(new Error("lease must be a bounded non-empty string"));
    return ipcRenderer.invoke("pi-web-browser:release", lease);
  },
  onOpenRequested(lease, listener) {
    if (!validLease(lease)) throw new Error("lease must be a bounded non-empty string");
    if (typeof listener !== "function") throw new Error("listener must be a function");
    let listeners = openListeners.get(lease);
    if (listeners === undefined) {
      listeners = new Set();
      openListeners.set(lease, listeners);
    }
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const set = openListeners.get(lease);
      if (set === undefined) return;
      set.delete(listener);
      if (set.size === 0) openListeners.delete(lease);
    };
  },
};

contextBridge.exposeInMainWorld("piWebDesktop", {
  protocolVersion: 1,
  browser,
});
