/**
 * The model picker (doc 198 §18.10): what Mnemosyne's setting is, a local
 * model loaded by Mnemosyne on the click that picks it, and every way the
 * list or the load can fail.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ModelPicker, type ModelDoor } from './ModelPicker';
import { APP_CHOICE, type ModelChoice } from '../model/modelChoice';
import type { ModelList } from '../data/host';

const LIST: ModelList = {
  app: { mode: 'local', activeLabel: 'LFM3 1.7B' },
  local: [
    { id: 'lfm3-1.7b-q4', label: 'LFM3 1.7B', sizeBytes: 1_288_490_189, contextWindow: 32768 },
    { id: 'qwen-8b-q4', label: 'Qwen 8B', sizeBytes: 5_368_709_120, contextWindow: 8192 },
  ],
};

function door(over: Partial<ModelDoor> = {}, start: ModelChoice = APP_CHOICE) {
  let choice = start;
  const heard = new Set<() => void>();
  const d: ModelDoor = {
    list: vi.fn(async () => LIST),
    load: vi.fn(async () => 'loaded' as const),
    get: () => choice,
    set: vi.fn((c: ModelChoice) => { choice = c; heard.forEach((fn) => fn()); }),
    subscribe: (fn) => { heard.add(fn); return () => { heard.delete(fn); }; },
    ...over,
  };
  return d;
}

const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

describe('the model picker', () => {
  it("says what Mnemosyne's setting is today, the thing the person may not want", async () => {
    render(<ModelPicker embedded door={door()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Reading the models…');
    expect(await screen.findByText("Mnemosyne's setting: on this machine, LFM3 1.7B")).toBeInTheDocument();
    expect(pressed('Mnemosyne')).toBe('true');
  });

  it('online is one click, and says before any call that it uses credits or a key', async () => {
    const d = door();
    render(<ModelPicker embedded door={d} />);
    await screen.findByText(/Mnemosyne's setting/);
    fireEvent.click(screen.getByRole('button', { name: 'Online' }));
    expect(d.set).toHaveBeenCalledWith({ kind: 'online' });
    expect(screen.getByText('The online model set in Mnemosyne. Each call uses your credits or your key.')).toBeInTheDocument();
    expect(d.load).not.toHaveBeenCalled();
  });

  it('🚨 a local model is loaded by Mnemosyne on the click, and chosen only once it is loaded', async () => {
    let done!: (r: 'loaded') => void;
    const d = door({ load: vi.fn(() => new Promise<'loaded'>((resolve) => { done = resolve; })) });
    render(<ModelPicker embedded door={d} />);
    await screen.findByText(/Mnemosyne's setting/);
    fireEvent.click(screen.getByRole('button', { name: 'On this machine' }));
    expect(d.load).toHaveBeenCalledWith('lfm3-1.7b-q4');
    expect(screen.getByText('Mnemosyne is loading the model…')).toBeInTheDocument();
    // Not chosen while Mnemosyne's dialog is open.
    expect(d.set).not.toHaveBeenCalled();
    await act(async () => { done('loaded'); });
    expect(d.set).toHaveBeenCalledWith({ kind: 'local', id: 'lfm3-1.7b-q4' });
    expect(screen.getByRole('combobox', { name: 'Local model' })).toHaveValue('lfm3-1.7b-q4');
    expect(screen.getByRole('option', { name: 'Qwen 8B · 5.0 GB' })).toBeInTheDocument();
  });

  it("a load cancelled in Mnemosyne's dialog leaves the choice as it was", async () => {
    const d = door({ load: vi.fn(async () => 'cancelled' as const) });
    render(<ModelPicker embedded door={d} />);
    await screen.findByText(/Mnemosyne's setting/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'On this machine' })); });
    expect(d.set).not.toHaveBeenCalled();
    expect(pressed('Mnemosyne')).toBe('true');
  });

  it('a load that fails is said, and the choice stays', async () => {
    const d = door({ load: vi.fn(async () => { throw new Error('NOT_FROM_A_GESTURE'); }) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ModelPicker embedded door={d} />);
    await screen.findByText(/Mnemosyne's setting/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'On this machine' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('Model not loaded: NOT_FROM_A_GESTURE');
    expect(d.set).not.toHaveBeenCalled();
  });

  it('a model too small for the analysis says so when it is the one chosen', async () => {
    render(<ModelPicker embedded door={door({}, { kind: 'local', id: 'qwen-8b-q4' })} />);
    expect(await screen.findByText(/context of at least 16.000 tokens/)).toBeInTheDocument();
  });

  it("🚨 a model remembered and no longer installed: back to Mnemosyne's setting, and said", async () => {
    const d = door({}, { kind: 'local', id: 'removed-model' });
    render(<ModelPicker embedded door={d} />);
    expect(await screen.findByText("The local model chosen before is no longer installed: back to Mnemosyne's setting.")).toBeInTheDocument();
    expect(d.set).toHaveBeenCalledWith(APP_CHOICE);
    expect(pressed('Mnemosyne')).toBe('true');
  });

  it("a list that cannot be read is said; Mnemosyne's setting and online stay possible, a local model does not", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ModelPicker embedded door={door({ list: vi.fn(async () => { throw new Error('TIMEOUT'); }) })} />);
    expect(await screen.findByText('Models not listed: TIMEOUT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'On this machine' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Online' })).toBeEnabled();
  });

  it('with no local model installed, it says so and the tile cannot be picked', async () => {
    render(<ModelPicker embedded door={door({ list: vi.fn(async () => ({ app: { mode: 'cloud' as const }, local: [] })) })} />);
    expect(await screen.findByText('No local model installed.')).toBeInTheDocument();
    expect(screen.getByText("Mnemosyne's setting: online")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'On this machine' })).toBeDisabled();
  });

  it('outside Mnemosyne there is no model to choose: nothing is drawn and nothing is asked', () => {
    const d = door();
    const { container } = render(<ModelPicker embedded={false} door={d} />);
    expect(container).toBeEmptyDOMElement();
    expect(d.list).not.toHaveBeenCalled();
  });
});
