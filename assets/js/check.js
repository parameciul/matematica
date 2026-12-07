// Result checking on material pages: one exercise at a time, green or red.
// The buttons are added here, so without JavaScript the page is the same as
// before. The results file loads on the first press, never before. Student
// answers stay in localStorage on this device only; the popup never shows
// the right answer.
(function () {
  'use strict';

  if (!window.Answers) return;
  const main = document.getElementById('material');
  if (!main) return;
  const uid = main.getAttribute('data-id');
  const name = main.getAttribute('data-name');
  const version = main.getAttribute('data-results');
  if (!uid || !name || !version) return;

  const root = document.body.getAttribute('data-root') || '';
  const storeKey = `matematica.checks.${uid}`;
  const STORE_PREFIX = 'matematica.checks.';
  const SYMBOLS = ['√', 'π', '∞', '∪', '∅', ';', '{', '}', '[', ']', '(', ')'];

  let items = null; // the loaded results, null until the first press
  let opener = null;

  function loadSaved() {
    try {
      const raw = window.localStorage.getItem(storeKey);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || String(saved.v) !== version || !saved.items) return null;
      return saved.items;
    } catch (e) {
      return null;
    }
  }

  function storeAll(value) {
    try {
      if (value) window.localStorage.setItem(storeKey, JSON.stringify(value));
      else window.localStorage.removeItem(storeKey);
    } catch (e) {
      // Storage can be blocked (private mode); the check still works.
    }
  }

  function remember(key, entry) {
    const saved = loadSaved() || {};
    saved[key] = entry;
    storeAll({ v: version, items: saved });
    refreshReset();
  }

  function keyLabel(key) {
    const m = /^(\d+)([a-z])?$/.exec(key);
    if (!m) return key;
    return m[2] ? `${m[1]} ${m[2]})` : m[1];
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // --- Page marks -----------------------------------------------------------

  // The button is tagged with its exercise key because it does not always
  // live inside its box: a choice button sits at the end of the question
  // paragraph above the options (see placeButton).
  function buttonFor(key) {
    return main.querySelector(`.check-btn[data-check-for="${key}"]`);
  }

  function clearMark(box) {
    box.querySelectorAll('.check-chip').forEach((n) => n.remove());
    const key = box.getAttribute('data-ex');
    const btn = key ? buttonFor(key) : null;
    if (btn && btn.parentNode && btn.parentNode !== box)
      btn.parentNode.querySelectorAll('.check-chip').forEach((n) => n.remove());
    box.querySelectorAll('.check-ok, .check-bad').forEach((n) => n.classList.remove('check-ok', 'check-bad'));
  }

  function markChoice(box, index, ok) {
    clearMark(box);
    const options = choiceOptions(box);
    if (options[index]) options[index].classList.add(ok ? 'check-ok' : 'check-bad');
  }

  // The chip repeats the answer next to the button. A grid answer is a whole
  // table, too long for a chip: it saves an empty label (c) and shows the mark
  // only. The label comes from the saved entry, because the results file is
  // not loaded yet when the marks come back on page load.
  function markText(box, label, ok, btn) {
    clearMark(box);
    const chip = el('span', `badge check-chip ${ok ? 'badge-fise' : 'badge-teste'}`, `${label} ${ok ? '✓' : '✗'}`.trim());
    btn.after(chip);
  }

  function choiceOptions(box) {
    const list = box.matches('ul.choices') ? box : box.querySelector('ul.choices');
    return list ? Array.from(list.querySelectorAll('li')) : [];
  }

  function applySaved() {
    const saved = loadSaved();
    if (!saved) return;
    main.querySelectorAll('[data-ex]').forEach((box) => {
      const key = box.getAttribute('data-ex');
      const entry = saved[key];
      if (!entry) return;
      const btn = buttonFor(key);
      if (entry.pick !== undefined) markChoice(box, entry.pick, entry.ok);
      else if (entry.a !== undefined && btn) markText(box, entry.c !== undefined ? chipText(entry.c) : entry.a, entry.ok, btn);
    });
    refreshReset();
  }

  function refreshReset() {
    const reset = document.getElementById('check-reset');
    if (!reset) return;
    const saved = loadSaved();
    reset.hidden = !saved || Object.keys(saved).length === 0;
  }

  // --- Popup ----------------------------------------------------------------

  let dialog = null;
  let verdict = null;
  let body = null;
  let titleEl = null;
  // A correct answer closes the dialog by itself after a moment. The id is
  // kept so a re-open, an Escape or a Renunță can cancel a pending close.
  let closeTimer = null;

  const CLOSE_AFTER = 1100;

  function cancelClose() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function ensureDialog() {
    if (dialog) return;
    dialog = el('dialog', 'check-dialog');
    titleEl = el('h2', 'check-title');
    titleEl.id = 'check-title';
    dialog.setAttribute('aria-labelledby', 'check-title');
    body = el('div', 'check-body');
    verdict = el('p', 'check-verdict');
    verdict.setAttribute('aria-live', 'polite');
    const row = el('div', 'check-row');
    const submit = el('button', 'button check-submit', t('check.submit'));
    submit.type = 'button';
    const cancel = el('button', 'chip check-cancel', t('check.cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => dialog.close());
    row.appendChild(submit);
    row.appendChild(cancel);
    dialog.appendChild(titleEl);
    dialog.appendChild(body);
    dialog.appendChild(verdict);
    dialog.appendChild(row);
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => {
      cancelClose();
      if (opener && opener.isConnected) opener.focus();
      opener = null;
    });
    submit.addEventListener('click', onSubmit);
  }

  function say(text, kind) {
    verdict.textContent = text;
    verdict.setAttribute('data-kind', kind);
  }

  function openFor(box, key) {
    ensureDialog();
    cancelClose();
    opener = buttonFor(key);
    titleEl.textContent = t('check.exercise').replace('{key}', keyLabel(key));
    body.textContent = '';
    say('', 'none');
    dialog.dataset.key = key;
    const item = items ? items[key] : null;
    const kind = item ? item.kind : null;
    if (kind === 'choice') {
      const options = choiceOptions(box);
      options.forEach((li, i) => {
        const label = el('label', 'check-option');
        const radio = el('input');
        radio.type = 'radio';
        radio.name = `check-${uid}-${key}`;
        radio.value = String(i);
        label.appendChild(radio);
        const math = el('span', 'check-option-math');
        math.innerHTML = li.innerHTML;
        label.appendChild(math);
        body.appendChild(label);
      });
    } else if (kind === 'truefalse') {
      [['A', t('check.true')], ['F', t('check.false')]].forEach(([value, text]) => {
        const label = el('label', 'check-option');
        const radio = el('input');
        radio.type = 'radio';
        radio.name = `check-${uid}-${key}`;
        radio.value = value;
        label.appendChild(radio);
        label.appendChild(el('span', null, text));
        body.appendChild(label);
      });
    } else if (kind === 'options') {
      openOptions(body, key, item);
    } else if (kind === 'grid') {
      openGrid(body, box, item);
    } else if (kind === 'perm' && permSizes(item).length) {
      // The table template replaces the single text field (and its symbol
      // buttons: a second row holds plain numbers only).
      openPerm(body, item);
    } else if (kind) {
      const count = window.Answers.solutionCount(item) || 1;
      let lastField = null;
      if (count > 1) body.appendChild(el('p', 'check-example', t('check.solutionsHelp').replace('{n}', String(count))));
      for (let i = 0; i < count; i++) {
        const field = el('input', 'check-field');
        field.type = 'text';
        field.autocomplete = 'off';
        field.spellcheck = false;
        field.setAttribute('aria-label', count > 1 ? t('check.solutionN').replace('{n}', String(i + 1)) : t('check.answer'));
        field.placeholder = count > 1 ? `${t('check.solutionN').replace('{n}', String(i + 1))}: ${window.Answers.exampleFor(kind)}` : window.Answers.exampleFor(kind);
        field.addEventListener('focus', () => { lastField = field; });
        body.appendChild(field);
      }
      const field = { get current() { return lastField || body.querySelector('.check-field'); } };
      const example = el('p', 'check-example', t('check.example').replace('{example}', window.Answers.exampleFor(kind)));
      body.appendChild(example);
      const syms = el('div', 'check-syms');
      (kind === 'complex' ? ['i', ...SYMBOLS] : SYMBOLS).forEach((s) => {
        const btn = el('button', 'sym', s);
        btn.type = 'button';
        btn.addEventListener('click', () => typeAt(field.current, s));
        syms.appendChild(btn);
      });
      body.appendChild(syms);
      if (item.hint) {
        // Hints may hold $…$ math; the render below handles them like the article.
        const hint = el('p', 'check-hint', item.hint[getLang()] || item.hint.ro || '');
        body.appendChild(hint);
      }
    }
    if (window.Site) window.Site.renderMath(body);
    dialog.showModal();
    const first = body.querySelector('input');
    if (first) first.focus();
  }

  function typeAt(field, text) {
    const s = field.selectionStart == null ? field.value.length : field.selectionStart;
    const e = field.selectionEnd == null ? s : field.selectionEnd;
    field.value = field.value.slice(0, s) + text + field.value.slice(e);
    field.focus();
    field.setSelectionRange(s + text.length, s + text.length);
  }

  // Options: one radio group, or one group per part (each named by its
  // position only, like "the first simple proposition": naming the parts
  // themselves would give the answer away).
  function optionsParts(item) {
    return Array.isArray(item.parts) && item.parts.length ? item.parts : null;
  }

  function optionsGroup(key, i) {
    return i === null ? `check-${uid}-${key}` : `check-${uid}-${key}-${i}`;
  }

  function openOptions(host, key, item) {
    const options = Array.isArray(item.options) ? item.options : [];
    const group = (into, name) => {
      options.forEach((opt, i) => {
        const label = el('label', 'check-option');
        const radio = el('input');
        radio.type = 'radio';
        radio.name = name;
        radio.value = String(i);
        label.appendChild(radio);
        const text = opt && opt.label ? opt.label[getLang()] || opt.label.ro || '' : '';
        label.appendChild(el('span', null, text || String(opt && opt.value)));
        into.appendChild(label);
      });
    };
    const parts = optionsParts(item);
    if (!parts) {
      group(host, optionsGroup(key, null));
      return;
    }
    parts.forEach((part, i) => {
      const wrap = el('div', 'check-part');
      wrap.setAttribute('role', 'radiogroup');
      const title = el('p', 'check-part-title', (part && (part[getLang()] || part.ro)) || '');
      title.id = `check-part-${key}-${i}`;
      wrap.setAttribute('aria-labelledby', title.id);
      wrap.appendChild(title);
      const row = el('div', 'check-part-options');
      group(row, optionsGroup(key, i));
      wrap.appendChild(row);
      host.appendChild(wrap);
    });
  }

  // The chip text: a plain string, or { ro, en } so both pages of a material
  // (they share one saved entry) show it in their own language.
  function chipText(c) {
    if (c && typeof c === 'object') return c[getLang()] || c.ro || '';
    return String(c);
  }

  // A grid: the table right after the exercise line, copied into the popup
  // with one box per empty cell. The boxes read back in DOM order (row by
  // row), the order of the accept strings. The copy keeps the math the page
  // already rendered.
  function gridTable(box) {
    const next = box.nextElementSibling;
    return next && next.tagName === 'TABLE' ? next : null;
  }

  function openGrid(host, box, item) {
    const table = gridTable(box);
    if (!table) return;
    host.appendChild(el('p', 'check-example', t('check.gridHelp')));
    if (item.hint) {
      // Hints may hold $…$ math; the render in openFor handles them.
      host.appendChild(el('p', 'check-hint', item.hint[getLang()] || item.hint.ro || ''));
    }
    const copy = table.cloneNode(true);
    copy.removeAttribute('id');
    copy.querySelectorAll('.check-btn, .check-chip').forEach((n) => n.remove());
    Array.from(copy.rows).forEach((row, r) => {
      Array.from(row.cells).forEach((cell, c) => {
        if (cell.tagName !== 'TD' || cell.textContent.trim() || cell.children.length) return;
        const inp = el('input', 'perm-cell grid-cell');
        inp.type = 'text';
        inp.autocomplete = 'off';
        inp.spellcheck = false;
        inp.setAttribute('aria-label', t('check.gridCell').replace('{r}', String(r + 1)).replace('{c}', String(c + 1)));
        cell.appendChild(inp);
      });
    });
    const wrap = el('div', 'grid-wrap');
    wrap.appendChild(copy);
    host.appendChild(wrap);
  }

  // A permutation in two-line notation: the tables the answer is written in,
  // with the first row fixed (1..n) and one small box per value of the second
  // row. Plain numbers before the tables (like k in "first k, then σ¹⁰⁰") get
  // their own boxes in front. The boxes read back in DOM order, so the joined
  // text matches the accept strings ("3; 4; 1; 5; 2").
  function permSizes(item) {
    const sizes = Array.isArray(item.sizes) ? item.sizes : [];
    return sizes.filter((n) => Number.isInteger(n) && n >= 2);
  }

  function permBox(label) {
    const inp = el('input', 'perm-cell');
    inp.type = 'text';
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.setAttribute('inputmode', 'numeric');
    inp.setAttribute('aria-label', label);
    return inp;
  }

  function openPerm(host, item) {
    const sizes = permSizes(item);
    const prefix = Number.isInteger(item.prefix) && item.prefix > 0 ? item.prefix : 0;
    host.appendChild(el('p', 'check-example', t('check.permHelp')));
    if (item.hint) {
      // Hints may hold $…$ math; the render below handles them like the article.
      host.appendChild(el('p', 'check-hint', item.hint[getLang()] || item.hint.ro || ''));
    }
    if (prefix > 0) {
      const row = el('div', 'perm-prefix');
      for (let i = 0; i < prefix; i++) {
        row.appendChild(permBox(t('check.permValue').replace('{n}', String(i + 1))));
      }
      host.appendChild(row);
    }
    const list = el('div', 'perm-list');
    sizes.forEach((n, ti) => {
      const wrap = el('div', 'perm-item');
      const caption = t('check.permTable').replace('{n}', String(ti + 1));
      if (sizes.length > 1) wrap.appendChild(el('p', 'perm-cap', caption));
      const grid = el('div', 'perm-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', caption);
      for (let c = 0; c < n; c++) {
        const col = el('div', 'perm-col');
        col.appendChild(el('span', 'perm-top', String(c + 1)));
        col.appendChild(permBox(
          t('check.permCell').replace('{t}', String(ti + 1)).replace('{n}', String(c + 1))
        ));
        grid.appendChild(col);
      }
      wrap.appendChild(grid);
      list.appendChild(wrap);
    });
    host.appendChild(list);
  }

  function currentAnswer(key, item) {
    if (item.kind === 'choice') {
      const checked = body.querySelector('input[type="radio"]:checked');
      if (!checked) return null;
      const box = main.querySelector(`[data-ex="${key}"]`);
      const options = box ? choiceOptions(box) : [];
      const li = options[Number(checked.value)];
      return li ? { value: li.getAttribute('data-value') || '', pick: Number(checked.value) } : null;
    }
    if (item.kind === 'truefalse') {
      const checked = body.querySelector('input[type="radio"]:checked');
      return checked ? { value: checked.value } : null;
    }
    if (item.kind === 'options') {
      const options = Array.isArray(item.options) ? item.options : [];
      const parts = optionsParts(item);
      const picked = [];
      for (const i of parts ? parts.map((p, n) => n) : [null]) {
        const checked = body.querySelector(`input[name="${optionsGroup(key, i)}"]:checked`);
        const opt = checked ? options[Number(checked.value)] : null;
        if (!opt) return null; // every group needs a pick
        picked.push(opt);
      }
      const value = picked.map((o) => String(o.value)).join('; ');
      const one = picked.length === 1 ? picked[0] : null;
      return { value, chip: one && one.chip ? { ro: one.chip.ro, en: one.chip.en } : value };
    }
    if (item.kind === 'grid') {
      const inputs = Array.from(body.querySelectorAll('input.grid-cell'));
      if (!inputs.length) return null;
      const parts = inputs.map((i) => i.value.trim());
      return { value: parts.join('; '), incomplete: parts.some((p) => !p) };
    }
    if (item.kind === 'perm' && body.querySelector('input.perm-cell')) {
      // DOM order is answer order: plain boxes first, then the tables.
      const inputs = Array.from(body.querySelectorAll('input.perm-cell'));
      const parts = inputs.map((i) => i.value.trim());
      return { value: parts.join('; '), incomplete: parts.some((p) => !p) };
    }
    const fields = Array.from(body.querySelectorAll('.check-field'));
    if (!fields.length) return null;
    if (fields.length > 1) {
      const parts = fields.map((f) => f.value.trim());
      return { value: parts.join(' | '), incomplete: parts.some((p) => !p) };
    }
    return { value: fields[0].value };
  }

  async function ensureItems() {
    // No latch on failure: "try again later" must mean the next press really
    // fetches again, so a student who was offline is not stuck until a reload.
    if (items) return items;
    try {
      const res = await fetch(`${root}data/results/${name}.json?v=${encodeURIComponent(version)}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      items = data && data.items ? data.items : null;
      if (!items) throw new Error('no items');
    } catch (e) {
      items = null;
    }
    if (items) {
      // An item missing from the file gets no button.
      main.querySelectorAll('[data-ex]').forEach((box) => {
        const key = box.getAttribute('data-ex');
        const item = items[key];
        if (!item || item.check === false) {
          const btn = buttonFor(key);
          if (btn) btn.remove();
          clearMark(box);
        }
      });
    }
    return items;
  }

  async function onCheck(event) {
    const btn = event.currentTarget;
    const key = btn.getAttribute('data-check-for');
    const box = key ? main.querySelector(`[data-ex="${key}"]`) : null;
    if (!box || !key) return;
    ensureDialog();
    // The first press loads the file; nothing loads before that.
    const found = await ensureItems();
    if (!found) {
      opener = btn;
      cancelClose();
      titleEl.textContent = t('check.exercise').replace('{key}', keyLabel(key));
      body.textContent = '';
      say(t('check.offline'), 'error');
      dialog.dataset.key = '';
      dialog.showModal();
      return;
    }
    openFor(box, key);
  }

  async function onSubmit() {
    // A pending auto-close means this answer was already accepted: a second
    // press must not run the check again.
    if (closeTimer) return;
    const key = dialog.dataset.key;
    if (!key || !items || !items[key]) return;
    const item = items[key];
    const box = main.querySelector(`[data-ex="${key}"]`);
    if (!box) return;
    const given = currentAnswer(key, item);
    if (!given) {
      // Radio kinds with nothing picked: say so instead of doing nothing.
      say(t('check.pick'), 'error');
      return;
    }
    if (given.incomplete) {
      say(t('check.fillAll'), 'error');
      return;
    }
    const read = window.Answers.readItem(item, given.value);
    if (!read.ok) {
      say(t('check.unreadable').replace('{example}', window.Answers.exampleFor(item.kind)), 'error');
      return;
    }
    const ok = await window.Answers.verify(item, given.value);
    const btn = buttonFor(key);
    if (item.kind === 'choice') {
      markChoice(box, given.pick, ok);
      remember(key, { pick: given.pick, ok });
    } else if (item.kind === 'grid') {
      if (btn) markText(box, '', ok, btn);
      remember(key, { a: given.value, ok, c: '' });
    } else if (item.kind === 'options') {
      if (btn) markText(box, chipText(given.chip), ok, btn);
      remember(key, { a: given.value, ok, c: given.chip });
    } else {
      if (btn) markText(box, given.value, ok, btn);
      remember(key, { a: given.value, ok });
    }
    if (ok) {
      say(`${t('check.ok')} ✓`, 'ok');
      // The green chip is on the page already, so there is nothing left to do
      // here. Closing by itself saves a press; the pause is long enough to
      // read the word first.
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (dialog.open) dialog.close();
      }, CLOSE_AFTER);
    } else {
      say(`${t('check.retry')} ✗`, 'bad');
      const again = el('button', 'chip check-again', t('check.tryAgain'));
      again.type = 'button';
      again.addEventListener('click', () => {
        say('', 'none');
        const field = body.querySelector('.check-field, input.perm-cell');
        if (field) field.focus();
        again.remove();
      });
      verdict.appendChild(el('span', null, ' '));
      verdict.appendChild(again);
    }
  }

  function clearAllStored() {
    try {
      const doomed = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.indexOf(STORE_PREFIX) === 0) doomed.push(k);
      }
      doomed.forEach((k) => window.localStorage.removeItem(k));
    } catch (e) {
      storeAll(null);
    }
  }

  // --- Wiring ---------------------------------------------------------------

  function placeButton(box, btn) {
    // A whole exercise is usually `<li data-ex="1"><p>…</p></li>`: appending
    // the button to the `<li>` drops it on its own line under the paragraph,
    // costing a full row per exercise. Appending it to the last paragraph
    // keeps it on the same line as the text, like the `<p data-ex>` case.
    // A choice box `<ul class="choices" data-ex>` follows its question
    // paragraph: the button goes at the end of that line, above the options,
    // instead of costing a row under them.
    // Never move into a paragraph that is itself an answer box: nested
    // boxes would mix two buttons in one paragraph and misroute clicks.
    if (box.tagName === 'UL') {
      const prev = box.previousElementSibling;
      if (
        prev &&
        prev.tagName === 'P' &&
        !prev.hasAttribute('data-ex') &&
        !prev.querySelector('[data-ex]')
      ) {
        prev.appendChild(btn);
        return;
      }
    }
    const last = box.lastElementChild;
    if (
      last &&
      last.tagName === 'P' &&
      box.tagName !== 'P' &&
      !last.hasAttribute('data-ex') &&
      !last.querySelector('[data-ex]')
    )
      last.appendChild(btn);
    else box.appendChild(btn);
  }

  main.querySelectorAll('[data-ex]').forEach((box) => {
    const btn = el('button', 'check-btn', t('check.verify'));
    btn.type = 'button';
    btn.setAttribute('data-check-for', box.getAttribute('data-ex'));
    btn.addEventListener('click', onCheck);
    placeButton(box, btn);
  });
  applySaved();

  const reset = document.getElementById('check-reset');
  if (reset) {
    let resetDialog = null;
    let resetOpener = null;

    function ensureResetDialog() {
      if (resetDialog) return;
      resetDialog = el('dialog', 'check-dialog');
      const title = el('h2', 'check-title', t('check.resetTitle'));
      title.id = 'check-reset-title';
      resetDialog.setAttribute('aria-labelledby', 'check-reset-title');
      const body = el('div', 'check-body');
      const labelThis = el('label', 'check-option');
      const radioThis = el('input');
      radioThis.type = 'radio';
      radioThis.name = `check-reset-scope-${uid}`;
      radioThis.value = 'this';
      radioThis.checked = true;
      labelThis.appendChild(radioThis);
      labelThis.appendChild(el('span', null, t('check.resetThis')));
      const labelAll = el('label', 'check-option');
      const radioAll = el('input');
      radioAll.type = 'radio';
      radioAll.name = `check-reset-scope-${uid}`;
      radioAll.value = 'all';
      labelAll.appendChild(radioAll);
      labelAll.appendChild(el('span', null, t('check.resetAll')));
      body.appendChild(labelThis);
      body.appendChild(labelAll);
      const row = el('div', 'check-row');
      const del = el('button', 'button check-submit', t('check.resetDelete'));
      del.type = 'button';
      const cancel = el('button', 'chip check-cancel', t('check.cancel'));
      cancel.type = 'button';
      cancel.addEventListener('click', () => resetDialog.close());
      row.appendChild(del);
      row.appendChild(cancel);
      resetDialog.appendChild(title);
      resetDialog.appendChild(body);
      resetDialog.appendChild(row);
      document.body.appendChild(resetDialog);
      resetDialog.addEventListener('close', () => {
        if (resetOpener && resetOpener.isConnected) resetOpener.focus();
        resetOpener = null;
      });
      del.addEventListener('click', () => {
        const all = resetDialog.querySelector('input[value="all"]').checked;
        if (all) clearAllStored();
        else storeAll(null);
        main.querySelectorAll('[data-ex]').forEach(clearMark);
        refreshReset();
        resetDialog.close();
      });
    }

    reset.addEventListener('click', () => {
      ensureResetDialog();
      const thisRadio = resetDialog.querySelector('input[value="this"]');
      if (thisRadio) thisRadio.checked = true;
      resetOpener = reset;
      resetDialog.showModal();
    });
    refreshReset();
  }
})();
