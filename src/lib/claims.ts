import { sql } from "./db";

export const CLAIM_MS = 10_000;
export const DEFAULT_HOLDER = "Carlos";
const MAX_NAME_LEN = 32;

type ClaimRow = {
  holder_name: string | null;
  claimed_at: string | Date | null;
  expires_at: string | Date | null;
};

export type ClaimSnapshot = {
  status: "unclaimed" | "claimed";
  holder: string | null;
  claimedAt: string | null;
  expiresAt: string | null;
  remainingMs: number;
};

export type LeaderboardEntry = {
  name: string;
  bestHoldMs: number;
  totalHoldMs: number;
  claims: number;
  lastClaimedAt: string;
};

function toIso(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function toMs(value: string | Date | null | undefined): number | null {
  const iso = toIso(value);
  return iso ? new Date(iso).getTime() : null;
}

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_HOLDER;
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LEN);
  return cleaned.length > 0 ? cleaned : DEFAULT_HOLDER;
}

async function readState(): Promise<ClaimRow> {
  const rows = await sql<ClaimRow>(
    `select holder_name, claimed_at, expires_at from claim_state where id = 1`,
  );
  return (
    rows[0] ?? { holder_name: null, claimed_at: null, expires_at: null }
  );
}

async function recordHold(row: ClaimRow, endedAtMs: number): Promise<void> {
  const claimedMs = toMs(row.claimed_at);
  if (!row.holder_name || claimedMs == null) return;
  const holdMs = Math.max(1, Math.min(CLAIM_MS, endedAtMs - claimedMs));
  await sql(
    `insert into holds (holder_name, hold_ms, claimed_at, ended_at)
     values ($1, $2, $3::timestamptz, to_timestamp($4 / 1000.0))`,
    [row.holder_name, holdMs, toIso(row.claimed_at), endedAtMs],
  );
}

async function clearClaim(): Promise<void> {
  await sql(
    `update claim_state
     set holder_name = null, claimed_at = null, expires_at = null
     where id = 1`,
  );
}

/** Finalize expired claims into the leaderboard, then return live snapshot. */
export async function getSnapshot(now = Date.now()): Promise<ClaimSnapshot> {
  const row = await readState();
  const expiresMs = toMs(row.expires_at);

  if (row.holder_name && expiresMs != null && expiresMs <= now) {
    await recordHold(row, expiresMs);
    await clearClaim();
    return {
      status: "unclaimed",
      holder: null,
      claimedAt: null,
      expiresAt: null,
      remainingMs: 0,
    };
  }

  if (row.holder_name && expiresMs != null && expiresMs > now) {
    return {
      status: "claimed",
      holder: row.holder_name,
      claimedAt: toIso(row.claimed_at),
      expiresAt: toIso(row.expires_at),
      remainingMs: expiresMs - now,
    };
  }

  return {
    status: "unclaimed",
    holder: null,
    claimedAt: null,
    expiresAt: null,
    remainingMs: 0,
  };
}

export async function claimNothing(
  rawName: unknown,
  now = Date.now(),
): Promise<{ ok: true; snapshot: ClaimSnapshot } | { ok: false; reason: string; snapshot: ClaimSnapshot }> {
  const name = sanitizeName(rawName);
  const current = await getSnapshot(now);
  if (current.status === "claimed") {
    return {
      ok: false,
      reason: "already_claimed",
      snapshot: current,
    };
  }

  const claimedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + CLAIM_MS).toISOString();

  // Optimistic exclusive claim: only succeed if still free / expired.
  const updated = await sql<ClaimRow>(
    `update claim_state
     set holder_name = $1,
         claimed_at = $2::timestamptz,
         expires_at = $3::timestamptz
     where id = 1
       and (
         holder_name is null
         or expires_at is null
         or expires_at <= to_timestamp($4 / 1000.0)
       )
     returning holder_name, claimed_at, expires_at`,
    [name, claimedAt, expiresAt, now],
  );

  if (updated.length === 0) {
    const snapshot = await getSnapshot(now);
    return { ok: false, reason: "already_claimed", snapshot };
  }

  return {
    ok: true,
    snapshot: {
      status: "claimed",
      holder: name,
      claimedAt,
      expiresAt,
      remainingMs: CLAIM_MS,
    },
  };
}

export async function getLeaderboard(limit = 12): Promise<LeaderboardEntry[]> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const rows = await sql<{
    name: string;
    best_hold_ms: number | string;
    total_hold_ms: number | string;
    claims: number | string;
    last_claimed_at: string | Date;
  }>(
    `select
       holder_name as name,
       max(hold_ms) as best_hold_ms,
       sum(hold_ms) as total_hold_ms,
       count(*)::int as claims,
       max(ended_at) as last_claimed_at
     from holds
     group by holder_name
     order by sum(hold_ms) desc, max(hold_ms) desc, max(ended_at) desc
     limit $1`,
    [safeLimit],
  );

  return rows.map((row) => ({
    name: row.name,
    bestHoldMs: Number(row.best_hold_ms),
    totalHoldMs: Number(row.total_hold_ms),
    claims: Number(row.claims),
    lastClaimedAt: toIso(row.last_claimed_at) ?? new Date(0).toISOString(),
  }));
}

/** Simple per-process rate limit for public write routes. */
const hits = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(
  key: string,
  limit = 20,
  windowMs = 60_000,
): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}
