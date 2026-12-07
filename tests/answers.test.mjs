// Tests for the answer reader (assets/js/answers.js): kinds and comparison.
// Run: npm test (do not use node --test tests/ on this machine)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Answers = require(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'js', 'answers.js'));

const num = (text) => Answers.read('number', text);

test('decimal commas, fractions and leading names read as numbers', () => {
  assert.equal(num('0,7').value, 0.7);
  assert.equal(num('0.7').value, 0.7);
  assert.equal(num('7/10').value, 0.7);
  assert.equal(num('x = 3').value, 3);
  assert.equal(num('AB = 10').value, 10);
  assert.equal(num('a = 1/2').value, 0.5);
});

test('roots and powers compare by value, not by form', () => {
  const root20 = num('√20').value;
  assert.ok(Math.abs(num('2√5').value - root20) < 1e-9);
  assert.ok(Math.abs(num('2sqrt(5)').value - root20) < 1e-9);
  assert.ok(Math.abs(num('2√5 - 4').value - (2 * Math.sqrt(5) - 4)) < 1e-9);
  assert.ok(Math.abs(num('pi/6').value - Math.PI / 6) < 1e-12);
  assert.ok(Math.abs(num('π/6').value - Math.PI / 6) < 1e-12);
  assert.ok(Math.abs(num('-√3').value + Math.sqrt(3)) < 1e-12);
  assert.equal(num('2^10').value, 1024);
});

test('near values pass, far values fail', async () => {
  const item = { kind: 'number', accept: ['0.3333333333'] };
  assert.equal(await Answers.verify(item, '1/3'), true);
  assert.equal(await Answers.verify(item, '0.33'), false);
});

test('separators: ";" keeps decimal commas, "," splits', () => {
  const three = Answers.read('list', '3; -4; 0,7');
  assert.deepEqual(three.values, [3, -4, 0.7]);
  const two = Answers.read('list', '-3, 7');
  assert.deepEqual(two.values, [-3, 7]);
});

test('list order matters, set order and repeats do not', async () => {
  const list = { kind: 'list', accept: ['4; 2'] };
  assert.equal(await Answers.verify(list, '4; 2'), true);
  assert.equal(await Answers.verify(list, '2; 4'), false);
  assert.equal(await Answers.verify(list, 'x = 4; y = 2'), true);
  const set = { kind: 'set', accept: ['{-2; -1; 0; 1; 2; 3}'] };
  assert.equal(await Answers.verify(set, '{3; 2; 1; 0; -1; -2}'), true);
  assert.equal(await Answers.verify(set, '{-2; -2; -1; 0; 1; 2; 3}'), true);
  assert.equal(await Answers.verify(set, '{-2; -1; 0; 1; 2}'), false);
  assert.equal(await Answers.verify(set, 'S = {-2; -1; 0; 1; 2; 3}'), true);
});

test('a fraction inside a set, and the empty set', async () => {
  const item = { kind: 'set', accept: ['{-4; -2/3}'] };
  assert.equal(await Answers.verify(item, '{-4; -2/3}'), true);
  assert.equal(await Answers.verify(item, '{-2/3; -4}'), true);
  assert.equal(await Answers.verify(item, '{-4; -0,666}'), false);
  const empty = { kind: 'set', accept: ['∅'] };
  assert.equal(await Answers.verify(empty, '∅'), true);
  assert.equal(await Answers.verify(empty, '{}'), true);
  assert.equal(await Answers.verify(empty, '{0}'), false);
});

test('intervals: brackets matter, unions match in any order', async () => {
  const item = { kind: 'interval', accept: ['[5; +inf)'] };
  assert.equal(await Answers.verify(item, '[5; +inf)'), true);
  assert.equal(await Answers.verify(item, '(5; +inf)'), false);
  assert.equal(await Answers.verify(item, '[5; +∞)'), true);
  const union = { kind: 'interval', accept: ['(-inf; -5) U (1; +inf)'] };
  assert.equal(await Answers.verify(union, '(1; +inf) U (-inf; -5)'), true);
  assert.equal(await Answers.verify(union, '(-inf; -5)'), false);
  const sol = { kind: 'interval', accept: ['[1; 5]'] };
  assert.equal(await Answers.verify(sol, 'S = [1; 5]'), true);
  assert.equal(await Answers.verify(sol, '[1; 5)'), false);
});

test('text compares after clean-up, with equivalents listed', async () => {
  const item = { kind: 'text', accept: ['2x+1', '1+2x'] };
  assert.equal(await Answers.verify(item, '2x + 1'), true);
  assert.equal(await Answers.verify(item, '2*x+1'), true);
  assert.equal(await Answers.verify(item, '2x+2'), false);
});

test('choice compares the option value, as numbers or as text', async () => {
  const item = { kind: 'choice', accept: ['2^9'] };
  assert.equal(await Answers.verify(item, '2^9'), true);
  assert.equal(await Answers.verify(item, '512'), true);
  assert.equal(await Answers.verify(item, '2^8'), false);
  const words = { kind: 'choice', accept: ['par'] };
  assert.equal(await Answers.verify(words, 'par'), true);
});

