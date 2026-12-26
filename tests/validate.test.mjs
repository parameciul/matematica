// Tests for the site validator: the real site passes, broken copies fail with a clear message.
// Run: npm test (do not use node --test tests/ on this machine)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { writeSite } from '../tools/build_pages.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const VALIDATOR = join(REPO, 'tests', 'validate.mjs');
// Local work files that are not part of the site. video/, docs/, .claude/
// and .superpowers/ are also skipped: the validator never reads them (walk
// skips dot-dirs, docs, tests and tools; the generator only reads data,
// pages and assets), but copying them costs ~0.5s per test (video/ alone is
// ~300MB in ~7000 files).
const SKIP = [/\.git([/\\]|$)/, /\.worker-dist/, /\.wrangler([/\\]|$)/, /\.work([/\\]|$)/, /\.venv([/\\]|$)/, /__pycache__/, /\.pytest_cache/, /SEO Improvements plan\.md$/,
  /[\\/]video([/\\]|$)/, /[\\/]docs([/\\]|$)/, /[\\/]\.claude([/\\]|$)/, /[\\/]\.superpowers([/\\]|$)/];
const skipPath = (src) => !SKIP.some((re) => re.test(src));
const SAMPLE = 'sample-material';
const SAMPLE_UID = '9901';
const SAMPLE_NAME = `${SAMPLE}-${SAMPLE_UID}`;
const SAMPLE_PAGE = `materiale/${SAMPLE_NAME}.html`;
const SAMPLE_EN_PAGE = `en/materiale/${SAMPLE_NAME}.html`;
const SAMPLE_PDF = `materiale/pdf/${SAMPLE_NAME}.pdf`;

function run(root) {
  const res = spawnSync(process.execPath, [VALIDATOR], {
    env: { ...process.env, SITE_ROOT: root },
    encoding: 'utf8',
  });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

function editData(dir, fn) {
  const file = join(dir, 'data', 'materials.source.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  fn(data);
  writeFileSync(file, JSON.stringify(data, null, 2));
}

const sample = (data) => data.materials.find((m) => m.uid === SAMPLE_UID);

// One extra topic, material, pages and PDF, so the tests do not depend on the
// real content. The pages are written by the generator, like real ones.
function addSample(dir) {
  editData(dir, (data) => {
    data.topics.push({ id: 'sample-topic', grade: 9, title: { ro: 'Temă de test', en: 'Test topic' } });
    data.materials.push({
      slug: SAMPLE,
      uid: SAMPLE_UID,
      topic: 'sample-topic',
      kind: 'teorie',
      title: { ro: 'Material de test', en: 'Test material' },
      published: '2026-09-14',
      description: {
        ro: 'Material de test pentru validarea generatorului de pagini, cu teorie și exerciții.',
        en: 'Test material for checking the static page generator, with theory and exercises.',
      },
      summary: {
        ro: 'Material de test pentru validarea generatorului de pagini: rezumatul paginii de teorie, cu ideea principală și structura lecției pentru elevi.',
        en: 'Test material for checking the static page generator: the summary of the theory page, with the main idea and the structure of the lesson for students.',
      },
      faq: [
        {
          q: { ro: 'Întrebare de probă pentru pagina de test?', en: 'Sample question for the test page?' },
          a: { ro: 'Răspuns de probă pentru pagina de test, suficient de lung pentru regulile validatorului.', en: 'Sample answer for the test page, long enough to satisfy the site validator rules.' },
        },
      ],
      pdf: SAMPLE_PDF,
      youtube: null,
      keywords: { ro: ['test', 'clasa a 9-a', 'clasa 9'], en: ['test', 'grade 9'] },
    });
    data.nextUid = Number(SAMPLE_UID) + 1;
  });
  mkdirSync(join(dir, 'materiale', 'pdf'), { recursive: true });
  writeFileSync(join(dir, SAMPLE_PDF), '%PDF-1.4\n%%EOF\n');
  writeSite(dir);
}

function withSite(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  try {
    // Every test starts from the same pristine template (repo + sample +
    // generated pages, built once). This saves a full writeSite (~1s) per
    // test; failing tests never regenerate, passing ones call writeSite
    // themselves after mutating (e.g. addGridResult below).
    cpSync(templateDir(), dir, { recursive: true });
    mutate(dir);
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Pristine template for withSite: built once per test process, removed when
// the file's tests finish. Per-test copies stay on the same drive (tmpdir),
// which is faster than copying from the repo on another drive.
let template = null;
function templateDir() {
  if (template && existsSync(template)) return template;
  template = mkdtempSync(join(tmpdir(), 'site-template-'));
  cpSync(REPO, template, { recursive: true, filter: skipPath });
  addSample(template);
  return template;
}

after(() => {
  if (template) rmSync(template, { recursive: true, force: true });
  template = null;
});

function editFile(dir, rel, fn) {
  const file = join(dir, rel);
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  assert.notEqual(after, before, `test setup did not change ${rel}`);
  writeFileSync(file, after);
}

function expectFailure(result, pattern) {
  assert.equal(result.code, 1, `expected failure, got:\n${result.out}`);
  assert.match(result.out, pattern);
}

const addToArticle = (html) => (s) => s.replace('</article>', `${html}</article>`);

test('the real site passes', () => {
  const result = run(REPO);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /PASS/);
});

test('a copy with a sample material passes', () => {
  const result = withSite(() => {});
  assert.equal(result.code, 0, result.out);
});

test('invalid JSON fails', () => {
  expectFailure(withSite((dir) => writeFileSync(join(dir, 'data', 'materials.source.json'), '{')), /not valid JSON/);
});

test('topic grade outside 5-12 fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { d.topics.at(-1).grade = 13; })), /grade must be an integer 5-12/);
});

test('duplicate topic id fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { d.topics.push({ ...d.topics.at(-1) }); })), /duplicate topic id/);
});

test('duplicate material uid fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { d.materials.push({ ...sample(d) }); })), /duplicate uid/);
});

