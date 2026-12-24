import type { SemanticIconKind, SemanticTone } from './emojiStyle';

const TONE_CLASSES: Record<SemanticTone, string> = {
  positive: 'text-emerald-600 dark:text-emerald-400',
  negative: 'text-rose-600 dark:text-rose-400',
  warning: 'text-amber-600 dark:text-amber-400',
  info: 'text-blue-600 dark:text-blue-400',
  neutral: 'text-slate-500 dark:text-slate-400',
};

const DOT_CLASSES: Record<SemanticTone, string> = {
  positive: 'bg-emerald-500 dark:bg-emerald-400',
  negative: 'bg-rose-500 dark:bg-rose-400',
  warning: 'bg-amber-500 dark:bg-amber-400',
  info: 'bg-blue-500 dark:bg-blue-400',
  neutral: 'bg-slate-400 dark:bg-slate-500',
};

export const BADGE_TONE_CLASSES: Record<SemanticTone, string> = {
  positive: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  negative: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  info: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300',
};

/**
 * Minimal, restrained semantic indicator:
 * - Solid 6px status dots for states (check/cross/warning/info/dot) — avoids clunky hollow linear SVGs
 * - Crisp typographic arrows (↑ / ↓ / →) for trends
 */
export function SemanticIcon({
  kind,
  tone = 'neutral',
}: {
  kind: SemanticIconKind;
  tone?: SemanticTone;
  className?: string;
}) {
  const toneClass = TONE_CLASSES[tone] ?? TONE_CLASSES.neutral;
  const dotClass = DOT_CLASSES[tone] ?? DOT_CLASSES.neutral;

  if (kind === 'trend-up') {
    return (
      <span
        className={`inline-flex shrink-0 items-center text-[0.78rem] leading-none font-semibold ${toneClass}`}
        aria-hidden="true"
      >
        ↑
      </span>
    );
  }
  if (kind === 'trend-down') {
    return (
      <span
        className={`inline-flex shrink-0 items-center text-[0.78rem] leading-none font-semibold ${toneClass}`}
        aria-hidden="true"
      >
        ↓
      </span>
    );
  }
  if (kind === 'trend-flat') {
    return (
      <span
        className={`inline-flex shrink-0 items-center text-[0.78rem] leading-none font-medium ${toneClass}`}
        aria-hidden="true"
      >
        →
      </span>
    );
  }

  return (
    <span
      className={`inline-block size-1.5 shrink-0 rounded-full ${dotClass}`}
      aria-hidden="true"
    />
  );
}