test('truefalse takes Adevărat or Fals', async () => {
  const item = { kind: 'truefalse', accept: ['A'] };
  assert.equal(await Answers.verify(item, 'A'), true);
  assert.equal(await Answers.verify(item, 'F'), false);
});

test('perm reads and compares in order, like the second rows of the tables', async () => {
  const item = { kind: 'perm', accept: ['3; 4; 1; 5; 2'] };
  assert.equal(await Answers.verify(item, '3; 4; 1; 5; 2'), true);
  assert.equal(await Answers.verify(item, '3; 4; 1; 2; 5'), false);
  assert.equal(await Answers.verify(item, '3; 4; 1; 5'), false);
  const two = { kind: 'perm', accept: ['2; 1; 3; 3; 2; 1'] };
  assert.equal(await Answers.verify(two, '2; 1; 3; 3; 2; 1'), true);
  assert.equal(await Answers.verify(two, '3; 2; 1; 2; 1; 3'), false);
});

test('grid reads the cells in table order and compares them like a list', async () => {
  const item = { kind: 'grid', accept: ['6; 2; 0; 0; 2; 0; 0; 1; 1; 0'] };
  assert.equal(await Answers.verify(item, '6; 2; 0; 0; 2; 0; 0; 1; 1; 0'), true);
  // Values compare by value: 4/2 is 2, a decimal comma reads with ";".
  assert.equal(await Answers.verify(item, '6; 4/2; 0; 0; 2; 0; 0; 1; 1; 0'), true);
  // One wrong cell, cells in another order, a cell missing: all wrong.
  assert.equal(await Answers.verify(item, '6; 2; 0; 0; 2; 0; 0; 1; 1; 1'), false);
  assert.equal(await Answers.verify(item, '0; 0; 1; 1; 0; 6; 2; 0; 0; 2'), false);
  assert.equal(await Answers.verify(item, '6; 2; 0; 0; 2; 0; 0; 1; 1'), false);
  const decimals = { kind: 'grid', accept: ['0,5; 1,25'] };
  assert.equal(await Answers.verify(decimals, '0,5; 1,25'), true);
});

test('grid rejects a blank or unreadable cell and has an example', () => {
  // The popup joins the boxes with "; ", so a blank box leaves an empty part.
  assert.equal(Answers.read('grid', '6; ; 0').ok, false);
  assert.equal(Answers.read('grid', '6; abc; 0').ok, false);
  assert.equal(Answers.read('grid', '').ok, false);
  assert.ok(Answers.exampleFor('grid').length > 0);
});

test('options compares the value of the picked option', async () => {
  const item = { kind: 'options', accept: ['–'] };
  assert.equal(await Answers.verify(item, '–'), true);
  assert.equal(await Answers.verify(item, '1'), false);
  assert.equal(await Answers.verify(item, 'nu'), false);
  const value = { kind: 'options', accept: ['1'] };
  assert.equal(await Answers.verify(value, '1'), true);
  assert.equal(await Answers.verify(value, '0'), false);
  assert.equal(Answers.read('options', '').ok, false);
  assert.ok(Answers.KINDS.includes('grid') && Answers.KINDS.includes('options'));
});

test('options with parts compares the picked values in part order', async () => {
  const item = { kind: 'options', accept: ['0; 1'] };
  assert.equal(await Answers.verify(item, '0; 1'), true);
  assert.equal(await Answers.verify(item, '0 ;1'), true);
  assert.equal(await Answers.verify(item, '1; 0'), false);
  assert.equal(await Answers.verify(item, '0; 0'), false);
  assert.equal(await Answers.verify(item, '0'), false);
});

test('perm has an example and rejects unreadable text', () => {
  assert.ok(Answers.exampleFor('perm').length > 0);
  assert.equal(Answers.read('perm', 'nu știu').ok, false);
  assert.equal(Answers.read('perm', '').ok, false);
  assert.equal(Answers.read('perm', '3; 4; ghi').ok, false);
});

test('unreadable answers fail every kind with an example', () => {
  for (const kind of ['number', 'list', 'perm', 'set', 'interval']) {
    assert.equal(Answers.read(kind, 'nu știu').ok, false, kind);
    assert.ok(Answers.exampleFor(kind).length > 0, kind);
  }
  // Any words read as text: only the empty answer is unreadable there.
  assert.equal(Answers.read('text', 'nu știu').ok, true);
  assert.equal(Answers.read('text', '').ok, false);
  assert.ok(Answers.exampleFor('text').length > 0);
  assert.equal(Answers.read('number', '').ok, false);
  assert.equal(Answers.read('list', '4; ghi').ok, false);
  assert.equal(Answers.read('interval', '[1; 2').ok, false);
  assert.equal(Answers.read('set', '{1; }').ok, false);
});