test('uid that starts with zero or is too short fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).uid = '0999'; })), /uid must be 4 or more digits/);
});

test('slug with capitals or diacritics fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).slug = 'Fracții'; })), /slug must be lowercase/);
});

test('nextUid behind an existing uid fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { d.nextUid = Number(SAMPLE_UID); })), /must be larger than every uid/);
});

test('a uid in both materials and retired fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.retired.push({ uid: SAMPLE_UID, slug: SAMPLE, removed: '2026-09-01', replacedBy: null }); })),
    /appears both in materials and in retired/,
  );
});

test('retired row without a real removal date fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.retired.push({ uid: '9888', slug: 'veche-fisa', removed: 'ieri', replacedBy: null }); })),
    /removed must be a real date/,
  );
});

test('supersedes naming an unknown uid fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).supersedes = '9999'; })), /does not name a live or retired uid/);
});

test('a superseded material whose page is still indexable fails', () => {
  // The empty-article sample pages are already noindex; supersede a real,
  // filled material instead so its indexable pages trigger the rule.
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.materials[0].supersedes = d.materials[1].uid; })),
    /superseded material must be noindex/,
  );
});

test('hidden that is not true fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).hidden = 'yes'; })), /hidden must be true/);
});

test('visibleFrom with a bad shape fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).visibleFrom = '2026-09-21 08:00'; })), /visibleFrom must be/);
});

test('visibleFrom with the wrong offset fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).visibleFrom = '2026-09-21T08:00:00+02:00'; })), /visibleFrom must be/);
});

test('visibleFrom in the spring gap fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).visibleFrom = '2027-03-28T03:30:00+03:00'; })), /visibleFrom must be/);
});

test('hidden and visibleFrom together fail', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).hidden = true; sample(d).visibleFrom = '2026-09-21T08:00:00+03:00'; })),
    /never appear together/,
  );
});

test('a hidden material whose page is still indexable fails', () => {
  // The empty-article sample pages are already noindex; hide a real, filled
  // material instead so its indexable pages trigger the rule.
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.materials[0].hidden = true; })),
    /not-visible material must be noindex/,
  );
});

test('a hidden material without 302 lines fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.materials[0].hidden = true; })),
    /_redirects: missing/,
  );
});

test('a public JSON holding a hidden material fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { d.materials[0].hidden = true; })),
    /must not reach the browser/,
  );
});

test('_routes.json with another route fails', () => {
  expectFailure(
    withSite((dir) => writeFileSync(join(dir, '_routes.json'), JSON.stringify({ version: 1, include: ['/tm25mlg/api/*', '/*'], exclude: [] }))),
    /include must be exactly/,
  );
});

test('a class code on the admin page fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'tm25mlg/index.html', (s) => s.replace('Materiale</h1>', 'Materiale 9R2</h1>'))),
    /class code like "9R2"/,
  );
});

// Gives the sample material results with one grid check: the table to fill in
// comes right after the line that carries data-ex.
const GRID_TABLE = '<p data-ex="1">Completați tabelul.</p>\n<table><thead><tr><th>$x$</th><th>$0$</th><th>$1$</th></tr></thead>'
  + '<tbody><tr><td>$x + 1$</td><td></td><td></td></tr></tbody></table>\n';

