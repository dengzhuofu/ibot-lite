export type SemanticTone = 'positive' | 'negative' | 'warning' | 'neutral' | 'info';

export type SemanticIconKind =
  | 'trend-up'
  | 'trend-down'
  | 'trend-flat'
  | 'check'
  | 'cross'
  | 'warning'
  | 'info'
  | 'dot';

export interface SemanticEmojiSpec {
  icon: SemanticIconKind;
  tone: SemanticTone;
  keepInHeading?: boolean;
}

export type TextSegment =
  | { type: 'text'; text: string }
  | { type: 'icon'; icon: SemanticIconKind; tone: SemanticTone }
  | { type: 'keycap'; value: string };

export interface TableCellBadge {
  icon: SemanticIconKind;
  tone: SemanticTone;
  label: string;
}

function normalizeEmojiKey(raw: string): string {
  return raw.replace(/\uFE0F/g, '');
}

const SEMANTIC_EMOJI_MAP: Record<string, SemanticEmojiSpec> = {
  '📈': { icon: 'trend-up', tone: 'positive' },
  '⬆': { icon: 'trend-up', tone: 'positive' },
  '↗': { icon: 'trend-up', tone: 'positive' },
  '🔺': { icon: 'trend-up', tone: 'positive' },
  '🔼': { icon: 'trend-up', tone: 'positive' },
  '📉': { icon: 'trend-down', tone: 'negative' },
  '⬇': { icon: 'trend-down', tone: 'negative' },
  '↘': { icon: 'trend-down', tone: 'negative' },
  '🔻': { icon: 'trend-down', tone: 'negative' },
  '🔽': { icon: 'trend-down', tone: 'negative' },
  '➖': { icon: 'trend-flat', tone: 'neutral' },
  '➡': { icon: 'trend-flat', tone: 'neutral' },
  '↔': { icon: 'trend-flat', tone: 'neutral' },
  '🟰': { icon: 'trend-flat', tone: 'neutral' },
  '✅': { icon: 'check', tone: 'positive', keepInHeading: true },
  '☑': { icon: 'check', tone: 'positive', keepInHeading: true },
  '✔': { icon: 'check', tone: 'positive', keepInHeading: true },
  '❌': { icon: 'cross', tone: 'negative', keepInHeading: true },
  '✖': { icon: 'cross', tone: 'negative', keepInHeading: true },
  '❎': { icon: 'cross', tone: 'negative', keepInHeading: true },
  '🚫': { icon: 'cross', tone: 'negative', keepInHeading: true },
  '⛔': { icon: 'cross', tone: 'negative', keepInHeading: true },
  '⚠': { icon: 'warning', tone: 'warning', keepInHeading: true },
  '❗': { icon: 'warning', tone: 'warning', keepInHeading: true },
  '‼': { icon: 'warning', tone: 'warning', keepInHeading: true },
  '❕': { icon: 'warning', tone: 'warning' },
  '🚨': { icon: 'warning', tone: 'negative', keepInHeading: true },
  'ℹ': { icon: 'info', tone: 'info' },
  '🟢': { icon: 'dot', tone: 'positive' },
  '🟩': { icon: 'dot', tone: 'positive' },
  '🔴': { icon: 'dot', tone: 'negative' },
  '🟥': { icon: 'dot', tone: 'negative' },
  '🟡': { icon: 'dot', tone: 'warning' },
  '🟠': { icon: 'dot', tone: 'warning' },
  '🟨': { icon: 'dot', tone: 'warning' },
  '🟧': { icon: 'dot', tone: 'warning' },
  '🔵': { icon: 'dot', tone: 'info' },
  '🟦': { icon: 'dot', tone: 'info' },
  '🟣': { icon: 'dot', tone: 'info' },
  '⚪': { icon: 'dot', tone: 'neutral' },
  '⚫': { icon: 'dot', tone: 'neutral' },
  '⬜': { icon: 'dot', tone: 'neutral' },
  '⬛': { icon: 'dot', tone: 'neutral' },
  '🔘': { icon: 'dot', tone: 'neutral' },
  '🔹': { icon: 'dot', tone: 'neutral' },
  '🔸': { icon: 'dot', tone: 'neutral' },
  '🔷': { icon: 'dot', tone: 'info' },
  '🔶': { icon: 'dot', tone: 'warning' },
  '▪': { icon: 'dot', tone: 'neutral' },
  '▫': { icon: 'dot', tone: 'neutral' },
  '◾': { icon: 'dot', tone: 'neutral' },
  '◽': { icon: 'dot', tone: 'neutral' },
};

