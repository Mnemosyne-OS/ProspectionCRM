/**
 * The JSON object in a model's answer, read once for every parser of this app.
 *
 * A model is stopped by its token limit in the middle of its answer more
 * often than it writes nonsense: a small local model was cut at 900 tokens
 * twice in a row on the campaign's analysis, and the whole answer was thrown
 * away as « not JSON » (seen in the app, 2026-11-24). What was COMPLETE when
 * the text stopped is kept, and the caller is told the answer was cut.
 *
 * ⛔ The value the cut landed in is never kept: half a sentence is not a
 * sentence, and a number cut after two digits is another number.
 */

export interface ModelJson {
  value: Record<string, unknown>;
  /** The text ended before the object closed: `value` holds only what was complete. */
  cut: boolean;
}

/** One open `{` or `[`, and whether the next string in it is a value (after a colon) or a key. */
interface Frame {
  kind: '{' | '[';
  afterColon: boolean;
}

/** A place where the text could stop with everything before it complete, and what is still open there. */
interface Stop {
  at: number;
  open: string;
}

/** How many complete prefixes are tried, from the longest: the first one almost always parses. */
const MAX_TRIES = 40;

const asObject = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    // Not an error here: the caller tries a shorter text, then says NOT_JSON itself.
    return null;
  }
};

/**
 * @param answer - The model's answer: an object, with or without words or a code fence around it
 * @returns The object, and whether the text stopped before it closed
 * @throws Error('NOT_JSON') when there is no object, or nothing complete in the one that was cut
 */
export function readModelJson(answer: string): ModelJson {
  const start = answer.indexOf('{');
  if (start < 0) throw new Error('NOT_JSON');
  const whole = asObject(answer.slice(start, answer.lastIndexOf('}') + 1));
  if (whole) return { value: whole, cut: false };

  const stack: Frame[] = [];
  const stops: Stop[] = [];
  const closers = () => stack.map((f) => (f.kind === '{' ? '}' : ']')).reverse().join('');
  let inString = false;
  let escaped = false;
  for (let i = start; i < answer.length; i++) {
    const ch = answer[i];
    const top = stack[stack.length - 1];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        inString = false;
        // A closed string is complete when it is a value; a key with nothing after it is not.
        if (top && (top.kind === '[' || top.afterColon)) stops.push({ at: i + 1, open: closers() });
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push({ kind: ch, afterColon: false });
    else if (ch === ':' && top?.kind === '{') top.afterColon = true;
    else if (ch === ',') {
      // Whatever came before a comma is complete, a number or a literal included.
      stops.push({ at: i, open: closers() });
      if (top) top.afterColon = false;
    } else if (ch === '}' || ch === ']') {
      stack.pop();
      // The object closed with words after it that hold a stray brace: it is whole.
      if (stack.length === 0) {
        const closed = asObject(answer.slice(start, i + 1));
        if (closed) return { value: closed, cut: false };
        break;
      }
      stops.push({ at: i + 1, open: closers() });
    }
  }

  for (const stop of stops.reverse().slice(0, MAX_TRIES)) {
    const kept = asObject(answer.slice(start, stop.at) + stop.open);
    if (kept) {
      // Lengths only: the answer may hold what the person wrote about their client.
      console.warn(`[prospection-crm] model answer cut: ${stop.at - start} of ${answer.length - start} characters kept`);
      return { value: kept, cut: true };
    }
  }
  console.warn(`[prospection-crm] model answer is not JSON (${answer.length} characters, nothing complete in it)`);
  throw new Error('NOT_JSON');
}
