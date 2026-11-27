import { afterEach, describe, expect, it, vi } from 'vitest';
import { infer, inferCosted, InferFailure, listModels, loadLocalModel, openExternal, outboxInbound, outboxNext, outboxOpen, sdk, setModelChoice } from './host';

afterEach(() => vi.restoreAllMocks());

describe('host calls', () => {
  it('a model call never reads the person\'s memory (disableRAG)', async () => {
    const spy = vi.spyOn(sdk, 'invoke').mockResolvedValue({ text: 'ok' } as never);
    expect(await infer('prompt', 300)).toBe('ok');
    expect(spy).toHaveBeenCalledWith('model.infer', expect.objectContaining({ prompt: 'prompt', maxTokens: 300, disableRAG: true }), expect.any(Number));
  });

  it("🚨 the model chosen travels with EVERY call, and Mnemosyne's own setting adds nothing to it (§18.10)", async () => {
    const spy = vi.spyOn(sdk, 'invoke').mockResolvedValue({ text: 'ok' } as never);
    const sent = () => spy.mock.calls.at(-1)![1] as Record<string, unknown>;
    try {
      await infer('p');
      expect(sent()).not.toHaveProperty('forceMode');
      expect(sent()).not.toHaveProperty('localModelId');
      setModelChoice({ kind: 'local', id: 'qwen-8b-q4' });
      await infer('p');
      await infer('p again');
      expect(sent()).toMatchObject({ forceMode: 'local', localModelId: 'qwen-8b-q4', disableRAG: true, reportCost: true });
      setModelChoice({ kind: 'online' });
      await infer('p');
      expect(sent()).toMatchObject({ forceMode: 'cloud' });
      // No online model is named from this app.
      expect(sent()).not.toHaveProperty('cloudModelId');
      expect(sent()).not.toHaveProperty('localModelId');
      expect(localStorage.getItem('prospection_crm_model')).toBe('online');
    } finally {
      setModelChoice({ kind: 'app' });
    }
  });

  it('lists what can answer, and loads a local model in the host\'s own dialog with no deadline', async () => {
    const spy = vi.spyOn(sdk, 'invoke').mockImplementation(async (action: string) => (
      action === 'model.getStatus' ? { mode: 'local', activeModel: { id: 'a', label: 'A' } }
        : action === 'model.getInstalled' ? [{ id: 'a', label: 'A', task: 'chat' }, { id: 'e', task: 'embedding' }]
        : { loaded: true }
    ) as never);
    expect(await listModels()).toEqual({ app: { mode: 'local', activeLabel: 'A' }, local: [{ id: 'a', label: 'A' }] });
    expect(await loadLocalModel('a')).toBe('loaded');
    expect(spy).toHaveBeenLastCalledWith('model.loadRitual', { id: 'a' }, 0);
    spy.mockResolvedValueOnce({ cancelled: true } as never);
    expect(await loadLocalModel('a')).toBe('cancelled');
    spy.mockResolvedValueOnce({ loaded: false, error: 'NOT_ENOUGH_MEMORY' } as never);
    await expect(loadLocalModel('a')).rejects.toThrow('NOT_ENOUGH_MEMORY');
  });

  it('an empty model answer is an error, never an empty result', async () => {
    vi.spyOn(sdk, 'invoke').mockResolvedValue({ text: '  ' } as never);
    await expect(infer('p')).rejects.toThrow('EMPTY_ANSWER');
  });

  it('every model call asks the host what it cost, and reads its answer (§18.8)', async () => {
    const spy = vi.spyOn(sdk, 'invoke').mockResolvedValue({ success: true, text: ' ok ', cost: [{ kind: 'credits', usd: 0.0012, model: 'never-read' }] } as never);
    expect(await inferCosted('prompt', 300)).toEqual({ text: 'ok', cost: [{ kind: 'credits', usd: 0.0012 }] });
    expect(spy).toHaveBeenCalledWith('model.infer', expect.objectContaining({ reportCost: true, disableRAG: true }), expect.any(Number));
  });

  it('a Mnemosyne that says nothing of the cost is « not known » (null), and the answer still comes', async () => {
    vi.spyOn(sdk, 'invoke').mockResolvedValue({ text: 'ok' } as never);
    expect(await inferCosted('p')).toEqual({ text: 'ok', cost: null });
  });

  it('🚨 a call that failed keeps what the host said it cost: the error carries it', async () => {
    vi.spyOn(sdk, 'invoke').mockResolvedValue({ success: false, error: 'LLM_TIMEOUT', cost: [{ kind: 'credits', usd: 0.004 }] } as never);
    const err = await inferCosted('p').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InferFailure);
    expect((err as InferFailure).message).toBe('LLM_TIMEOUT');
    expect((err as InferFailure).cost).toEqual([{ kind: 'credits', usd: 0.004 }]);
  });

  it('the mail door\'s three deadlines: none while the person reads the host\'s window, 60 s for one message, the SDK\'s long one for a check', async () => {
    const spy = vi.spyOn(sdk, 'invoke').mockResolvedValue({ batchId: 'b1' } as never);
    const messages = [{ id: 'fr-1', to: 'contact@good.fr', subject: 'S', text: 'T', label: 'GOOD' }];
    await outboxOpen(messages);
    // 0 = no deadline: the person paces the host's window, and a deadline here would say « refused » over an open window.
    expect(spy).toHaveBeenLastCalledWith('mail.outboxOpen', { messages }, 0);
    await outboxNext('b1');
    expect(spy).toHaveBeenLastCalledWith('mail.outboxNext', { batchId: 'b1' }, 60_000);
    await outboxInbound(['contact@good.fr']);
    // No third argument: the SDK's default (5 min). The first check opens a permission window the person answers in their own time.
    expect(spy.mock.calls.at(-1)).toEqual(['mail.outboxInbound', { addresses: ['contact@good.fr'] }]);
  });

  it('outside the shell a link opens in a new browser tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openExternal('https://annuaire-entreprises.data.gouv.fr/entreprise/849239587');
    expect(open).toHaveBeenCalledWith('https://annuaire-entreprises.data.gouv.fr/entreprise/849239587', '_blank', 'noopener');
  });

  it('inside the shell a link goes through the host, never a popup (frames have none)', async () => {
    vi.spyOn(window, 'parent', 'get').mockReturnValue({} as Window);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const spy = vi.spyOn(sdk, 'invoke').mockResolvedValue({ success: true } as never);
    await openExternal('mailto:contact@exemple.fr');
    expect(spy).toHaveBeenCalledWith('shell.openExternal', { url: 'mailto:contact@exemple.fr' }, expect.any(Number));
    expect(open).not.toHaveBeenCalled();
  });
});