function addGridResult(dir, article) {
  editData(dir, (data) => { sample(data).results = { version: 1, checks: 1 }; });
  mkdirSync(join(dir, 'data', 'results'), { recursive: true });
  writeFileSync(join(dir, 'data', 'results', `${SAMPLE_NAME}.json`), JSON.stringify({
    uid: SAMPLE_UID,
    version: 1,
    items: { 1: { kind: 'grid', show: '$1,\\ 2$', accept: ['1; 2'] } },
  }, null, 2));
  writeFileSync(join(dir, 'tm25mlg', 'raspunsuri', `${SAMPLE_NAME}.html`), '<p><strong>1.</strong> $1,\\ 2$</p>\n');
  editFile(dir, SAMPLE_PAGE, addToArticle(article));
  editFile(dir, SAMPLE_EN_PAGE, addToArticle(article));
  // The page shell depends on the article (the check bar), so regenerate last.
  writeSite(dir);
}

test('a grid check with its table right after it passes', () => {
  const result = withSite((dir) => addGridResult(dir, GRID_TABLE));
  assert.equal(result.code, 0, result.out);
});

test('a grid check whose table moved away fails', () => {
  expectFailure(
    withSite((dir) => addGridResult(dir, GRID_TABLE.replace('</p>\n<table>', '</p>\n<p>Altceva.</p>\n<table>'))),
    /data-ex="1" \(grid\) is not followed by a <table>/,
  );
});

test('a grid check whose table lost an empty cell fails', () => {
  expectFailure(
    withSite((dir) => addGridResult(dir, GRID_TABLE.replace('<td></td></tr>', '<td>$5$</td></tr>'))),
    /holds 2 values but the table has 1 empty cells/,
  );
});

test('a missing results page fails', () => {
  expectFailure(
    withSite((dir) => unlinkSync(join(dir, 'tm25mlg', 'rezultate.html'))),
    /Missing required file: tm25mlg\/rezultate\.html/,
  );
});

test('an answer heading on the results page fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'tm25mlg/rezultate.html', (s) => s.replace('Cheia completă</h2>', 'Răspunsuri și indicații</h2>'))),
    /must not include answers/,
  );
});

test('an alias equal to a live material name fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).aliases = [`${d.materials[1].slug}-${d.materials[1].uid}`]; })),
    /equals a live material name/,
  );
});

test('an alias claimed by two materials fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => {
      sample(d).aliases = ['vechi-nume-1234'];
      d.materials.push({ ...sample(d), uid: '9903', slug: 'second-sample', aliases: ['vechi-nume-1234'] });
    })),
    /claimed by both/,
  );
});

test('missing English material title fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { delete sample(d).title.en; })), /title\.en is required/);
});

test('missing English topic title fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { delete d.topics.at(-1).title.en; })), /title\.en is required/);
});

test('missing description fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { delete sample(d).description; })), /description\.ro is required/);
});

test('description that is too short fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).description.ro = 'Prea scurt.'; })), /description\.ro must be 70-160 characters/);
});

test('description that is too long fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).description.en = `x${'y'.repeat(200)}`; })), /description\.en must be 70-160 characters/);
});

test('a theory page without a summary fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { delete sample(d).summary; })), /summary is required on every kind except quiz/);
});

test('a worksheet without a summary fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).kind = 'fisa-lucru'; delete sample(d).summary; })), /summary is required on every kind except quiz/);
});

test('a theory page without an faq fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { delete sample(d).faq; })), /faq is required on every kind except quiz/);
});

test('a worksheet without an faq fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).kind = 'fisa-lucru'; delete sample(d).faq; })), /faq is required on every kind except quiz/);
});

test('a summary that is too short fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).summary.ro = 'Prea scurt.'; })), /summary\.ro must be 120-350 characters/);
});

test('a summary on a quiz fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).kind = 'quiz'; sample(d).pdf = null; sample(d).summary = { ro: 'x', en: 'y' }; })),
    /summary is not shown on a quiz/,
  );
});

test('a hand-written heading id fails', () => {
  expectFailure(
    withSite((dir) => {
      editFile(dir, SAMPLE_PAGE, addToArticle('<h2 id="s9">Secțiune scrisă de mână</h2>'));
      writeSite(dir);
    }),
    /heading ids are generated/,
  );
});

test('an faq answer that is too short fails', () => {
  expectFailure(
    withSite((dir) => {
      editData(dir, (d) => {
        sample(d).faq = [{ q: { ro: 'Întrebare de probă pentru pagina de test?', en: 'Sample question for the test page?' }, a: { ro: 'Prea scurt.', en: 'Too short.' } }];
      });
      writeSite(dir);
    }),
    /faq\[0\]\.a\.ro must be 80-600 characters/,
  );
});

test('an faq on a quiz fails', () => {
  expectFailure(
    withSite((dir) => {
      makeQuiz(dir, '<a href="../clasa.html?c=9">Înapoi</a>');
      editData(dir, (d) => {
        sample(d).faq = [{ q: { ro: 'Întrebare de probă pentru pagina de test?', en: 'Sample question for the test page?' },
          a: { ro: 'Răspuns de probă pentru pagina de test, suficient de lung pentru regulile validatorului.', en: 'Sample answer for the test page, long enough for the validator rules.' } }];
      });
      writeSite(dir);
    }),
    /faq is not shown on a quiz/,
  );
});

