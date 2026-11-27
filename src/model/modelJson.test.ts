/**
 * Reading a model's answer that may have been stopped by its token limit:
 * what was complete is kept, the value the cut landed in never is.
 */
import { readModelJson } from './modelJson';

const read = (text: string) => readModelJson(text);

describe('a whole answer', () => {
  it('is read as it is, and is not said cut', () => {
    expect(read('{"sectorCodes":["69.20Z"],"why":"Trois phrases."}')).toEqual({ value: { sectorCodes: ['69.20Z'], why: 'Trois phrases.' }, cut: false });
  });

  it('words or a code fence around the object change nothing', () => {
    expect(read('Here it is:\n```json\n{"score":4,"reason":"ok"}\n```\nDone.')).toEqual({ value: { score: 4, reason: 'ok' }, cut: false });
  });

  it('a closed object followed by words that hold a brace is still whole', () => {
    expect(read('{"score":4} (see {note}')).toEqual({ value: { score: 4 }, cut: false });
  });

  it('braces, brackets, commas and quotes inside a string are text', () => {
    expect(read('{"why":"a } b ] c , d \\" e"}')).toEqual({ value: { why: 'a } b ] c , d " e' }, cut: false });
  });
});

describe('🚨 an answer stopped before its end', () => {
  it('cut inside a string of a list: the complete items are kept, the half one is not', () => {
    expect(read('{"sectorCodes":["69.20Z","62.01Z","70.2')).toEqual({ value: { sectorCodes: ['69.20Z', '62.01Z'] }, cut: true });
  });

  it('cut right after a comma: what came before it is kept', () => {
    expect(read('{"sectorCodes":["69.20Z","62.01Z"],')).toEqual({ value: { sectorCodes: ['69.20Z', '62.01Z'] }, cut: true });
  });

  it('cut after a complete string with no comma yet: that string is complete and is kept', () => {
    expect(read('{"sectorCodes":["69.20Z","62.01Z"')).toEqual({ value: { sectorCodes: ['69.20Z', '62.01Z'] }, cut: true });
  });

  it('🚨 cut inside a number: the number is dropped, never read as a smaller one', () => {
    // The model was writing 5000000; « 50 » is another amount.
    expect(read('{"sizeBands":["10-49"],"turnoverMin":50')).toEqual({ value: { sizeBands: ['10-49'] }, cut: true });
    expect(read('{"points":[5,4,3')).toEqual({ value: { points: [5, 4] }, cut: true });
  });

  it('cut inside a key, or after a key with no value: the key is dropped', () => {
    expect(read('{"sectorCodes":["69.20Z"],"sizeBa')).toEqual({ value: { sectorCodes: ['69.20Z'] }, cut: true });
    expect(read('{"sectorCodes":["69.20Z"],"sizeBands":')).toEqual({ value: { sectorCodes: ['69.20Z'] }, cut: true });
  });

  it('cut inside a nested item: the complete items before it are whole, the last one holds only what was complete', () => {
    const got = read('{"scores":[{"id":"111","score":5,"reason":"Bon."},{"id":"222","score":4,"reason":"Un cabinet de la bo');
    expect(got.cut).toBe(true);
    expect(got.value).toEqual({ scores: [{ id: '111', score: 5, reason: 'Bon.' }, { id: '222', score: 4 }] });
  });

  it('cut inside a long text: the text is dropped whole, never kept as half a sentence', () => {
    expect(read('{"subject":"Vos pièces clients","body":"Bonjour,\\nUne ques')).toEqual({ value: { subject: 'Vos pièces clients' }, cut: true });
  });

  it('an escaped quote does not end the string the cut landed in', () => {
    expect(read('{"a":"x","b":"he said \\"yes')).toEqual({ value: { a: 'x' }, cut: true });
  });

  it('words before the object and a cut after: both at once', () => {
    expect(read('Sure!\n```json\n{"sectorCodes":["69.20Z","62.0')).toEqual({ value: { sectorCodes: ['69.20Z'] }, cut: true });
  });
});

describe('no answer to read', () => {
  it('no object at all is NOT_JSON', () => {
    expect(() => read('I cannot answer that.')).toThrow('NOT_JSON');
    expect(() => read('')).toThrow('NOT_JSON');
  });

  it('an object with nothing complete in it is NOT_JSON, never an empty answer', () => {
    expect(() => read('{"sectorCodes":["69.2')).toThrow('NOT_JSON');
    expect(() => read('{"sector')).toThrow('NOT_JSON');
  });

  it('a list where an object was asked is NOT_JSON', () => {
    expect(() => read('["69.20Z"]')).toThrow('NOT_JSON');
  });
});
