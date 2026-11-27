/**
 * The panels of the campaign stage (doc 198 §18.6): one list open at most, and
 * the note never closes the list a row was clicked in.
 */
import { FIRST_PANELS, isOpen, LIST_PANELS, showPanels, togglePanel, type Panels } from './stagePanels';

const openLists = (p: Panels) => LIST_PANELS.filter((id) => isOpen(p, id));

describe('the panels of the stage', () => {
  it('starts on the chat alone', () => {
    expect(FIRST_PANELS).toEqual({ list: 'chat', note: false });
  });

  it('🚨 opening a list closes the list that was open: never two in the same column', () => {
    let p = FIRST_PANELS;
    for (const id of ['results', 'outbox', 'chat', 'outbox'] as const) {
      p = togglePanel(p, id);
      expect(openLists(p)).toEqual([id]);
    }
  });

  it('a click on the open list closes it, and none is open', () => {
    expect(openLists(togglePanel(FIRST_PANELS, 'chat'))).toEqual([]);
  });

  it('🚨 the note opens beside the list: the list a row was clicked in stays open', () => {
    const p = showPanels({ list: 'outbox', note: false }, { note: true });
    expect(p).toEqual({ list: 'outbox', note: true });
    expect(togglePanel(p, 'note')).toEqual({ list: 'outbox', note: false });
  });

  it('a step asks « close the chat, open the companies »: the companies are the list', () => {
    expect(showPanels(FIRST_PANELS, { chat: false, results: true })).toEqual({ list: 'results', note: false });
  });

  it('after keeping: the follow-up replaces the companies, and the note opens', () => {
    expect(showPanels({ list: 'results', note: false }, { results: false, outbox: true, note: true })).toEqual({ list: 'outbox', note: true });
  });

  it('closing a list that is not the open one changes nothing', () => {
    const p: Panels = { list: 'outbox', note: true };
    expect(showPanels(p, { chat: false })).toEqual(p);
    expect(showPanels(p, {})).toEqual(p);
  });

  it('closing the open list with no other asked leaves none open', () => {
    expect(showPanels({ list: 'results', note: true }, { results: false })).toEqual({ list: null, note: true });
  });

  it('a step of the bar opens its list and leaves the note as it was', () => {
    expect(showPanels({ list: 'chat', note: true }, { outbox: true })).toEqual({ list: 'outbox', note: true });
  });
});