test('updated before published fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).updated = '2026-09-01'; })), /updated must not be before published/);
});

test('material with an unknown topic fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).topic = 'nope'; })), /topic "nope" does not exist/);
});

test('unknown kind fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).kind = 'pdf'; })), /kind must be one of/);
});

test('impossible publish date fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).published = '2026-02-30'; })), /published must be a real date/);
});

const CLIP_OK = { id: 'dQw4w9WgXcQ', uploaded: '2026-09-01', duration: 'PT7M31S', title: { ro: 'Modulul', en: 'Absolute value' } };
const withClip = (patch) => (d) => { sample(d).youtube = [{ ...CLIP_OK, ...patch }]; };

test('YouTube as a single object fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).youtube = { ...CLIP_OK }; })), /youtube must be null or a non-empty list/);
});

test('an empty YouTube list fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).youtube = []; })), /youtube must be null or a non-empty list/);
});

test('malformed YouTube id fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ id: 'abc' }))), /youtube\[0\]\.id must be an 11-character YouTube video ID/);
});

test('bad YouTube duration fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ duration: '7:31' }))), /youtube\[0\]\.duration must be an ISO 8601 duration/);
});

test('bad YouTube upload date fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ uploaded: 'tomorrow' }))), /youtube\[0\]\.uploaded must be an ISO date/);
});

test('a clip without an English title fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ title: { ro: 'Modulul' } }))), /youtube\[0\]\.title needs ro and en/);
});

test('a clip with an unknown field fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ chapter: 2 }))), /unknown field "chapter"/);
});

const CLIP_DESC = {
  ro: 'Modulul unui număr real pentru clasa a 9-a: definiția, interpretarea pe axă și un exemplu rezolvat.',
  en: 'The absolute value of a real number for grade 9: the definition, the number line and a worked example.',
};

test('a clip with a description passes', () => {
  const result = withSite((dir) => {
    editData(dir, withClip({ description: CLIP_DESC }));
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('a clip description without English fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ description: { ro: CLIP_DESC.ro } }))), /youtube\[0\]\.description\.en is required/);
});

test('a clip description that is too short fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ description: { ...CLIP_DESC, ro: 'Modulul.' } }))), /youtube\[0\]\.description\.ro must be 70-160 characters/);
});

test('a material with a short seoTitle passes', () => {
  const result = withSite((dir) => {
    editData(dir, (d) => { sample(d).seoTitle = { ro: 'Test: teorie', en: 'Test: theory' }; });
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('an seoTitle over 50 characters fails', () => {
  const long = 'x'.repeat(51);
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).seoTitle = { ro: long, en: 'Test' }; })), /seoTitle\.ro must be at most 50 characters \(is 51\)/);
});

test('an seoTitle without English fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).seoTitle = { ro: 'Test' }; })), /seoTitle\.en is required/);
});

test('an seoTitle with an unknown field fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).seoTitle = { ro: 'Test', en: 'Test', de: 'Test' }; })), /seoTitle: unknown field "de"/);
});

test('a clip with section 0 fails', () => {
  expectFailure(withSite((dir) => editData(dir, withClip({ section: 0 }))), /section must be a whole number from 1/);
});

test('a clip with a dotted section like 2.1 passes', () => {
  const result = withSite((dir) => {
    sampleArticle(dir, '<h2>1. Unu</h2>\n<h3>1.1. Uno</h3>\n<p>a</p>\n<h2>2. Doi</h2>\n<h3>2.1. Uno</h3>\n<p>b</p>', '<h2>1. Unu</h2>\n<h3>1.1. Uno</h3>\n<p>a</p>\n<h2>2. Doi</h2>\n<h3>2.1. Uno</h3>\n<p>b</p>');
    editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: '2.1' }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: '2.1' }]; });
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('a dotted section past the last h3 fails', () => {
  expectFailure(withSite((dir) => {
    sampleArticle(dir, '<h2>1. Unu</h2>\n<h3>1.1. Uno</h3>\n<p>a</p>\n<h2>2. Doi</h2>\n<p>b</p>', '<h2>1. Unu</h2>\n<h3>1.1. Uno</h3>\n<p>a</p>\n<h2>2. Doi</h2>\n<p>b</p>');
    editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: 1 }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: '2.1' }]; });
    writeSite(dir);
  }), /youtube\[1\]\.section 2\.1 but section 2 has 0 <h3>/);
});

test('dotted clip sections going down fail', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: '2.1' }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: 2 }]; })),
    /youtube\[1\]\.section must not be lower than the clip before it/,
  );
});

