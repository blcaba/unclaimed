import { connection } from "next/server";
import { NextResponse } from "next/server";
import { getLeaderboard } from "@/lib/claims";

export async function GET() {
  await connection();
  const leaderboard = await getLeaderboard();
  return NextResponse.json({ leaderboard });
}
