import { sql } from "./db";

const MAX_NAME_LEN = 32;

type ClaimRow = {
  holder_name: string | null;
  claimed_at: string | Date | null;
  expires_at: string | Date | null;
  is_permanent: boolean | null;
};

export type ClaimSnapshot = {
  status: "unclaimed" | "claimed";
  holder: string | null;
  claimedAt: string | null;
  expiresAt: string | null;
  remainingMs: number;
  permanent: boolean;
};

export type LeaderboardEntry = {
  name: string;
  bestHoldMs: number;
  totalHoldMs: number;
  claims: number;
  lastClaimedAt: string;
  forever: boolean;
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

/** Clean a claim name. Returns null when empty / invalid — callers must require a name. */
export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LEN);
  return cleaned.length > 0 ? cleaned : null;
}

function namesMatch(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

async function readState(): Promise<ClaimRow> {
  const rows = await sql<ClaimRow>(
    `select holder_name, claimed_at, expires_at, is_permanent
     from claim_state where id = 1`,
  );
  return (
    rows[0] ?? {
      holder_name: null,
      claimed_at: null,
      expires_at: null,
      is_permanent: false,
    }
  );
}

async function recordHold(
  row: ClaimRow,
  endedAtMs: number,
  { permanent }: { permanent: boolean },
): Promise<void> {
  const claimedMs = toMs(row.claimed_at);
  if (!row.holder_name || claimedMs == null) return;
  const raw = Math.max(1, endedAtMs - claimedMs);
  // Cap historical timed holds; forever reigns keep full elapsed time.
  const holdMs = permanent ? raw : Math.min(10_000, raw);
  await sql(
    `insert into holds (holder_name, hold_ms, claimed_at, ended_at)
     values ($1, $2, $3::timestamptz, to_timestamp($4 / 1000.0))`,
    [row.holder_name, holdMs, toIso(row.claimed_at), endedAtMs],
  );
}

function snapshotFromRow(row: ClaimRow, now: number): ClaimSnapshot | null {
  if (!row.holder_name) return null;

  if (row.is_permanent) {
    const claimedMs = toMs(row.claimed_at) ?? now;
    return {
      status: "claimed",
      holder: row.holder_name,
      claimedAt: toIso(row.claimed_at),
      expiresAt: null,
      remainingMs: Math.max(0, now - claimedMs),
      permanent: true,
    };
  }

  const expiresMs = toMs(row.expires_at);
  if (expiresMs != null && expiresMs > now) {
    return {
      status: "claimed",
      holder: row.holder_name,
      claimedAt: toIso(row.claimed_at),
      expiresAt: toIso(row.expires_at),
      remainingMs: expiresMs - now,
      permanent: false,
    };
  }

  return null;
}

/** Finalize expired timed claims; permanent claims stay until stolen. */
export async function getSnapshot(now = Date.now()): Promise<ClaimSnapshot> {
  const row = await readState();

  if (row.holder_name && row.is_permanent) {
    return (
      snapshotFromRow(row, now) ?? {
        status: "unclaimed",
        holder: null,
        claimedAt: null,
        expiresAt: null,
        remainingMs: 0,
        permanent: false,
      }
    );
  }

  const expiresMs = toMs(row.expires_at);
  if (row.holder_name && expiresMs != null && expiresMs <= now) {
    await recordHold(row, expiresMs, { permanent: false });
    await sql(
      `update claim_state
       set holder_name = null,
           claimed_at = null,
           expires_at = null,
           is_permanent = false
       where id = 1`,
    );
    return {
      status: "unclaimed",
      holder: null,
      claimedAt: null,
      expiresAt: null,
      remainingMs: 0,
      permanent: false,
    };
  }

  const live = snapshotFromRow(row, now);
  if (live) return live;

  return {
    status: "unclaimed",
    holder: null,
    claimedAt: null,
    expiresAt: null,
    remainingMs: 0,
    permanent: false,
  };
}

/**
 * Claim absolute nothing forever under a name.
 * If someone else already owns it forever, this steals the void:
 * previous reign is written to holds, new owner becomes permanent.
 */
export async function claimNothing(
  rawName: unknown,
  now = Date.now(),
): Promise<
  | { ok: true; snapshot: ClaimSnapshot; stoleFrom: string | null }
  | { ok: false; reason: string; snapshot: ClaimSnapshot }
> {
  const name = sanitizeName(rawName);
  if (!name) {
    return {
      ok: false,
      reason: "name_required",
      snapshot: await getSnapshot(now),
    };
  }

  // Expire any timed hold first, then read the live row for CAS.
  await getSnapshot(now);
  const row = await readState();

  if (
    row.holder_name &&
    row.is_permanent &&
    namesMatch(row.holder_name, name)
  ) {
    const snapshot = snapshotFromRow(row, now)!;
    return {
      ok: false,
      reason: "already_yours",
      snapshot,
    };
  }

  const claimedAt = new Date(now).toISOString();
  const prevClaimedAt = toIso(row.claimed_at);
  const updated = await sql<ClaimRow>(
    `update claim_state
     set holder_name = $1,
         claimed_at = $2::timestamptz,
         expires_at = null,
         is_permanent = true
     where id = 1
       and (
         (holder_name is null and claimed_at is null)
         or ($3::timestamptz is null and claimed_at is null)
         or claimed_at is not distinct from $3::timestamptz
       )
     returning holder_name, claimed_at, expires_at, is_permanent`,
    [name, claimedAt, prevClaimedAt],
  );

  if (updated.length === 0) {
    const snapshot = await getSnapshot(now);
    return { ok: false, reason: "claim_conflict", snapshot };
  }

  if (row.holder_name) {
    await recordHold(row, now, { permanent: Boolean(row.is_permanent) });
  }

  return {
    ok: true,
    stoleFrom:
      row.holder_name && !namesMatch(row.holder_name, name)
        ? row.holder_name
        : null,
    snapshot: {
      status: "claimed",
      holder: name,
      claimedAt,
      expiresAt: null,
      remainingMs: 0,
      permanent: true,
    },
  };
}

export async function getLeaderboard(limit = 12): Promise<LeaderboardEntry[]> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const now = Date.now();
  const snapshot = await getSnapshot(now);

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

  const historical: LeaderboardEntry[] = rows.map((row) => ({
    name: row.name,
    bestHoldMs: Number(row.best_hold_ms),
    totalHoldMs: Number(row.total_hold_ms),
    claims: Number(row.claims),
    lastClaimedAt: toIso(row.last_claimed_at) ?? new Date(0).toISOString(),
    forever: false,
  }));

  if (snapshot.permanent && snapshot.holder && snapshot.claimedAt) {
    const foreverMs = Math.max(
      1,
      now - new Date(snapshot.claimedAt).getTime(),
    );
    const foreverEntry: LeaderboardEntry = {
      name: snapshot.holder,
      bestHoldMs: foreverMs,
      totalHoldMs: foreverMs,
      claims: 1,
      lastClaimedAt: snapshot.claimedAt,
      forever: true,
    };
    const rest = historical.filter(
      (entry) => !namesMatch(entry.name, snapshot.holder!),
    );
    return [foreverEntry, ...rest].slice(0, safeLimit);
  }

  return historical;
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