test('a material with a valid video passes', () => {
  const result = withSite((dir) => {
    editData(dir, withClip({}));
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

// The sample page gets a real article with two sections, then the pages are generated again.
function sampleArticle(dir, roInner, enInner) {
  for (const [rel, inner] of [[SAMPLE_PAGE, roInner], [SAMPLE_EN_PAGE, enInner]]) {
    editFile(dir, rel, (s) => s.replace(/(<article\b[^>]*>)[\s\S]*?(<\/article>)/, `$1${inner}$2`));
  }
}
const TWO_SECTIONS = '<h2>1. Unu</h2>\n<p>a</p>\n<h2>2. Doi</h2>\n<p>b</p>';

test('two clips with the same id fail', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK }, { ...CLIP_OK }]; })), /youtube: clip "dQw4w9WgXcQ" appears twice/);
});

test('clip sections going down fail', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: 2 }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: 1 }]; })),
    /youtube\[1\]\.section must not be lower than the clip before it/,
  );
});

test('a quiz with a clip fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => {
    const quiz = d.materials.find((m) => m.kind === 'quiz');
    quiz.youtube = [{ ...CLIP_OK }];
  })), /youtube must be null for a quiz/);
});

test('a clip section past the last heading fails', () => {
  expectFailure(withSite((dir) => {
    sampleArticle(dir, TWO_SECTIONS, TWO_SECTIONS);
    editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: 1 }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: 3 }]; });
    writeSite(dir);
  }), /youtube\[1\]\.section 3 but the article has 2 <h2>/);
});

test('clips placed in sections pass', () => {
  const result = withSite((dir) => {
    sampleArticle(dir, TWO_SECTIONS, TWO_SECTIONS);
    editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, section: 1 }, { ...CLIP_OK, id: 'aKzam7LMZ_4', section: 2 }]; });
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('a video id that looks like a class code passes', () => {
  const result = withSite((dir) => {
    editData(dir, (d) => { sample(d).youtube = [{ ...CLIP_OK, id: 'abcdefg-9R2' }]; });
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('a generated clip slot the stripper cannot recognise fails', () => {
  expectFailure(withSite((dir) => {
    // Attribute order swapped from what the generator writes: stripClipSlots
    // will not recognise it, so it survives a regenerate self-consistently
    // (the freshness check alone would stay quiet) and must still be caught
    // as a leftover.
    editFile(dir, SAMPLE_PAGE, addToArticle('<div data-generated="clips" class="clip-slot">x</div><!-- /clip-slot -->'));
    writeSite(dir);
  }), /a generated clip slot is left inside the article; run node tools\/build_pages\.mjs/);
});

test('quiz with a PDF fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).kind = 'quiz'; })), /pdf must be null for a quiz/);
});

test('PDF path that does not match the name fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).pdf = 'materiale/pdf/other.pdf'; })), new RegExp(`pdf must be "materiale\\/pdf\\/${SAMPLE_NAME}\\.pdf" or null`));
});

test('missing PDF file fails', () => {
  expectFailure(withSite((dir) => unlinkSync(join(dir, SAMPLE_PDF))), new RegExp(`missing file materiale\\/pdf\\/${SAMPLE_NAME}\\.pdf`));
});

test('PDF file that is not a PDF fails', () => {
  expectFailure(withSite((dir) => writeFileSync(join(dir, SAMPLE_PDF), '<html>')), /is not a PDF file/);
});

test('PDF file not in the data fails', () => {
  expectFailure(withSite((dir) => writeFileSync(join(dir, 'materiale', 'pdf', 'extra.pdf'), '%PDF-1.4')), /materiale\/pdf\/extra\.pdf: not listed/);
});

test('import.pdf with a value that is neither source nor generated fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).import = { date: '2026-09-20', workflow: 2, pdf: 'fax' }; })), /import\.pdf must be "source" or "generated"/);
});

test('a generated import.pdf passes', () => {
  const result = withSite((dir) => {
    editData(dir, (d) => { sample(d).import = { date: '2026-09-20', workflow: 2, pdf: 'generated' }; });
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

const SAMPLE_RESULTS = `data/results/${SAMPLE_NAME}.json`;
const SAMPLE_KEY = `tm25mlg/raspunsuri/${SAMPLE_NAME}.html`;

function writeResults(dir, items, version = 1) {
  mkdirSync(join(dir, 'data', 'results'), { recursive: true });
  mkdirSync(join(dir, 'tm25mlg', 'raspunsuri'), { recursive: true });
  writeFileSync(join(dir, SAMPLE_RESULTS), JSON.stringify({ uid: SAMPLE_UID, version, items }, null, 2));
  writeFileSync(join(dir, SAMPLE_KEY), '<p><strong>1.</strong> $4$.</p>');
}

const ONE_CHECK = { 1: { kind: 'number', show: '$4$', accept: ['4'] } };

test('results without both files fails', () => {
  expectFailure(
    withSite((dir) => {
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 0 }; });
      writeSite(dir);
    }),
    /needs both data\/results/,
  );
});

test('a results file without a field fails', () => {
  expectFailure(
    withSite((dir) => writeResults(dir, ONE_CHECK)),
    /has no "results" field/,
  );
});

test('results with a bad shape fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, ONE_CHECK);
      editData(dir, (d) => { sample(d).results = { version: 0, checks: -1 }; });
      writeSite(dir);
    }),
    /must be { "version"/,
  );
});

