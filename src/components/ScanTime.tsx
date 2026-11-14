import { useEffect, useState } from 'react';
import { relativeTime } from '../lib/utils';

export function ScanTime({ scannedAt }: { scannedAt: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(tick => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span>{relativeTime(scannedAt)}</span>;
}
