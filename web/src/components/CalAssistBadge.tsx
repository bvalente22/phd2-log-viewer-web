import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { CalAssistResult } from '../parser/calibrationAssistant';
import { wrapTip } from '../i18n/format';

/**
 * Calibration Assistant indicator for a calibration section: "CA ✓" when the
 * assistant was used — tinted by the assistant's own rating (green good, amber
 * acceptable, red poor / failed, sky when it logged no rating) — and a grey
 * "CA ✗" when it wasn't. Shared by the section list, the section summary strip
 * and the calibration dashboard so all three read the same.
 *
 * The `ca-badge` class scopes the paper / monochrome text overrides in
 * index.css (the -300 tints are unreadable on white) without touching other
 * pills that use the same Tailwind colors.
 */
type Tone = 'good' | 'acceptable' | 'poor' | 'failed' | 'unrated' | 'notUsed';

const TONE_CLASS: Record<Tone, string> = {
  good: 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300',
  acceptable: 'border-amber-500/70 bg-amber-500/15 text-amber-300',
  poor: 'border-rose-500/70 bg-rose-500/15 text-rose-300',
  failed: 'border-rose-500/70 bg-rose-500/15 text-rose-300',
  unrated: 'border-sky-500/70 bg-sky-500/15 text-sky-300',
  notUsed: 'border-slate-600 text-slate-500',
};

const TONE_KEY: Record<Tone, string> = {
  good: 'Good', acceptable: 'Acceptable', poor: 'Poor', failed: 'Failed', unrated: 'Unrated', notUsed: 'NotUsed',
};

function toneOf(r: CalAssistResult): Tone {
  if (!r.used) return 'notUsed';
  return r.verdict ?? 'unrated';
}

/** Full sentence(s) for the hover title: used / rating / reason. */
export function calAssistTooltip(t: TFunction, r: CalAssistResult): string {
  const tip = t(`ca.tip${TONE_KEY[toneOf(r)]}`);
  return r.used && r.reason ? `${tip} ${t('ca.tipReason', { reason: r.reason })}` : tip;
}

/** Short value text, e.g. "Used · acceptable" / "Not used". */
export function calAssistValue(t: TFunction, r: CalAssistResult): string {
  return t(`ca.value${TONE_KEY[toneOf(r)]}`);
}

export function CalAssistBadge({ result }: { result: CalAssistResult }) {
  const { t } = useTranslation('sections');
  const tone = toneOf(result);
  const tip = calAssistTooltip(t, result);
  return (
    <span
      className={`ca-badge inline-flex flex-shrink-0 items-center gap-0.5 rounded border px-1 py-0 text-[9px] font-semibold leading-tight tracking-wide ${TONE_CLASS[tone]}`}
      title={wrapTip(tip)}
      aria-label={tip}
      data-testid="ca-badge"
      data-ca={tone}
    >
      {t('ca.label')}
      <span aria-hidden>{result.used ? '✓' : '✗'}</span>
    </span>
  );
}
