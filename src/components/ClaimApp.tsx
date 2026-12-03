"use client";

import { useEffect, useState } from "react";

type Snapshot = {
  status: "unclaimed" | "claimed";
  holder: string | null;
  claimedAt: string | null;
  expiresAt: string | null;
  remainingMs: number;
  permanent: boolean;
};

type LeaderboardEntry = {
  name: string;
  bestHoldMs: number;
  totalHoldMs: number;
  claims: number;
  lastClaimedAt: string;
  forever?: boolean;
};

type ApiPayload = {
  snapshot: Snapshot;
  leaderboard: LeaderboardEntry[];
  ok?: boolean;
  reason?: string;
};

function formatHold(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60);
    const secs = (totalSec % 60).toFixed(1);
    return `${mins}m ${secs}s`;
  }
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${hours}h ${mins}m`;
}

function foreverSince(claimedAt: string | null, now: number): string {
  if (!claimedAt || now <= 0) return "för alltid";
  return formatHold(Math.max(0, now - new Date(claimedAt).getTime()));
}

export default function ClaimApp() {
  const [snapshot, setSnapshot] = useState<Snapshot>({
    status: "unclaimed",
    holder: null,
    claimedAt: null,
    expiresAt: null,
    remainingMs: 0,
    permanent: false,
  });
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [name, setName] = useState("Carlos");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusKey, setStatusKey] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    let cancelled = false;

    async function load() {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as ApiPayload;
        if (cancelled) return;
        setSnapshot(data.snapshot);
        setLeaderboard(data.leaderboard);
        setStatusKey((k) => k + 1);
      } catch {
        /* local preview may briefly fail during HMR */
      }
    }

    void load();
    const poll = setInterval(() => void load(), 2000);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (snapshot.status !== "claimed" || !snapshot.permanent) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [snapshot.status, snapshot.permanent, snapshot.claimedAt]);

  async function onClaim() {
    if (busy || snapshot.status === "claimed") return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as ApiPayload;
      setSnapshot(data.snapshot);
      setLeaderboard(data.leaderboard);
      setStatusKey((k) => k + 1);
      if (
        !data.ok &&
        (data.reason === "already_claimed" || data.reason === "forever_claimed")
      ) {
        setError(
          data.snapshot.permanent
            ? `${data.snapshot.holder ?? "Någon"} äger redan ingenting — för alltid.`
            : "Någon annan äger redan ingenting.",
        );
      } else if (!data.ok && data.reason === "rate_limited") {
        setError("För många försök. Vänta lite.");
      }
    } catch {
      setError("Kunde inte claima just nu.");
    } finally {
      setBusy(false);
    }
  }

  const claimed = snapshot.status === "claimed";
  const forever = claimed && snapshot.permanent;
  const holderLabel = claimed
    ? forever
      ? `Claimed forever by ${snapshot.holder ?? "Carlos"}`
      : `Claimed by ${snapshot.holder ?? "Carlos"}`
    : "Unclaimed";

  return (
    <main className="void-stage">
      <div className="void-content mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-6 pb-16 pt-10 sm:px-10">
        <header className="mb-auto">
          <p className="font-[family-name:var(--font-jetbrains)] text-[11px] uppercase tracking-[0.35em] text-[var(--ash)]">
            äg absolut ingenting
          </p>
        </header>

        <section className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <h1 className="brand-drift font-[family-name:var(--font-syne)] text-[clamp(3.4rem,14vw,7.5rem)] font-extrabold leading-[0.85] tracking-[-0.04em] text-[var(--bone)]">
            unclaimed
          </h1>

          <p
            key={statusKey}
            className="status-swap mt-8 font-[family-name:var(--font-syne)] text-[clamp(1.35rem,4vw,2rem)] font-medium tracking-[-0.02em] text-[var(--ash)]"
            aria-live="polite"
          >
            <span className={claimed ? "text-[var(--signal)]" : undefined}>
              {holderLabel}
            </span>
          </p>

          {forever ? (
            <p className="mt-6 max-w-md text-sm leading-relaxed text-[var(--ash)]">
              Tomheten har en ägare.{" "}
              <span className="text-[var(--bone)]">
                {foreverSince(snapshot.claimedAt, now)}
              </span>{" "}
              av absolut ingenting — och det tar aldrig slut.
            </p>
          ) : claimed ? (
            <p className="mt-5 max-w-md text-sm leading-relaxed text-[var(--ash)]">
              Någon håller tomheten just nu.
            </p>
          ) : (
            <p className="mt-5 max-w-md text-sm leading-relaxed text-[var(--ash)]">
              Skriv ditt namn. Tryck CLAIM. Äg tomheten — för alltid. En ägare.
              Globalt. Ingen retur.
            </p>
          )}

          <div className="mt-12 flex w-full max-w-sm flex-col items-center gap-4">
            <label className="sr-only" htmlFor="claimer-name">
              Namn
            </label>
            <input
              id="claimer-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={32}
              disabled={claimed || busy}
              className="w-full border border-[var(--line)] bg-transparent px-4 py-3 text-center text-sm tracking-wide text-[var(--bone)] outline-none transition placeholder:text-[var(--ash)] focus:border-[var(--signal-dim)] disabled:opacity-40"
              placeholder="Carlos"
              autoComplete="nickname"
            />

            <button
              type="button"
              onClick={() => void onClaim()}
              disabled={claimed || busy}
              className={`claim-pulse w-full border border-[var(--signal)] bg-[var(--signal)] px-8 py-5 font-[family-name:var(--font-syne)] text-2xl font-bold tracking-[0.18em] text-[var(--void)] transition enabled:hover:brightness-110 enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:border-[var(--line)] disabled:bg-transparent disabled:text-[var(--ash)] disabled:shadow-none disabled:opacity-60`}
            >
              CLAIM
            </button>

            {error ? (
              <p className="text-xs text-[var(--signal)]" role="status">
                {error}
              </p>
            ) : null}
          </div>
        </section>

        <section className="mt-8 border-t border-[var(--line)] pt-10">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <h2 className="font-[family-name:var(--font-syne)] text-xl font-bold tracking-[-0.02em] text-[var(--bone)]">
                Längst i tomheten
              </h2>
              <p className="mt-1 text-xs text-[var(--ash)]">
                Forever-ägaren först — sedan historiska void-timmar.
              </p>
            </div>
            <span className="hidden text-[10px] uppercase tracking-[0.25em] text-[var(--ash)] sm:inline">
              void hours
            </span>
          </div>

          {leaderboard.length === 0 ? (
            <p className="text-sm text-[var(--ash)]">
              Ingen har claimat ännu. Tomheten väntar.
            </p>
          ) : (
            <ol className="space-y-0">
              {leaderboard.map((entry, index) => (
                <li
                  key={`${entry.name}-${entry.forever ? "forever" : "hist"}`}
                  className="grid grid-cols-[2rem_1fr_auto] items-baseline gap-3 border-b border-[var(--line)] py-3 text-sm"
                >
                  <span className="text-[var(--ash)] tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 text-left">
                    <p className="truncate font-[family-name:var(--font-syne)] text-base font-medium text-[var(--bone)]">
                      {entry.name}
                      {entry.forever ? (
                        <span className="ml-2 text-[10px] uppercase tracking-[0.2em] text-[var(--signal)]">
                          forever
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--ash)]">
                      {entry.forever
                        ? "äger absolut ingenting"
                        : `${entry.claims} claim${entry.claims === 1 ? "" : "s"} · bäst ${formatHold(entry.bestHoldMs)}`}
                    </p>
                  </div>
                  <span className="tabular-nums text-[var(--signal)]">
                    {entry.forever ? "∞" : formatHold(entry.totalHoldMs)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </main>
  );
}
