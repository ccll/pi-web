"use client";

import { createContext } from "react";

/**
 * Opens an HTTP(S) link from chat in the sidebar browser tab of the active
 * conversation. Returning false lets the link's native new-tab behavior run.
 */
export type OpenExternalLink = (url: string) => boolean;

export const OpenExternalLinkContext = createContext<OpenExternalLink | null>(null);
