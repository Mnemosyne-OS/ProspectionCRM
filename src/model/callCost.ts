/**
 * What the model calls of one step really cost (doc 198 §18.8).
 *
 * The host answers a call with one line per call its cost journal filed for
 * it. This file reads those lines and adds them up for one step of the
 * campaign. Three rules:
 *  - an amount is known or it is not: a call with no figure is COUNTED as
 *    such, never added as 0;
 *  - what was debited from Mnemosyne credits and what is estimated on the
 *    person's own key are two sums, never one;
 *  - a call is counted when it ends, answered or failed: a failed call may
 *    have been billed.
 */

/** One call, as the host describes it. */
export type CostLine =
  | { kind: 'local' }
  | { kind: 'selfhosted' }
  | { kind: 'unmeasured' }
  | { kind: 'failed' }
  | { kind: 'credits'; usd: number | null }
  | { kind: 'ownKey'; usd: number | null };

const KINDS: ReadonlySet<string> = new Set(['local', 'selfhosted', 'unmeasured', 'failed', 'credits', 'ownKey']);

const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/**
 * The host's `cost`, read without trusting its shape.
 *
 * @param raw - The `cost` field of a `model.infer` answer
 * @returns The lines, or null when the host sent none (an older Mnemosyne) or something else
 */
export function readCostLines(raw: unknown): CostLine[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const lines: CostLine[] = [];
  for (const item of raw) {
    const kind = (item as { kind?: unknown } | null)?.kind;
    if (typeof kind !== 'string' || !KINDS.has(kind)) return null;
    if (kind === 'credits' || kind === 'ownKey') lines.push({ kind, usd: amount((item as { usd?: unknown }).usd) });
    else lines.push({ kind } as CostLine);
  }
  return lines;
}

/** The calls of one step, added up. */
export interface CostTally {
  /** Model calls that ended, answered or failed. */
  calls: number;
  /** Debited from Mnemosyne credits, in USD: the sum of the amounts the host reported. */
  debitedUsd: number;
  /** How many calls carry a debited amount. */
  debited: number;
  /** On the person's own key, in USD: the provider's figure, or their own rate times the tokens. */
  estimatedUsd: number;
  /** How many calls carry an estimated amount. */
  estimated: number;
  /** Calls that ran on this machine. */
  local: number;
  /** Calls with no amount: not reported, failed, an own server, or a host that said nothing. */
  unknown: number;
}

export const NO_CALLS: CostTally = { calls: 0, debitedUsd: 0, debited: 0, estimatedUsd: 0, estimated: 0, local: 0, unknown: 0 };

/**
 * Adds one ended call to a step.
 *
 * @param tally - The step so far
 * @param lines - What the host said of this call; null when it said nothing
 * @returns The step with this call counted, exactly once in `calls`
 */
export function addCall(tally: CostTally, lines: CostLine[] | null): CostTally {
  const next = { ...tally, calls: tally.calls + 1 };
  if (!lines || lines.length === 0) return { ...next, unknown: next.unknown + 1 };
  let debited = false;
  let estimated = false;
  let noFigure = false;
  for (const line of lines) {
    if (line.kind === 'local') continue;
    if (line.kind === 'credits' && line.usd !== null) { next.debitedUsd += line.usd; debited = true; }
    else if (line.kind === 'ownKey' && line.usd !== null) { next.estimatedUsd += line.usd; estimated = true; }
    else noFigure = true;
  }
  if (debited) next.debited += 1;
  if (estimated) next.estimated += 1;
  if (noFigure) next.unknown += 1;
  if (!debited && !estimated && !noFigure) next.local += 1;
  return next;
}

/** Below this, an amount is written « less than »: four decimals cannot show it. */
const SMALLEST_SHOWN_USD = 0.0001;

/**
 * An amount in US dollars, the currency the host reports, in the person's language.
 *
 * @param usd - The amount
 * @param lang - The language of the screen
 * @returns « $0.0134 », or « < $0.0001 » for a smaller amount that is not zero
 */
export function formatUsd(usd: number, lang: string): string {
  const fmt = new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return usd > 0 && usd < SMALLEST_SHOWN_USD ? `< ${fmt.format(SMALLEST_SHOWN_USD)}` : fmt.format(usd);
}
