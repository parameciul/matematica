// Tests for the grade page script: the topics that the generator wrote stay on
// the page until the data is here, so the page never jumps.
// Run: npm test (do not use node --test tests/ on this machine)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../assets/js/clasa.js', import.meta.url), 'utf8');

const node = (text = '') => ({ text, setAttribute() {}, appendChild() {}, querySelector: () => null });

function open({ topics, loadData }) {
  const head = node('head');
  const page = {
    children: [head, ...topics],
    set textContent(value) { this.children = []; },
    appendChild(child) { this.children.push(child); },
    querySelector(selector) {
      if (selector === '.class-head') return this.children.includes(head) ? head : null;
      if (selector === '.class-head ~ *') return this.children[1] ?? null;
      return null;
    },
  };
  vm.runInNewContext(SOURCE, {
    window: { location: { search: '', hash: '' } },
    URLSearchParams,
    document: { getElementById: () => page, body: { getAttribute: () => '9' } },
    Catalog: { gradeTopics: () => [] },
    Site: { el: (tag, cls, text) => node(text), markGrade() {}, loadData, onLangChange() {} },
    getLang: () => 'ro',
    t: (key) => key,
  });
  return () => page.children.map((child) => child.text);
}

const settled = () => new Promise((resolve) => setImmediate(resolve));
const never = () => new Promise(() => {});
const offline = () => Promise.reject(new Error('offline'));

test('the generated topics stay while the data loads, and when it cannot be read', async () => {
  assert.deepEqual(open({ topics: [node('topic')], loadData: never })(), ['head', 'topic']);
  const failed = open({ topics: [node('topic')], loadData: offline });
  await settled();
  assert.deepEqual(failed(), ['head', 'topic']);
});

test('the data replaces them when it is here', async () => {
  const shown = open({ topics: [node('topic')], loadData: () => Promise.resolve({}) });
  await settled();
  assert.deepEqual(shown(), ['head', 'class.empty']);
});

test('a page with no generated topics still says that it loads, or that it failed', async () => {
  assert.deepEqual(open({ topics: [], loadData: never })(), ['head', 'common.loading']);
  const failed = open({ topics: [], loadData: offline });
  await settled();
  assert.deepEqual(failed(), ['head', 'error.load']);
});
