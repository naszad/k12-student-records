import React from 'react';
import { X } from 'lucide-react';

const AVATAR_PALETTE: Array<{ bg: string; text: string; border: string }> = [
  { bg: 'bg-blue-100', text: 'text-blue-700', border: 'border-blue-200' },
  { bg: 'bg-emerald-100', text: 'text-emerald-700', border: 'border-emerald-200' },
  { bg: 'bg-indigo-100', text: 'text-indigo-700', border: 'border-indigo-200' },
  { bg: 'bg-amber-100', text: 'text-amber-800', border: 'border-amber-200' },
  { bg: 'bg-rose-100', text: 'text-rose-700', border: 'border-rose-200' },
  { bg: 'bg-cyan-100', text: 'text-cyan-800', border: 'border-cyan-200' },
  { bg: 'bg-teal-100', text: 'text-teal-800', border: 'border-teal-200' },
  { bg: 'bg-sky-100', text: 'text-sky-800', border: 'border-sky-200' },
  { bg: 'bg-orange-100', text: 'text-orange-800', border: 'border-orange-200' },
  { bg: 'bg-violet-100', text: 'text-violet-700', border: 'border-violet-200' },
];

export function stringToColor(seed: string): {
  bg: string;
  text: string;
  border: string;
} {
  const input = (seed || 'student').trim();
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = input.charCodeAt(i) + ((hash << 5) - hash);
    hash |= 0;
  }
  const index = Math.abs(hash) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[index];
}

function extractInitials(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return '?';
  if (clean.includes(',')) {
    const [lastPart, firstPart] = clean.split(',').map((s) => s.trim());
    const first = firstPart?.[0] ?? '';
    const last = lastPart?.[0] ?? '';
    return `${first}${last}`.toUpperCase() || clean.slice(0, 2).toUpperCase();
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function StudentAvatar({
  name,
  size = 'md',
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const palette = stringToColor(name);
  const initials = extractInitials(name);

  const sizeClass =
    size === 'sm'
      ? 'h-8 w-8 text-xs'
      : size === 'lg'
        ? 'h-16 w-16 text-xl'
        : 'h-10 w-10 text-sm';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full border font-semibold tracking-tight ${sizeClass} ${palette.bg} ${palette.text} ${palette.border}`}
    >
      {initials}
    </span>
  );
}

const GRADE_COLOR_MAP: Record<string, string> = {
  'A+': 'bg-green-100 text-green-800 border-green-200',
  A: 'bg-green-100 text-green-800 border-green-200',
  'A-': 'bg-green-100 text-green-800 border-green-200',
  'B+': 'bg-green-100 text-green-800 border-green-200',
  B: 'bg-green-100 text-green-800 border-green-200',
  'B-': 'bg-green-100 text-green-800 border-green-200',
  'C+': 'bg-yellow-100 text-yellow-800 border-yellow-200',
  C: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  'C-': 'bg-yellow-100 text-yellow-800 border-yellow-200',
  'D+': 'bg-orange-100 text-orange-800 border-orange-200',
  D: 'bg-orange-100 text-orange-800 border-orange-200',
  'D-': 'bg-orange-100 text-orange-800 border-orange-200',
  F: 'bg-red-100 text-red-800 border-red-200',
  I: 'bg-amber-50 text-amber-800 border-amber-200',
  INC: 'bg-amber-50 text-amber-800 border-amber-200',
  INCOMPLETE: 'bg-amber-50 text-amber-800 border-amber-200',
};

function colorForScore(score: number): string {
  if (score >= 80) return 'bg-green-100 text-green-800 border-green-200';
  if (score >= 70) return 'bg-yellow-100 text-yellow-800 border-yellow-200';
  if (score >= 60) return 'bg-orange-100 text-orange-800 border-orange-200';
  return 'bg-red-100 text-red-800 border-red-200';
}

export function GradeLetter({
  letter,
  score,
}: {
  letter: string | null | undefined;
  score?: number | null;
}) {
  const normalized = letter ? letter.trim().toUpperCase() : '';
  const hasScore = typeof score === 'number' && !Number.isNaN(score);

  if (!normalized && !hasScore) {
    return <span className="text-gray-400">—</span>;
  }

  const display = normalized || `${score!.toFixed(1)}%`;
  const colorClass = normalized
    ? (GRADE_COLOR_MAP[normalized] ??
      'bg-gray-100 text-gray-700 border-gray-200')
    : colorForScore(score!);

  const title =
    normalized && hasScore
      ? `${normalized} (${score!.toFixed(1)}%)`
      : normalized || undefined;

  return (
    <span
      title={title}
      className={`inline-flex min-w-[2.25rem] items-center justify-center rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums ${colorClass}`}
    >
      {display}
    </span>
  );
}

export function RiskBadge({
  tier,
  flagged,
}: {
  tier: string | null | undefined;
  flagged?: boolean;
}) {
  const normalized = (tier || '').trim().toLowerCase();

  let badgeClass = 'bg-gray-100 text-gray-700 border-gray-200';
  let dotClass = 'bg-gray-400';
  let label = tier?.trim() || 'Unscored';

  const isHigh =
    flagged === true ||
    normalized.includes('high') ||
    normalized.includes('critical') ||
    normalized.includes('flag') ||
    normalized.includes('at-risk') ||
    normalized.includes('at risk');

  const isModerate =
    !isHigh &&
    (normalized.includes('mod') ||
      normalized.includes('med') ||
      normalized.includes('watch') ||
      normalized.includes('elevated'));

  const isLow =
    !isHigh &&
    !isModerate &&
    (flagged === false ||
      normalized.includes('low') ||
      normalized.includes('track') ||
      normalized.includes('not flagged') ||
      normalized.includes('safe'));

  if (isHigh) {
    badgeClass = 'bg-red-100 text-red-800 border-red-200';
    dotClass = 'bg-red-500';
    label = tier?.trim() || 'Flagged';
  } else if (isModerate) {
    badgeClass = 'bg-amber-100 text-amber-800 border-amber-200';
    dotClass = 'bg-amber-500';
    label = tier?.trim() || 'Watch';
  } else if (isLow) {
    badgeClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
    dotClass = 'bg-emerald-500';
    label = tier?.trim() || 'On-Track';
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
      {label}
    </span>
  );
}

export function FilterPill({
  label,
  value,
  onRemove,
}: {
  label: string;
  value: string;
  onRemove?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-100 px-2.5 py-1 text-xs text-gray-800">
      <span className="font-medium text-gray-500">{label}:</span>
      <span className="font-semibold text-gray-900">{value}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label} filter`}
          className="ml-0.5 inline-flex items-center justify-center rounded-full p-0.5 text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}
