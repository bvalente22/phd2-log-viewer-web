import type { Calibration, CalibrationEntry } from './types';

/**
 * Calibration geometry shared by the Calibration stats panel and Night health.
 *
 * PHD2's calibration *header* doesn't store xRate/yRate/xAngle/yAngle — the
 * whole point of running calibration is to determine those values, which then
 * appear later in the guiding session's mount header. We therefore compute the
 * rates and angles directly from the entries, replicating the geometry the
 * desktop app uses to draw the calibration plot's RA/Dec axis lines (see
 * LogViewFrame.cpp:1422-1437):
 *
 *   - The RA axis runs from the first West step (step 0, at the origin) to
 *     the last West step. Its angle in the camera frame is atan2(dy, dx).
 *   - Likewise for Dec using North steps.
 *   - The rate (px/sec) is the distance divided by total pulse time, where
 *     each step is the "Calibration Step = N ms" value parsed from the
 *     header. If we can't find the step duration we fall back to per-step
 *     pixel speed (px/step) so the field still surfaces something useful.
 */
export interface AxisFit {
  rate: number;       // pixels per second (or per step if no duration)
  unit: string;       // "px/s" when we have step ms, otherwise "px/step"
  angle: number;      // radians, atan2(dy, dx) of the net displacement
  pulses: number;     // total step count covered
  distance: number;   // net pixel distance from first to last
}

/** Numeric value following a literal key like ", xRate = " in a raw header line. */
export const pullAfter = (line: string, key: string): number | null => {
  const i = line.indexOf(key);
  if (i < 0) return null;
  const v = parseFloat(line.slice(i + key.length));
  return Number.isFinite(v) ? v : null;
};

/** "Calibration Step = 450 ms" from the calibration header, or null. */
export const calibrationStepMs = (cal: Calibration): number | null => {
  const line = cal.hdr.find((l) => l.includes('Calibration Step = ')) ?? '';
  return pullAfter(line, 'Calibration Step = ');
};

export const fitAxis = (
  entries: CalibrationEntry[],
  dir: CalibrationEntry['direction'],
  stepMs: number | null,
): AxisFit | null => {
  let first: CalibrationEntry | null = null;
  let last: CalibrationEntry | null = null;
  for (const e of entries) {
    if (e.direction === dir) {
      if (!first) first = e;
      last = e;
    }
  }
  if (!first || !last || first === last) return null;
  const ddx = last.dx - first.dx;
  const ddy = last.dy - first.dy;
  const distance = Math.hypot(ddx, ddy);
  const pulses = last.step - first.step;
  if (pulses <= 0) return null;
  const angle = Math.atan2(ddy, ddx);
  if (stepMs && stepMs > 0) {
    const totalSec = (pulses * stepMs) / 1000;
    return { rate: distance / totalSec, unit: 'px/s', angle, pulses, distance };
  }
  return { rate: distance / pulses, unit: 'px/step', angle, pulses, distance };
};

/**
 * Orthogonality error: how far off-perpendicular the two computed axes are.
 * Ideal mount geometry has yAngle - xAngle = ±90°; we report the deviation
 * from 90° (always returning a value in (-π/2, π/2]).
 */
export const orthogonalityError = (xAngle: number, yAngle: number): number => {
  let diff = yAngle - xAngle;
  // Wrap into (-pi, pi] then collapse to a 90° comparison regardless of
  // direction sign so a -90° and a +90° both read as "perfectly orthogonal".
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff <= -Math.PI) diff += 2 * Math.PI;
  const absDiff = Math.abs(diff);
  return absDiff - Math.PI / 2;
};

/** |orthogonality error| of a calibration in degrees, or null when an axis can't be fitted. */
export const calibrationOrthoDeg = (cal: Calibration): number | null => {
  const stepMs = calibrationStepMs(cal);
  const x = fitAxis(cal.entries, 'WEST', stepMs);
  const y = fitAxis(cal.entries, 'NORTH', stepMs);
  if (!x || !y) return null;
  return Math.abs((orthogonalityError(x.angle, y.angle) * 180) / Math.PI);
};