const DECORATIVE_EMOJIS = new Set([
  '📌', '📍', '👉', '👇', '👆', '👈', '☝',
  '📥', '📤', '📊', '📋', '📝', '📄', '📃', '📑', '🧾',
  '📁', '📂', '🗂', '📎', '🔗', '🗞', '📰', '📚', '📖',
  '📓', '📒', '📕', '📗', '📘', '📙',
  '💡', '🎯', '🔍', '🔎', '✨', '🚀', '🔥', '⚡', '🌟', '⭐',
  '🌠', '🎉', '🎊', '💯', '🏆', '🥇', '🥈', '🥉', '🎖', '🏅',
  '🎁', '🎈', '💠',
  '💰', '💵', '💴', '💶', '💷', '💸', '💳', '💹', '📦', '🛒',
  '🏭', '🏢', '💼', '🌐', '🌍', '🌎', '🌏', '🧭', '🗺', '🏷', '🔖',
  '📅', '📆', '🗓', '⏰', '⏱', '⏲', '🕒', '⏳', '⌛',
  '🔒', '🔓', '🔑', '🛡', '⚙', '🛠', '🔧', '🔨', '🔩', '🧩',
  '🧪', '🔬', '📐', '📏', '🎨',
  '🤖', '🧠', '💬', '🗨', '🗯', '📣', '📢', '🔔', '🔕', '👀',
  '🙌', '👏', '👍', '🤝', '💪', '✍', '🙋', '💁',
  '❤', '🧡', '💛', '💚', '💙', '💜',
]);

