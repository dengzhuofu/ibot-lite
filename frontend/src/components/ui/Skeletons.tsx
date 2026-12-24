import { useUiStore } from '@/stores/ui';

export function AppShellSkeleton() {
  const theme = useUiStore((s) => s.theme);

  if (theme === 'retro-terminal') {
    return (
      <div
        id="ibot-retro-splash"
        role="status"
        aria-label="Loading"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black"
      >
        <div className="flex items-center gap-3">
          <span className="retro-dot" />
          <span className="retro-dot" />
          <span className="retro-dot" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-white dark:bg-gray-900">
      {/* Sidebar skeleton */}
      <aside className="hidden w-[240px] shrink-0 flex-col justify-between bg-[#f8f9fa] p-3.5 md:flex dark:bg-[#141416]">
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <div className="size-6 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.08]" />
              <div className="h-4 w-14 animate-pulse rounded-md bg-black/[0.07] dark:bg-white/[0.08]" />
            </div>
            <div className="size-6 animate-pulse rounded-lg bg-black/[0.05] dark:bg-white/[0.06]" />
          </div>

          <div className="space-y-1.5 pt-1">
            {[82, 64, 70, 76].map((w, i) => (
              <div key={i} className="flex items-center gap-2.5 px-2 py-1.5">
                <div className="size-4 animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.07]" />
                <div
                  className="h-3 animate-pulse rounded-md bg-black/[0.06] dark:bg-white/[0.07]"
                  style={{ width: `${w}px` }}
                />
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-3">
            <div className="h-2.5 w-12 animate-pulse rounded bg-black/[0.04] px-2 dark:bg-white/[0.05]" />
            {[150, 128, 165, 112, 140].map((w, i) => (
              <div
                key={i}
                className="mx-2 h-3 animate-pulse rounded-md bg-black/[0.05] dark:bg-white/[0.06]"
                style={{ width: `${w}px` }}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 px-2 py-1.5">
          <div className="size-7 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.08]" />
          <div className="h-3 w-24 animate-pulse rounded-md bg-black/[0.06] dark:bg-white/[0.07]" />
        </div>
      </aside>

      {/* Main content skeleton */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between px-5">
          <div className="h-4 w-36 animate-pulse rounded-md bg-black/[0.06] dark:bg-white/[0.07]" />
          <div className="h-7 w-24 animate-pulse rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
        </div>

        <div className="flex flex-1 flex-col items-center justify-center px-6">
          <div className="w-full max-w-2xl space-y-5">
            <div className="mx-auto flex items-center justify-center gap-3">
              <div className="size-8 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/[0.07]" />
              <div className="h-6 w-48 animate-pulse rounded-lg bg-black/[0.06] dark:bg-white/[0.07]" />
            </div>
            <div className="h-24 w-full animate-pulse rounded-3xl bg-black/[0.04] dark:bg-white/[0.05]" />
            <div className="flex justify-center gap-2">
              {[96, 112, 88].map((w, i) => (
                <div
                  key={i}
                  className="h-7 animate-pulse rounded-full bg-black/[0.04] dark:bg-white/[0.05]"
                  style={{ width: `${w}px` }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col justify-between rounded-2xl bg-black/[0.03] p-4 dark:bg-white/[0.03]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div className="size-9 shrink-0 animate-pulse rounded-xl bg-black/[0.06] dark:bg-white/[0.08]" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="h-3.5 w-28 animate-pulse rounded bg-black/[0.07] dark:bg-white/[0.09]" />
                <div className="h-2.5 w-16 animate-pulse rounded bg-black/[0.045] dark:bg-white/[0.06]" />
              </div>
            </div>
            <div className="h-5 w-9 shrink-0 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="h-2.5 w-full animate-pulse rounded bg-black/[0.045] dark:bg-white/[0.06]" />
            <div className="h-2.5 w-3/4 animate-pulse rounded bg-black/[0.045] dark:bg-white/[0.06]" />
          </div>
          <div className="mt-4 flex items-center justify-between">
            <div className="h-2.5 w-16 animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.05]" />
            <div className="h-2.5 w-10 animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.05]" />
          </div>
        </div>
      ))}
    </div>
  );
}