test('a results version that does not match fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, ONE_CHECK, 2);
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 1 }; });
      writeSite(dir);
    }),
    /does not match "results"/,
  );
});

test('a checks count that does not match fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, ONE_CHECK);
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 2 }; });
      writeSite(dir);
    }),
    /but the file holds 1 check:true/,
  );
});

test('a results accept that cannot be read fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, { 1: { kind: 'number', show: '$x$', accept: ['nu știu'] } });
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 1 }; });
      writeSite(dir);
    }),
    /cannot be read as number/,
  );
});

test('a review item without a note fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, { 1: { check: false, why: 'review', show: '$x$' } });
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 0 }; });
      writeSite(dir);
    }),
    /needs a note/,
  );
});

test('a hint with only ro fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, { 1: { kind: 'number', show: '$4$', accept: ['4'], hint: { ro: 'ordinea' } } });
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 1 }; });
      writeSite(dir);
    }),
    /hint needs both ro and en/,
  );
});

test('data-ex missing on the page fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, ONE_CHECK);
      editData(dir, (d) => { sample(d).results = { version: 1, checks: 1 }; });
      writeSite(dir);
    }),
    /data-ex is missing 1/,
  );
});

test('data-ex without results fails', () => {
  expectFailure(
    withSite((dir) => {
      editFile(dir, SAMPLE_PAGE, addToArticle('<p data-ex="1">x</p>'));
      writeSite(dir);
    }),
    /data-ex has no result for 1/,
  );
});

test('a quiz with results fails', () => {
  expectFailure(
    withSite((dir) => {
      writeResults(dir, ONE_CHECK);
      editData(dir, (d) => { sample(d).kind = 'quiz'; sample(d).pdf = null; sample(d).results = { version: 1, checks: 1 }; });
      unlinkSync(join(dir, SAMPLE_PDF));
      writeSite(dir);
    }),
    /a quiz never has results/,
  );
});

test('an answer heading in the data fails', () => {
  expectFailure(
    withSite((dir) => editData(dir, (d) => { sample(d).title.ro = 'Fișă cu răspunsuri și indicații de verificare'; })),
    /must not include answers/,
  );
});

test('a material with results passes', () => {
  const result = withSite((dir) => {
    writeResults(dir, ONE_CHECK);
    editData(dir, (d) => { sample(d).results = { version: 1, checks: 1 }; });
    editFile(dir, SAMPLE_PAGE, addToArticle('<p data-ex="1">x</p>'));
    editFile(dir, SAMPLE_EN_PAGE, addToArticle('<p data-ex="1">x</p>'));
    writeSite(dir);
  });
  assert.equal(result.code, 0, result.out);
});

test('missing material page fails', () => {
  expectFailure(withSite((dir) => unlinkSync(join(dir, SAMPLE_PAGE))), new RegExp(`missing file materiale\\/${SAMPLE_NAME}\\.html`));
});

test('missing English material page fails', () => {
  expectFailure(withSite((dir) => unlinkSync(join(dir, SAMPLE_EN_PAGE))), new RegExp(`missing file en\\/materiale\\/${SAMPLE_NAME}\\.html`));
});

test('material page not in the data fails', () => {
  expectFailure(withSite((dir) => writeFileSync(join(dir, 'materiale', 'extra.html'), '<p>x</p>')), /materiale\/extra\.html: not a <slug>-<uid> name listed in data\/materials\.source\.json/);
});

test('English material page not in the data fails', () => {
  expectFailure(withSite((dir) => writeFileSync(join(dir, 'en', 'materiale', 'extra.html'), '<p>x</p>')), /en\/materiale\/extra\.html: not a <slug>-<uid> name listed in data\/materials\.source\.json/);
});

test('material page with the wrong data-id fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, (s) => s.replace(`data-id="${SAMPLE_UID}"`, 'data-id="other"'))),
    new RegExp(`must contain data-id="${SAMPLE_UID}"`),
  );
});

test('Romanian page holding the English article fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, (s) => s.replace('data-lang="ro"', 'data-lang="en"'))),
    /the English article lives in en\//,
  );
});

test('English page without an English article fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_EN_PAGE, (s) => s.replace('data-lang="en"', 'data-lang="xx"'))),
    /must contain an article with data-lang="en"/,
  );
});

test('hand-edited generated page fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, (s) => s.replace('</h1>', ' (editat)</h1>'))),
    /is out of date\. Run: node tools\/build_pages\.mjs/,
  );
});

