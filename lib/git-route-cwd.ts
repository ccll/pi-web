import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import {
  getAllowedFileRoots,
  isExistingFilePathAllowed,
  isFilePathAllowed,
  isWindowsAbsolutePath,
} from "./file-access";

/** Either the folder a git route answers for, or the refusal to send instead. */
export type GitRouteCwd = { ok: true; cwd: string } | { ok: false; response: NextResponse };

/**
 * The folder a `/api/git/*` request names, checked the way `/api/git/status` and
 * `/api/git/diff` check theirs: absolute, lexically inside the allowed roots, a real
 * directory, and canonically inside them too (a link can land in another root).
 */
export async function requireGitCwd(request: NextRequest): Promise<GitRouteCwd> {
  const cwd = request.nextUrl.searchParams.get("cwd") ?? "";
  if (!cwd || (!cwd.startsWith("/") && !isWindowsAbsolutePath(cwd))) {
    return { ok: false, response: NextResponse.json({ error: "cwd must be an absolute path" }, { status: 400 }) };
  }

  const allowedRoots = await getAllowedFileRoots();
  if (!isFilePathAllowed(cwd, allowedRoots)) {
    return { ok: false, response: NextResponse.json({ error: "Access denied" }, { status: 403 }) };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(cwd);
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Directory not found" }, { status: 404 }) };
  }
  if (!stat.isDirectory()) {
    return { ok: false, response: NextResponse.json({ error: "Not a directory" }, { status: 400 }) };
  }
  if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
    return { ok: false, response: NextResponse.json({ error: "Access denied" }, { status: 403 }) };
  }
  return { ok: true, cwd };
}
