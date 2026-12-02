import { describe, it, expect } from 'vitest';
import { scanCalibrationAssistant, RESULT_TAIL_MS } from '../calibrationAssistant';

// Build a debug log from [HH:MM:SS.mmm, message] pairs in PHD2's line format.
const debugLog = (rows: [string, string][], eol = '\n') =>
  [
    `${rows[0][0]} 00.000 4880 PHD2 version 2.6.13 [Windows] begins execution with:`,
    ...rows.map(([ts, msg]) => `${ts} 00.001 4880 ${msg}`),
  ].join(eol);

// Guide-log "Calibration Begins at" times are local wall-clock, second resolution.
const at = (y: number, mo: number, d: number, h: number, mi: number, s: number) =>
  new Date(y, mo - 1, d, h, mi, s).getTime();

const TO_CAL = 'Changing from state SELECTED to CALIBRATING_PRIMARY';
const CALIBRATED = 'guider state => CALIBRATED';

// The 2026-09-08 sample night, trimmed to the lines that matter.
const night = debugLog([
  ['01:43:18.340', TO_CAL], // guide start reusing the calibration
  ['01:43:18.341', CALIBRATED],
  ['02:23:21.387', 'CalAsst: slew from ra 0.79, dec 40.4 to ra 0.32, dec 0.0, M/F = 0'],
  ['02:24:19.500', TO_CAL], // cal 1 — fails
  ['02:27:50.778', 'Changing from state CALIBRATING_PRIMARY to UNINITIALIZED'],
  ['02:27:50.780', 'Error thrown from guider.cpp:1429->Calibration failed'],
  ['02:29:28.230', TO_CAL], // cal 2 — stopped by an assistant slew
  ['02:32:28.718', 'CalAsst: slew from ra 0.32, dec 0.0 to ra 0.47, dec 0.0, M/F = 0'],
  ['02:32:30.795', 'Changing from state CALIBRATING_PRIMARY to STOP'],
  ['02:33:02.543', TO_CAL], // cal 3 — completes, rated by the assistant
  ['02:35:24.045', 'Status Line: Calibration complete'],
  ['02:35:24.052', CALIBRATED],
  ['02:35:24.060', 'Changing from state CALIBRATED to GUIDING'],
  ['02:35:25.337', 'CalAsst: Spds: 1.0X,1.0X, Dec: 0.0, Rates: 1.4, 1.3, Steps: 12,12, Ortho: 7.74, Rates: 1.00 (Expect) vs 1.03 (Act)'],
  ['02:35:25.338', 'CalAsst: acceptable result, (Orthogonality)'],
  ['02:51:49.634', TO_CAL], // guide start reusing the calibration
  ['02:51:49.635', CALIBRATED],
  ['02:59:34.004', TO_CAL], // cal 4 — stopped, no assistant
  ['02:59:44.243', 'Changing from state CALIBRATING_PRIMARY to STOP'],
  ['02:59:49.132', TO_CAL], // cal 5 — completes, no assistant
  ['03:02:13.186', CALIBRATED],
  ['03:20:51.737', 'CalAsst: slew from ra 0.47, dec 0.0 to ra 0.62, dec 0.0, M/F = 0'],
  ['03:22:42.784', TO_CAL], // guide start reusing the calibration after that slew
  ['03:22:42.785', CALIBRATED],
  ['03:25:37.742', TO_CAL], // cal 6 — the earlier slew belongs to the reuse run
  ['03:28:00.391', CALIBRATED],
]);

const nightCals = [
  at(2026, 9, 9, 2, 24, 19),
  at(2026, 9, 9, 2, 29, 28),
  at(2026, 9, 9, 2, 33, 2),
  at(2026, 9, 9, 2, 59, 34),
  at(2026, 9, 9, 2, 59, 49),
  at(2026, 9, 9, 3, 25, 37),
];