test('solutions: every required answer must be given, in any order', async () => {
  const item = { kind: 'list', solutions: 2, accept: ['5; 9; 13', '13; 9; 5'] };
  assert.equal(await Answers.verify(item, '5; 9; 13 | 13; 9; 5'), true);
  assert.equal(await Answers.verify(item, '13; 9; 5 | 5; 9; 13'), true);
  assert.equal(await Answers.verify(item, '5, 9, 13 | 13, 9, 5'), true);
});

test('solutions: one answer, a repeated answer or a wrong answer fails', async () => {
  const item = { kind: 'list', solutions: 2, accept: ['5; 9; 13', '13; 9; 5'] };
  assert.equal(await Answers.verify(item, '5; 9; 13'), false);
  assert.equal(await Answers.verify(item, '5; 9; 13 | 5; 9; 13'), false);
  assert.equal(await Answers.verify(item, '5; 9; 13 | 13; 9; 6'), false);
  assert.equal(await Answers.verify(item, '5; 9; 13 | 13; 9; 5 | 1; 2; 3'), false);
});

test('solutions: readItem reports an unreadable or missing box', () => {
  const item = { kind: 'list', solutions: 2, accept: ['1; 2', '2; 1'] };
  assert.equal(Answers.readItem(item, '1; 2 | abc').ok, false);
  assert.equal(Answers.readItem(item, '1; 2').ok, false);
  assert.equal(Answers.readItem(item, '1; 2 | 2; 1').ok, true);
  assert.equal(Answers.solutionCount(item), 2);
  assert.equal(Answers.solutionCount({ kind: 'list', accept: ['1'] }), 0);
});

test('without solutions a list still accepts either listed order', async () => {
  const item = { kind: 'list', accept: ['5; 9; 13', '13; 9; 5'] };
  assert.equal(await Answers.verify(item, '5; 9; 13'), true);
});

test('complex: the algebraic form and the older "real; imaginary" form', async () => {
  const minusOne = { kind: 'complex', accept: ['-1; 0'] };
  for (const ok of ['-1', '-1+0i', '-1; 0', 'z = -1', '−1', 'i^2', 'i^14']) {
    assert.equal(await Answers.verify(minusOne, ok), true, ok);
  }
  for (const bad of ['1', '-i', '0; -1', '-1; 0; 0', 'abc', 'pi']) {
    assert.equal(await Answers.verify(minusOne, bad), false, bad);
  }
  const minusI = { kind: 'complex', accept: ['0; -1'] };
  for (const ok of ['-i', '0-i', '-1i', '0; -1', 'i^3']) assert.equal(await Answers.verify(minusI, ok), true, ok);
  assert.equal(await Answers.verify(minusI, 'i'), false);
  const z = { kind: 'complex', accept: ['3; 4'] };
  for (const ok of ['3+4i', '4i+3', '3 + 4 i', '3+i*4', 'z = 3+4i', '(1+2i)^2+6']) assert.equal(await Answers.verify(z, ok), true, ok);
  assert.equal(await Answers.verify(z, '3-4i'), false);
});

test('complex: roots, fractions and decimal commas', async () => {
  const root = { kind: 'complex', accept: ['1; √3'] };
  for (const ok of ['1+i√3', '1+√3i', '1+√3*i', '1+sqrt(3)i', '1; √3']) assert.equal(await Answers.verify(root, ok), true, ok);
  const frac = { kind: 'complex', accept: ['1/4; -√3/4'] };
  assert.equal(await Answers.verify(frac, '1/4-√3/4i'), true);
  assert.equal(await Answers.verify(frac, '1/4-(√3/4)i'), true);
  const mixed = { kind: 'complex', accept: ['(1-√3)/2; (1+√3)/2'] };
  assert.equal(await Answers.verify(mixed, '(1-√3)/2+(1+√3)/2i'), true);
  assert.equal(await Answers.verify(mixed, '(1-√3+(1+√3)i)/2'), true);
  const dec = { kind: 'complex', accept: ['0,5; 1,5'] };
  assert.equal(await Answers.verify(dec, '0,5+1,5i'), true);
  assert.equal(await Answers.verify(dec, '1/2+3/2i'), true);
  const division = { kind: 'complex', accept: ['1; -2'] };
  assert.equal(await Answers.verify(division, '(3-i)/(1+i)'), true);
});

test('complex: unreadable answers and several solutions', async () => {
  for (const bad of ['', 'i i +', '1;2;3', '√(-1)', '1/0', '2+3j']) assert.equal(Answers.read('complex', bad).ok, false, bad);
  assert.ok(Answers.exampleFor('complex').length > 0);
  assert.equal(Answers.read('complex', Answers.exampleFor('complex')).ok, true);
  const two = { kind: 'complex', solutions: 2, accept: ['0; 3', '0; -3'] };
  assert.equal(await Answers.verify(two, '-3i|3i'), true);
  assert.equal(await Answers.verify(two, '3i|3i'), false);
  assert.equal(await Answers.verify(two, '3i'), false);
});
