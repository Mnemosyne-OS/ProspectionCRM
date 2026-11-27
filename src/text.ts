/** Text helpers shared by the sector picker and the site reader. */

/** Lower-case without accents, typographic apostrophes as plain ones: "Mentions légales" meets "mentions legales". */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019\u2018]/g, "'").toLowerCase();
}