describe('scanCalibrationAssistant', () => {
  it('matches the 2026-09-08 sample night calibration by calibration', () => {
    const r = scanCalibrationAssistant(night, nightCals);
    // Slew 58 s before a calibration that then failed: used, no rating.
    expect(r[0]).toEqual({ used: true, verdict: null, reason: null });
    // An assistant slew while it was calibrating (it stopped the run).
    expect(r[1]).toEqual({ used: true, verdict: null, reason: null });
    // Rated ~1.3 s AFTER "guider state => CALIBRATED".
    expect(r[2]).toEqual({ used: true, verdict: 'acceptable', reason: 'Orthogonality' });
    expect(r[3]).toEqual({ used: false, verdict: null, reason: null });
    expect(r[4]).toEqual({ used: false, verdict: null, reason: null });
    // The 03:20 slew came before the 03:22 reuse run, not this calibration.
    expect(r[5]).toEqual({ used: false, verdict: null, reason: null });
  });

  it('reads good, poor and failed ratings', () => {
    const rated = (line: string) => scanCalibrationAssistant(debugLog([
      ['21:05:49.962', 'CalAsst: slew from ra 23.21, dec 90.0 to ra 17.57, dec 0.0, M/F = 0'],
      ['21:07:06.100', TO_CAL],
      ['21:09:32.940', CALIBRATED],
      ['21:09:33.680', line],
    ]), [at(2026, 8, 17, 21, 7, 6)])[0];
    expect(rated('CalAsst: good result')).toEqual({ used: true, verdict: 'good', reason: null });
    expect(rated('CalAsst: poor result, (Rates)')).toEqual({ used: true, verdict: 'poor', reason: 'Rates' });
    expect(rated('CalAsst: calibration failed')).toEqual({ used: true, verdict: 'failed', reason: null });
  });

  it('counts a "CA:" line as the assistant too', () => {
    const r = scanCalibrationAssistant(debugLog([
      ['21:07:00.000', 'Error thrown from calibration_assistant.cpp:512->CA: slew failed'],
      ['21:07:06.100', TO_CAL],
      ['21:09:32.940', CALIBRATED],
    ]), [at(2026, 8, 17, 21, 7, 6)]);
    expect(r[0]?.used).toBe(true);
  });

  it('ignores assistant lines more than the result tail after the calibration ends', () => {
    const late = new Date(Date.UTC(2026, 0, 1, 21, 9, 32, 940) + RESULT_TAIL_MS + 1000);
    const hms = late.toISOString().slice(11, 23);
    const r = scanCalibrationAssistant(debugLog([
      ['21:07:06.100', TO_CAL],
      ['21:09:32.940', CALIBRATED],
      [hms, 'CalAsst: good result'],
    ]), [at(2026, 8, 17, 21, 7, 6)]);
    expect(r[0]).toEqual({ used: false, verdict: null, reason: null });
  });

  it("never gives a later run's lines to an earlier calibration", () => {
    // Next run starts 3 s after this calibration ended — inside the 10 s tail.
    const r = scanCalibrationAssistant(debugLog([
      ['21:07:06.100', TO_CAL],
      ['21:07:20.000', 'Changing from state CALIBRATING_PRIMARY to STOP'],
      ['21:07:23.000', TO_CAL],
      ['21:07:25.000', 'CalAsst: slew from ra 1.00, dec 0.0 to ra 2.00, dec 0.0, M/F = 0'],
    ]), [at(2026, 8, 17, 21, 7, 6), at(2026, 8, 17, 21, 7, 23)]);
    expect(r[0]?.used).toBe(false);
    expect(r[1]?.used).toBe(true);
  });

  it('returns null for a calibration the debug log does not cover', () => {
    const r = scanCalibrationAssistant(night, [at(2026, 9, 9, 4, 0, 0), null]);
    expect(r).toEqual([null, null]);
  });

  it('follows the debug log across midnight', () => {
    const r = scanCalibrationAssistant(debugLog([
      ['23:58:00.000', 'Changing from state SELECTING to SELECTED'],
      ['00:09:40.000', 'CalAsst: slew from ra 1.00, dec 0.0 to ra 2.00, dec 0.0, M/F = 0'],
      ['00:10:05.400', TO_CAL],
      ['00:12:30.000', CALIBRATED],
      ['00:12:31.000', 'CalAsst: good result'],
    ]), [at(2026, 6, 1, 0, 10, 5)]);
    expect(r[0]).toEqual({ used: true, verdict: 'good', reason: null });
  });

  it("matches an AO setup's mount calibration to the secondary phase", () => {
    const r = scanCalibrationAssistant(debugLog([
      ['21:00:00.000', 'CalAsst: slew from ra 1.00, dec 0.0 to ra 2.00, dec 0.0, M/F = 0'],
      ['21:01:00.200', TO_CAL], // AO calibration
      ['21:02:00.300', 'Changing from state CALIBRATING_PRIMARY to CALIBRATING_SECONDARY'], // mount
      ['21:05:00.000', CALIBRATED],
      ['21:05:01.000', 'CalAsst: good result'],
    ]), [at(2026, 8, 17, 21, 1, 0), at(2026, 8, 17, 21, 2, 0)]);
    expect(r[0]).toEqual({ used: true, verdict: 'good', reason: null });
    expect(r[1]).toEqual({ used: true, verdict: 'good', reason: null });
  });

  it('handles CRLF line endings', () => {
    const r = scanCalibrationAssistant(debugLog([
      ['21:07:06.100', TO_CAL],
      ['21:09:32.940', CALIBRATED],
      ['21:09:33.680', 'CalAsst: acceptable result, (Rates)'],
    ], '\r\n'), [at(2026, 8, 17, 21, 7, 6)]);
    expect(r[0]).toEqual({ used: true, verdict: 'acceptable', reason: 'Rates' });
  });
});
