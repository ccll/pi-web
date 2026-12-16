import { NextRequest, NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getGitLog } from "@/lib/git-log";
import { requireGitCwd } from "@/lib/git-route-cwd";

/** A page of rows, and the largest page a request may ask for. */
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function readCount(value: string | null, fallback: number, max: number): number {
  // `Number(null)` and `Number("")` are both 0, which would ask for an empty page.
  if (value === null || !/^\d+$/.test(value)) return fallback;
  return Math.min(Number(value), max);
}

export async function GET(request: NextRequest) {
  const directory = await requireGitCwd(request);
  if (!directory.ok) return directory.response;

  const limit = readCount(request.nextUrl.searchParams.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);
  const skip = readCount(request.nextUrl.searchParams.get("skip"), 0, Number.MAX_SAFE_INTEGER);
  try {
    // A replaced request stops its git children.
    return NextResponse.json(await getGitLog(directory.cwd, { limit, skip, signal: request.signal }));
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
