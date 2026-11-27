/**
 * Which panels of the campaign stage are open (doc 198 §18.6).
 *
 * The stage has a fixed height, so two long panels open in the same column
 * each get a scrollbar. The rule that prevents it:
 *  - the three LISTS (the chat, the companies found, the follow-up) share the
 *    left column and only one is open at a time;
 *  - the NOTE of the company in focus has the right column to itself, so a
 *    click on a row opens it and the list that was clicked stays open.
 */
export const LIST_PANELS = ['chat', 'results', 'outbox'] as const;
export type ListPanel = typeof LIST_PANELS[number];
export type PanelId = ListPanel | 'note';

export interface Panels {
  /** The one list open in the left column, or none. */
  list: ListPanel | null;
  note: boolean;
}

export const FIRST_PANELS: Panels = { list: 'chat', note: false };

const isList = (id: PanelId): id is ListPanel => id !== 'note';

/** A click on a panel's header: it opens or closes; opening a list closes the list that was open. */
export function togglePanel(p: Panels, id: PanelId): Panels {
  if (!isList(id)) return { ...p, note: !p.note };
  return { ...p, list: p.list === id ? null : id };
}

/**
 * What a step of the campaign asks for (« the scan starts: close the chat,
 * open the companies »).
 *
 * @param p - The panels as they are
 * @param change - true opens, false closes, a panel left out keeps its state
 * @returns The panels after it: a list asked open wins over the one that was; a list asked closed closes only if it is the one open
 */
export function showPanels(p: Panels, change: Partial<Record<PanelId, boolean>>): Panels {
  const opened = LIST_PANELS.filter((id) => change[id] === true).at(-1);
  const list = opened ?? (p.list && change[p.list] === false ? null : p.list);
  return { list, note: change.note ?? p.note };
}

/** Is this panel open? */
export const isOpen = (p: Panels, id: PanelId): boolean => (isList(id) ? p.list === id : p.note);