test('class name in a material page fails', () => {
  expectFailure(withSite((dir) => editFile(dir, SAMPLE_PAGE, addToArticle('<p>Clasa a IX-a R2</p>'))), /class name like "IX-a R2"/);
});

test('class code in the data fails', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).title.ro = 'Fișă 9R2'; })), /class code like "9R2"/);
});

test('calendar date in a material page fails', () => {
  expectFailure(withSite((dir) => editFile(dir, SAMPLE_PAGE, addToArticle('<p>Data: 16.09.2026</p>'))), /calendar date like "16\.09\.2026"/);
});

test('school week in a material page fails', () => {
  expectFailure(withSite((dir) => editFile(dir, SAMPLE_PAGE, addToArticle('<p>(S2: 14–18 septembrie)</p>'))), /school week like "S2: 14"/);
});

test('answer heading in a material page fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, addToArticle('<h2>Răspunsuri și indicații</h2>'))),
    /must not include answers/,
  );
});

function makeQuiz(dir, body) {
  editData(dir, (d) => { sample(d).kind = 'quiz'; sample(d).pdf = null; delete sample(d).summary; delete sample(d).faq; });
  unlinkSync(join(dir, SAMPLE_PDF));
  writeFileSync(join(dir, SAMPLE_PAGE), `<!doctype html>\n<html lang="ro">\n<head>\n<!-- seo -->\n<!-- /seo -->\n</head>\n<body>${body}</body>\n</html>\n`);
  if (existsSync(join(dir, SAMPLE_EN_PAGE))) unlinkSync(join(dir, SAMPLE_EN_PAGE));
  writeSite(dir);
}

test('a quiz page with a link back to the site passes', () => {
  const result = withSite((dir) => makeQuiz(dir, '<a href="../clasa.html?c=9">Înapoi</a>'));
  assert.equal(result.code, 0, result.out);
});

test('a quiz page without a link back fails', () => {
  expectFailure(
    withSite((dir) => makeQuiz(dir, '<p>quiz</p>')),
    /must link back to \.\.\/clasa-<grade>/,
  );
});

test('a quiz page without the seo block fails', () => {
  expectFailure(
    withSite((dir) => {
      makeQuiz(dir, '<a href="../clasa.html?c=9">Înapoi</a>');
      editFile(dir, SAMPLE_PAGE, (s) => s.replace(/<!-- seo -->[\s\S]*<!-- \/seo -->\n?/, ''));
    }),
    /must contain the <!-- seo --> block/,
  );
});

test('an English page for the quiz fails', () => {
  expectFailure(
    withSite((dir) => {
      makeQuiz(dir, '<a href="../clasa.html?c=9">Înapoi</a>');
      writeFileSync(join(dir, 'en', 'materiale', `${SAMPLE_NAME}.html`), '<p>x</p>');
    }),
    /the quiz is Romanian only and must not have an English page/,
  );
});

test('missing generated SEO files fail', () => {
  const deleted = ['robots.txt', 'sitemap.xml', 'sitemap.xsl', '_headers', '_redirects', '404.html', 'en/404.html', 'favicon.svg', 'site.webmanifest', 'assets/img/og-image.png'];
  const result = withSite((dir) => {
    for (const f of deleted) unlinkSync(join(dir, f));
  });
  assert.equal(result.code, 1, `expected failure, got:\n${result.out}`);
  for (const f of deleted) {
    assert.match(result.out, new RegExp(`Missing required file: ${f.replace(/[./]/g, (c) => `\\${c}`)}`));
  }
});

test('a sitemap without the stylesheet reference fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'sitemap.xml', (s) => s.replace(/<\?xml-stylesheet[^?]*\?>\n/, ''))),
    /sitemap\.xml: must reference the stylesheet/,
  );
});

test('a sitemap stylesheet without the sitemap namespace fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'sitemap.xsl', (s) => s.replace('http://www.sitemaps.org/schemas/sitemap/0.9', 'http://example.com/nope'))),
    /sitemap\.xsl: must contain/,
  );
});

test('absolute path fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'assets/css/style.css', (s) => `${s}\n.x{background:url(/assets/img/x.png);}\n`)),
    /uses an absolute url/,
  );
});

test('translation missing in English fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'assets/js/i18n.js', (s) => s.replace("'footer.text': 'Free materials for students.',", ''))),
    /"footer\.text" missing in en/,
  );
});

test('translation key used but never defined fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'index.html', (s) => s.replace('data-i18n="home.title"', 'data-i18n="home.nope"'))),
    /"home\.nope" missing in ro/,
  );
});

test('link to a missing page fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'index.html', (s) => s.replace('href="clasa-5"', 'href="clas-5"'))),
    /link to missing file "clas-5"/,
  );
});

test('a page link that ends in .html fails (Cloudflare answers it with a redirect)', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'index.html', (s) => s.replace('href="clasa-5"', 'href="clasa-5.html"'))),
    /page link "clasa-5\.html" ends in \.html/,
  );
});

