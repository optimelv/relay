import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));
export const cx = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

export const count = (value: number, noun: string, plural = `${noun}s`) =>
  `${new Intl.NumberFormat('en').format(value)} ${value === 1 ? noun : plural}`;

export const sourceLabel = (source?: string) => source?.replace(/^https:\/\/github\.com\//, '') || 'Local source';

export const relativeTime = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return 'scanned just now';
  if (minutes < 60) return `scanned ${minutes}m ago`;
  return `scanned ${Math.round(minutes / 60)}h ago`;
};
