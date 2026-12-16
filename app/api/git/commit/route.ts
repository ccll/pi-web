import { NextRequest, NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getGitCommit, getGitCommitMessage, isCommitHash } from "@/lib/git-log";
import { requireGitCwd } from "@/lib/git-route-cwd";

export async function GET(request: NextRequest) {
  const directory = await requireGitCwd(request);
  if (!directory.ok) return directory.response;

  const rev = request.nextUrl.searchParams.get("rev") ?? "";
  // Only a hex hash reaches git: no option-shaped argument can be a revision.
  if (!isCommitHash(rev)) {
    return NextResponse.json({ error: "rev must be a commit hash" }, { status: 400 });
  }
  // A row's hover card reads the message alone; the changed files are three more git runs.
  const messageOnly = request.nextUrl.searchParams.get("message") === "1";
  try {
    const commit = messageOnly
      ? await getGitCommitMessage(directory.cwd, rev, request.signal)
      : await getGitCommit(directory.cwd, rev, request.signal);
    // A rewritten branch leaves the row's hash unanswered.
    if (!commit) return NextResponse.json({ error: "Commit not found" }, { status: 404 });
    return NextResponse.json(commit);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
