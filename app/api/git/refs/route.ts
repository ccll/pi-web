import { NextRequest, NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getGitRefs } from "@/lib/git-log";
import { requireGitCwd } from "@/lib/git-route-cwd";

export async function GET(request: NextRequest) {
  const directory = await requireGitCwd(request);
  if (!directory.ok) return directory.response;

  try {
    return NextResponse.json(await getGitRefs(directory.cwd, request.signal));
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
