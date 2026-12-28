import { NextRequest, NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getGitLog, GitRefNotFoundError } from "@/lib/git-log";
import { requireGitCwd } from "@/lib/git-route-cwd";
import type { GitLogScope } from "@/lib/git-types";

/** A page of rows, and the largest page a request may ask for. */
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function readCount(value: string | null, fallback: number, max: number): number {
  // `Number(null)` and `Number("")` are both 0, which would ask for an empty page.
  if (value === null || !/^\d+$/.test(value)) return fallback;
  return Math.min(Number(value), max);
}

type ScopeResult = { ok: true; scope: GitLogScope } | { ok: false; error: string };

/** The scope a request asks for, or the reason it is malformed. */
function readScope(scopeParam: string | null, refParam: string | null): ScopeResult {
  if (scopeParam !== null && scopeParam !== "head" && scopeParam !== "all") {
    return { ok: false, error: "scope must be head or all" };
  }
  if (scopeParam !== null && refParam !== null) {
    return { ok: false, error: "scope and ref cannot both be given" };
  }
  if (refParam !== null) {
    // An empty name can name no ref; anything else is matched against git's list.
    if (refParam === "") return { ok: false, error: "ref must not be empty" };
    return { ok: true, scope: { kind: "ref", fullName: refParam } };
  }
  return { ok: true, scope: scopeParam === "all" ? { kind: "all" } : { kind: "head" } };
}

export async function GET(request: NextRequest) {
  const directory = await requireGitCwd(request);
  if (!directory.ok) return directory.response;

  const params = request.nextUrl.searchParams;
  const limit = readCount(params.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);
  const skip = readCount(params.get("skip"), 0, Number.MAX_SAFE_INTEGER);
  const parsed = readScope(params.get("scope"), params.get("ref"));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const scope = parsed.scope;
  const firstParent = params.get("firstParent") === "1";
  try {
    // A replaced request stops its git children.
    return NextResponse.json(await getGitLog(directory.cwd, { limit, skip, scope, firstParent, signal: request.signal }));
  } catch (error) {
    // A name git does not report is the caller's mistake, not a failure of the repository.
    if (error instanceof GitRefNotFoundError) {
      return NextResponse.json({ error: "Ref not found" }, { status: 400 });
    }
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
