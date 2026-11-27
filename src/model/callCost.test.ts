/**
 * The real cost of a step's model calls (doc 198 §18.8): an amount nobody
 * reported is counted as unknown, never added as zero, and a debit is never
 * added to an estimate.
 */
import { addCall, formatUsd, NO_CALLS, readCostLines, type CostLine } from './callCost';

const add = (...calls: Array<CostLine[] | null>) => calls.reduce(addCall, NO_CALLS);

describe('reading what the host said', () => {
  it('reads the six kinds, and keeps an amount only where the host gave one', () => {
    expect(readCostLines([{ kind: 'credits', usd: 0.0012 }, { kind: 'ownKey', usd: null }, { kind: 'local' }, { kind: 'selfhosted' }, { kind: 'failed' }, { kind: 'unmeasured' }]))
      .toEqual([{ kind: 'credits', usd: 0.0012 }, { kind: 'ownKey', usd: null }, { kind: 'local' }, { kind: 'selfhosted' }, { kind: 'failed' }, { kind: 'unmeasured' }]);
  });

  it('a host that sent nothing (an older Mnemosyne) is null: « not known », never an empty bill', () => {
    expect(readCostLines(undefined)).toBeNull();
    expect(readCostLines([])).toBeNull();
    expect(readCostLines('free')).toBeNull();
  });

  it('a kind this app does not know makes the whole answer unknown', () => {
    expect(readCostLines([{ kind: 'credits', usd: 1 }, { kind: 'gift' }])).toBeNull();
    expect(readCostLines([null])).toBeNull();
  });

  it('🚨 an amount that is not a positive number is no amount: null, never 0', () => {
    for (const usd of [undefined, 'cheap', -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(readCostLines([{ kind: 'credits', usd }])).toEqual([{ kind: 'credits', usd: null }]);
    }
  });

  it('carries nothing else the host might add: a kind and an amount', () => {
    expect(readCostLines([{ kind: 'ownKey', usd: 0.5, provider: 'x', model: 'y', tokensIn: 3 }])).toEqual([{ kind: 'ownKey', usd: 0.5 }]);
  });
});

describe('adding the calls of one step', () => {
  it('every call is counted once, whatever it cost', () => {
    const t = add([{ kind: 'credits', usd: 0.001 }], [{ kind: 'local' }], null, [{ kind: 'failed' }]);
    expect(t.calls).toBe(4);
  });

  it('debits are summed, with how many calls carry one', () => {
    const t = add([{ kind: 'credits', usd: 0.001 }], [{ kind: 'credits', usd: 0.0025 }]);
    expect(t.debitedUsd).toBeCloseTo(0.0035, 10);
    expect(t).toMatchObject({ debited: 2, estimated: 0, local: 0, unknown: 0, estimatedUsd: 0 });
  });

  it('🚨 a debit and an estimate are two sums, never one', () => {
    const t = add([{ kind: 'credits', usd: 0.002 }], [{ kind: 'ownKey', usd: 0.03 }]);
    expect(t.debitedUsd).toBeCloseTo(0.002, 10);
    expect(t.estimatedUsd).toBeCloseTo(0.03, 10);
    expect(t).toMatchObject({ debited: 1, estimated: 1 });
  });

  it('🚨 a call with no amount is counted as unknown and adds nothing to a sum', () => {
    const t = add([{ kind: 'credits', usd: 0.002 }], [{ kind: 'credits', usd: null }], [{ kind: 'ownKey', usd: null }], [{ kind: 'unmeasured' }], [{ kind: 'failed' }], [{ kind: 'selfhosted' }], null);
    expect(t.debitedUsd).toBeCloseTo(0.002, 10);
    expect(t).toMatchObject({ calls: 7, debited: 1, estimated: 0, unknown: 6, local: 0, estimatedUsd: 0 });
  });

  it('a call on this machine is local, and only when nothing else was billed for it', () => {
    expect(add([{ kind: 'local' }])).toMatchObject({ calls: 1, local: 1, unknown: 0 });
    // A turn that started on a cloud model and ended on the machine: its debit is the news.
    expect(add([{ kind: 'credits', usd: 0.001 }, { kind: 'local' }])).toMatchObject({ calls: 1, local: 0, debited: 1 });
  });

  it('a turn of two billed calls is one call of the step, with both amounts', () => {
    const t = add([{ kind: 'credits', usd: 0.001 }, { kind: 'credits', usd: 0.0005 }]);
    expect(t.debitedUsd).toBeCloseTo(0.0015, 10);
    expect(t).toMatchObject({ calls: 1, debited: 1 });
  });

  it('a turn half reported is both: its known debit counted, and one call unknown', () => {
    expect(add([{ kind: 'credits', usd: 0.001 }, { kind: 'credits', usd: null }])).toMatchObject({ calls: 1, debited: 1, unknown: 1 });
  });

  it('does not change the step it was given', () => {
    addCall(NO_CALLS, [{ kind: 'credits', usd: 5 }]);
    expect(NO_CALLS).toEqual({ calls: 0, debitedUsd: 0, debited: 0, estimatedUsd: 0, estimated: 0, local: 0, unknown: 0 });
  });
});

describe('writing an amount', () => {
  it('US dollars, up to four decimals, in the language of the screen', () => {
    expect(formatUsd(0.0134, 'en')).toBe('$0.0134');
    expect(formatUsd(1.5, 'en')).toBe('$1.50');
    expect(formatUsd(0.0134, 'fr').replace(/\s/g, ' ')).toBe('0,0134 $US');
  });

  it('an amount too small for four decimals is « less than », never 0', () => {
    expect(formatUsd(0.000007, 'en')).toBe('< $0.0001');
    expect(formatUsd(0, 'en')).toBe('$0.00');
  });
});
