import { useMemo } from 'react';
import { useLogStore } from '../../state/logStore';
import { useViewStore } from '../../state/viewStore';
import { fmtNumber } from '../../i18n/format';
import { defaultMasks, liveMasks } from '../sectionRms';
import { computeNightPerformance, type NightPerformance } from './nightPerformance';

/**
 * The open log's night performance, live with every section's exclusions and
 * the px / arc-sec toggle. Null with no log, or when no section counts.
 */
export function useNightPerformance(): NightPerformance | null {
  const log = useLogStore((s) => s.log);
  const exclusions = useViewStore((s) => s.exclusions);
  const arcsec = useViewStore((s) => s.scaleMode === 'ARCSEC');
  const defaults = useMemo(() => (log ? defaultMasks(log.sessions) : []), [log]);
  return useMemo(
    () => (log ? computeNightPerformance(log, liveMasks(log.sessions, exclusions, defaults), arcsec) : null),
    [log, exclusions, defaults, arcsec],
  );
}

/** "0.79″" in arc-sec, "0.79 px" in pixels — as the section list writes RMS. */
export function useRmsFormat(): (v: number) => string {
  const arcsec = useViewStore((s) => s.scaleMode === 'ARCSEC');
  return (v) => (arcsec ? `${fmtNumber(v, 2)}″` : `${fmtNumber(v, 2)} px`);
}

/** ↗ / ↘ / → for a trend slope per hour; text presentation, so no emoji arrow. */
export function trendArrow(slopePerHour: number): string {
  if (Math.abs(slopePerHour) < 0.02) return '→';
  return slopePerHour > 0 ? '↗︎' : '↘︎';
}

/** A trend slope with its sign: "+0.07″", "−0.12 px". */
export function signed(fmt: (v: number) => string, v: number): string {
  return `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
}
