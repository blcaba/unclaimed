import { Suspense } from "react";
import ClaimApp from "@/components/ClaimApp";

function ClaimFallback() {
  return (
    <main className="void-stage">
      <div className="void-content mx-auto flex min-h-dvh w-full max-w-3xl flex-col items-center justify-center px-6 text-center">
        <h1 className="font-[family-name:var(--font-syne)] text-[clamp(3.4rem,14vw,7.5rem)] font-extrabold leading-[0.85] tracking-[-0.04em] text-[var(--bone)]">
          unclaimed
        </h1>
        <p className="mt-8 text-[var(--ash)]">Loading the void…</p>
      </div>
    </main>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<ClaimFallback />}>
      <ClaimApp />
    </Suspense>
  );
}
