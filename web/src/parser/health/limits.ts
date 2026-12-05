import type { IssueKind, Severity } from './types';

/**
 * Night health limits. Orthogonality follows PHD2's own calibration sanity
 * check (10°); backlash limits are the user's (400 ms warning, 900 ms problem).
 * Lost-star limits are a proposal, shown as such in the UI.
 */
export const LIMITS = {
  orthoWarnDeg: 10,
  backlashWarnMs: 400,
  backlashProblemMs: 900,
  lostWarnPct: 1,
  lostProblemPct: 5,
} as const;

export const backlashSeverity = (ms: number): Severity =>
  ms > LIMITS.backlashProblemMs ? 'problem' : ms > LIMITS.backlashWarnMs ? 'warning' : 'info';

export const lostStarSeverity = (pct: number): Severity =>
  pct > LIMITS.lostProblemPct ? 'problem' : pct >= LIMITS.lostWarnPct ? 'warning' : 'info';

export const orthoSeverity = (deg: number): Severity =>
  deg > LIMITS.orthoWarnDeg ? 'warning' : 'info';

const MAN = 'https://openphdguiding.org/man/';
const TS = `${MAN}Trouble_shooting.htm`;

/** Where each issue kind is explained in the PHD2 online manual (anchors verified against the live page). */
export const DOCS: Record<IssueKind | 'cameraConnect', string> = {
  pulseGuideFailed: `${TS}#Problems-_Alerts`,
  connectFailed: `${TS}#Problems-_Mount_Control`,
  cameraConnect: `${TS}#Problems-_Camera_Timeouts`,
  cameraFailed: `${TS}#Problems-_Camera_Timeouts`,
  captureError: `${TS}#Problems-_Camera_Timeouts`,
  slewing: `${TS}#Problems-_Alerts`,
  starSelectFailed: `${TS}#Problems-Hot_Pixels`,
  otherError: `${TS}#Problems-_General_trouble-shooting`,
  alert: `${TS}#Problems-_Alerts`,
  calibrationFailed: `${TS}#Problems-_Mount_Control`,
  calibrationIncomplete: `${TS}#Problems-_Mount_Control`,
  orthogonality: `${TS}#Calibration_sanity_check`,
  calAdvisory: `${TS}#Calibration_sanity_check`,
  calibration: `${TS}#Problems-_Mount_Control`,
  backlash: `${TS}#Declination_backlash`,
  lostStarGuiding: `${TS}#Problems-_Lost_stars`,
  lostStarLooping: `${TS}#Problems-_Lost_stars`,
  appRefused: `${MAN}Tools.htm#PHD2_Server`,
  explained: `${MAN}Tools.htm#Guiding_Assistant`,
};
