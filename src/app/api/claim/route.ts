import { connection } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { claimNothing, getLeaderboard, rateLimit } from "@/lib/claims";

export async function POST(request: NextRequest) {
  await connection();
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "anon";

  if (!rateLimit(`claim:${ip}`, 30, 60_000)) {
    return NextResponse.json(
      { ok: false, reason: "rate_limited" },
      { status: 429 },
    );
  }

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const name =
    body && typeof body === "object" && "name" in body
      ? (body as { name: unknown }).name
      : undefined;

  const result = await claimNothing(name);
  const leaderboard = await getLeaderboard();

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        reason: result.reason,
        snapshot: result.snapshot,
        leaderboard,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({
    ok: true,
    snapshot: result.snapshot,
    leaderboard,
  });
}