test('a doubled "<" before a heading fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, (s) => s.replace('<article', '<<h2>Titlu</h2><article'))),
    /doubled "<" before a heading tag/,
  );
});

test('cedilla letters instead of comma-below letters fail', () => {
  expectFailure(withSite((dir) => editData(dir, (d) => { sample(d).title.ro = 'Fracţii'; })), /cedilla/);
});

test('material page with a different KaTeX version than the generator fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, SAMPLE_PAGE, (s) => s.replaceAll('katex-0.18.1/', 'katex-0.16.0/'))),
    new RegExp(`${SAMPLE_NAME}\\.html: is out of date|must load KaTeX 0\\.18\\.1`),
  );
});

test('missing search page fails', () => {
  expectFailure(withSite((dir) => unlinkSync(join(dir, 'cautare.html'))), /Missing required file: cautare\.html/);
});

test('missing English grade page fails', () => {
  expectFailure(withSite((dir) => unlinkSync(join(dir, 'en', 'clasa-9.html'))), /Missing required file: en\/clasa-9\.html/);
});

test('a page script without its content hash fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'index.html', (s) => s.replace(/searchbox\.js\?v=[0-9a-f]+/, 'searchbox.js'))),
    /index\.html: .* must carry a \?v= content hash/,
  );
});

test('a shared script injected at runtime fails', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'assets/js/site.js', (s) => `${s}\ndocument.createElement('script');\n`)),
    /assets\/js\/site\.js: must not inject a <script> at runtime/,
  );
});

test("a font from Google's servers fails, on a page and in a stylesheet", () => {
  const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Caveat">';
  expectFailure(
    withSite((dir) => editFile(dir, 'despre.html', (s) => s.replace('</head>', `${link}</head>`))),
    /despre\.html: loads a font from Google/,
  );
  expectFailure(
    withSite((dir) => editFile(dir, 'assets/css/style.css', (s) => `${s}\n@font-face { font-family: X; src: url(https://fonts.gstatic.com/x.woff2); }\n`)),
    /assets\/css\/style\.css: loads a font from Google/,
  );
});

test('a changed KaTeX file, a missing one, and a file from another server fail', () => {
  expectFailure(
    withSite((dir) => editFile(dir, 'assets/katex-0.18.1/katex.min.js', (s) => `${s}\nalert(1);`)),
    /assets\/katex-0\.18\.1\/katex\.min\.js: is not the KaTeX 0\.18\.1 file/,
  );
  expectFailure(
    withSite((dir) => unlinkSync(join(dir, 'assets', 'katex-0.18.1', 'fonts', 'KaTeX_Main-Regular.woff2'))),
    /katex\.min\.css: the file fonts\/KaTeX_Main-Regular\.woff2 is missing/,
  );
  expectFailure(
    withSite((dir) => editFile(dir, 'despre.html', (s) => s.replace('</head>', '<script src="https://cdn.jsdelivr.net/npm/x.js"></script></head>'))),
    /despre\.html: loads a file from another server/,
  );
});

test('a font file that is missing fails', () => {
  expectFailure(
    withSite((dir) => unlinkSync(join(dir, 'assets', 'fonts', 'caveat-latin-600-normal.woff2'))),
    /assets\/css\/fonts\.css: the file assets\/fonts\/caveat-latin-600-normal\.woff2 is missing/,
  );
});

test('an admin page without the site head fails', () => {
  // Without the js class the theme button stays hidden; without the fonts the
  // grade numerals and the body text fall back to system fonts.
  expectFailure(
    withSite((dir) => editFile(dir, 'tm25mlg/index.html', (s) => s.replace("document.documentElement.classList.add('js');", ''))),
    /tm25mlg\/index\.html: the head must add the "js" class/,
  );
  expectFailure(
    withSite((dir) => editFile(dir, 'tm25mlg/index.html', (s) => s.replace(/<link rel="stylesheet" href="\.\.\/assets\/css\/fonts\.css[^>]*>\n/, ''))),
    /tm25mlg\/index\.html: the head must load the site fonts/,
  );
});

test('a published file that names the old host fails', () => {
  expectFailure(
    withSite((dir) => writeFileSync(join(dir, 'old-link.txt'), 'https://lauramiron.pages.dev/clasa-9\n')),
    /old-link\.txt: names the old host lauramiron\.pages\.dev/,
  );
});

test('a YouTube description under video/ may keep the old host', () => {
  // The descriptions already uploaded to YouTube keep the address they had;
  // the old host redirects, so they still work.
  const result = withSite((dir) => {
    mkdirSync(join(dir, 'video'), { recursive: true });
    writeFileSync(join(dir, 'video', '01-x.youtube-description.txt'), 'https://lauramiron.pages.dev/\n');
  });
  assert.equal(result.code, 0, result.out);
});