const KEYCAP_MAP: Record<string, string> = {
  '0️⃣': '0', '1️⃣': '1', '2️⃣': '2', '3️⃣': '3', '4️⃣': '4',
  '5️⃣': '5', '6️⃣': '6', '7️⃣': '7', '8️⃣': '8', '9️⃣': '9',
  '0⃣': '0', '1⃣': '1', '2⃣': '2', '3⃣': '3', '4⃣': '4',
  '5⃣': '5', '6⃣': '6', '7⃣': '7', '8⃣': '8', '9⃣': '9',
  '🔟': '10',
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ALL_TOKEN_KEYS = Array.from(
  new Set([
    ...Object.keys(KEYCAP_MAP),
    ...Object.keys(SEMANTIC_EMOJI_MAP),
    ...Array.from(DECORATIVE_EMOJIS),
  ])
).sort((a, b) => b.length - a.length);

const KNOWN_EMOJI_PATTERN = ALL_TOKEN_KEYS.map((key) => {
  if (key.includes('\u20E3') || key === '🔟') {
    return escapeRegExp(key);
  }
  return `${escapeRegExp(key)}\uFE0F?`;
}).join('|');

const ANY_PICTOGRAPH_PATTERN =
  '(?![©®™])\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*';

const KNOWN_EMOJI_RE = new RegExp(`(${KNOWN_EMOJI_PATTERN})`, 'gu');
const HEADING_EMOJI_RE = new RegExp(`(${KNOWN_EMOJI_PATTERN}|${ANY_PICTOGRAPH_PATTERN})`, 'gu');
const SINGLE_LEADING_EMOJI_RE = new RegExp(`^\\s*(${KNOWN_EMOJI_PATTERN})\\s*`, 'u');

export function lookupSemanticEmoji(raw: string): SemanticEmojiSpec | null {
  return SEMANTIC_EMOJI_MAP[normalizeEmojiKey(raw)] ?? null;
}

export function lookupKeycapValue(raw: string): string | null {
  return KEYCAP_MAP[raw] ?? KEYCAP_MAP[normalizeEmojiKey(raw)] ?? null;
}

export function isDecorativeEmoji(raw: string): boolean {
  return DECORATIVE_EMOJIS.has(normalizeEmojiKey(raw));
}

export function segmentAssistantText(
  raw: string,
  options: { inHeading?: boolean; preserveIfEmpty?: boolean } = {}
): TextSegment[] {
  if (!raw) return [];
  const { inHeading = false, preserveIfEmpty = true } = options;
  const segments: TextSegment[] = [];
  let lastIndex = 0;
  let strippedLeading = false;

  const activeRe = inHeading ? HEADING_EMOJI_RE : KNOWN_EMOJI_RE;
  activeRe.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = activeRe.exec(raw)) !== null) {
    const emoji = match[0];
    const start = match.index;
    const end = start + emoji.length;

    const keycap = lookupKeycapValue(emoji);
    const semantic = lookupSemanticEmoji(emoji);
    const decorative = isDecorativeEmoji(emoji);

    const shouldStrip = inHeading
      ? !keycap
      : !keycap && !semantic && decorative;

    if (start > lastIndex) {
      segments.push({ type: 'text', text: raw.slice(lastIndex, start) });
    }

    if (keycap) {
      segments.push({ type: 'keycap', value: keycap });
      lastIndex = end;
      if (raw[lastIndex] === ' ') lastIndex += 1;
      continue;
    }

    if (!shouldStrip && semantic) {
      segments.push({ type: 'icon', icon: semantic.icon, tone: semantic.tone });
      lastIndex = end;
      if (raw[lastIndex] === ' ') lastIndex += 1;
      continue;
    }

    lastIndex = end;
    const prevChar = start > 0 ? raw[start - 1] : '';
    const atBoundary = start === 0 || /\s/.test(prevChar);
    if (atBoundary) {
      while (raw[lastIndex] === ' ') lastIndex += 1;
      strippedLeading = true;
    } else if (raw[lastIndex] === ' ' && raw[start - 1] === ' ') {
      lastIndex += 1;
    }
  }

  if (lastIndex < raw.length) {
    segments.push({ type: 'text', text: raw.slice(lastIndex) });
  }

  const merged: TextSegment[] = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (seg.type === 'text' && prev?.type === 'text') {
      prev.text += seg.text;
    } else if (seg.type !== 'text' || seg.text.length > 0) {
      merged.push(seg);
    }
  }

  if (merged.length === 0 && strippedLeading && preserveIfEmpty && raw.trim().length > 0) {
    return [{ type: 'text', text: raw }];
  }
  return merged;
}

export function extractTableCellBadgeFromText(raw: string): TableCellBadge | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.includes('\n')) return null;

  const match = SINGLE_LEADING_EMOJI_RE.exec(trimmed);
  if (!match) return null;

  const emoji = match[1];
  const spec = lookupSemanticEmoji(emoji);
  if (!spec) return null;

  const normalized = normalizeEmojiKey(emoji);
  if (['🔹', '🔸', '🔷', '🔶', '▪', '▫', '◾', '◽'].includes(normalized)) {
    return null;
  }

  const remainder = trimmed.slice(match[0].length).trim();
  if (!remainder || remainder.length > 18) return null;

  KNOWN_EMOJI_RE.lastIndex = 0;
  if (KNOWN_EMOJI_RE.test(remainder)) return null;

  return {
    icon: spec.icon,
    tone: spec.tone,
    label: remainder,
  };
}
