import { connection } from "next/server";
import { NextResponse } from "next/server";
import { getLeaderboard, getSnapshot } from "@/lib/claims";

export async function GET() {
  await connection();
  const [snapshot, leaderboard] = await Promise.all([
    getSnapshot(),
    getLeaderboard(),
  ]);
  return NextResponse.json({ snapshot, leaderboard });
}
