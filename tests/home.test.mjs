// Tests for the home page script: the list and the counts that the generator
// wrote stay on the page until the data is here, so the page never jumps.
// Run: npm test (do not use node --test tests/ on this machine)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../assets/js/home.js', import.meta.url), 'utf8');

function node(children = [], text = '') {
  return {
    children,
    text,
    attrs: {},
    get childElementCount() { return this.children.length; },
    get textContent() { return this.text; },
    set textContent(value) { this.text = value; this.children = []; },
    appendChild(child) { this.children.push(child); },
    getAttribute(name) { return this.attrs[name]; },
  };
}

function open({ box = node(['the generated list']), loadData }) {
  const count = node([], '8 materiale');
  count.attrs['data-count'] = '6';
  const listeners = [];
  vm.runInNewContext(SOURCE, {
    document: {
      getElementById: () => box,
      querySelectorAll: (selector) => (selector === '[data-count]' ? [count] : []),
    },
    Catalog: {
      gradeSummary: () => ({ 6: { count: 9 } }),
      latestMaterials: () => [{ material: 'm', topic: 't' }],
    },
    Site: {
      el: (tag, cls, text) => node([], text ?? ''),
      countLabel: (n) => `${n} materiale`,
      formatDate: String,
      materialRow: () => node([], 'new row'),
      loadData,
      onLangChange: (fn) => listeners.push(fn),
    },
    getLang: () => 'ro',
    t: (key) => key,
  });
  return { box, count, listeners };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('the generated list and counts stay while the data loads', () => {
  const page = open({ loadData: () => new Promise(() => {}) });
  assert.deepEqual(page.box.children, ['the generated list']);
  assert.equal(page.count.textContent, '8 materiale');
  page.listeners.forEach((fn) => fn());
  assert.deepEqual(page.box.children, ['the generated list']);
});

test('the data replaces them when it is here', async () => {
  const page = open({ loadData: () => Promise.resolve({}) });
  await settled();
  assert.equal(page.box.children[0].children[0].textContent, 'new row');
  assert.equal(page.count.textContent, '9 materiale');
});

test('data that cannot be read leaves the generated list', async () => {
  const page = open({ loadData: () => Promise.reject(new Error('offline')) });
  await settled();
  assert.deepEqual(page.box.children, ['the generated list']);
  assert.equal(page.count.textContent, '8 materiale');
});

test('an empty box still says that it loads, or that it failed', async () => {
  const loading = open({ box: node(), loadData: () => new Promise(() => {}) });
  assert.equal(loading.box.children[0].textContent, 'common.loading');
  const failed = open({ box: node(), loadData: () => Promise.reject(new Error('offline')) });
  await settled();
  assert.equal(failed.box.children[0].textContent, 'error.load');
});
