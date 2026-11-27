/**
 * The model choice (doc 198 §18.10): what each choice adds to a call, what is
 * kept on the machine, and what the host's lists are read as.
 */
import { APP_CHOICE, choicePayload, parseChoice, readAppSetting, readInstalled, storeChoice, usableChoice } from './modelChoice';

describe('what a call carries', () => {
  it("🚨 Mnemosyne's own setting adds nothing: the call is the one the app always made", () => {
    expect(choicePayload(APP_CHOICE)).toEqual({});
  });

  it('online forces the online route and names no model: which one runs is set in Mnemosyne', () => {
    expect(choicePayload({ kind: 'online' })).toEqual({ forceMode: 'cloud' });
  });

  it('a local model forces the machine AND names the model, on every call', () => {
    expect(choicePayload({ kind: 'local', id: 'qwen-8b-q4' })).toEqual({ forceMode: 'local', localModelId: 'qwen-8b-q4' });
  });
});

describe('what is kept on the machine', () => {
  it('each choice comes back as it was kept', () => {
    for (const c of [APP_CHOICE, { kind: 'online' } as const, { kind: 'local', id: 'lfm3-1.7b-q4' } as const]) {
      expect(parseChoice(storeChoice(c))).toEqual(c);
    }
  });

  it("anything else is Mnemosyne's setting", () => {
    for (const bad of [null, undefined, '', 'local:', 'local:   ', 'cloud', `local:${'x'.repeat(201)}`]) expect(parseChoice(bad)).toEqual(APP_CHOICE);
  });

  it("🚨 a local model no longer installed falls back to Mnemosyne's setting, and it is said", () => {
    const installed = [{ id: 'a', label: 'A' }];
    expect(usableChoice({ kind: 'local', id: 'gone' }, installed)).toEqual({ choice: APP_CHOICE, stale: true });
    expect(usableChoice({ kind: 'local', id: 'a' }, installed)).toEqual({ choice: { kind: 'local', id: 'a' }, stale: false });
    expect(usableChoice({ kind: 'online' }, [])).toEqual({ choice: { kind: 'online' }, stale: false });
  });
});

describe("the host's lists", () => {
  it('keeps the models that can answer: an embedding model cannot', () => {
    const got = readInstalled([
      { id: 'lfm3-1.7b-q4', label: 'LFM3 1.7B', sizeBytes: 1_200_000_000, task: 'chat', contextWindow: 32768 },
      { id: 'embed-small', label: 'Embed', task: 'embedding', dimensions: 768 },
      { id: 'coder', label: '', task: 'code' },
      { id: 'lfm3-1.7b-q4', label: 'again' },
      { label: 'no id' }, null, 'text',
    ]);
    expect(got).toEqual([
      { id: 'lfm3-1.7b-q4', label: 'LFM3 1.7B', sizeBytes: 1_200_000_000, contextWindow: 32768 },
      { id: 'coder', label: 'coder' },
    ]);
    expect(readInstalled(undefined)).toEqual([]);
  });

  it("reads Mnemosyne's setting: its route, and the local model it holds", () => {
    expect(readAppSetting({ mode: 'local', activeModel: { id: 'x', label: 'LFM3 1.7B' }, gpu: {} })).toEqual({ mode: 'local', activeLabel: 'LFM3 1.7B' });
    expect(readAppSetting({ mode: 'cloud', activeModel: null })).toEqual({ mode: 'cloud' });
    expect(readAppSetting({ mode: 'turbo' })).toEqual({});
    expect(readAppSetting(null)).toEqual({});
  });
});
