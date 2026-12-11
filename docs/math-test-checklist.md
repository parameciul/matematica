# Test move to mqgrader.ro/math-test: checklist for Gabi

This is Step 2 of the move plan. The site runs as a Cloudflare Worker on `mqgrader.ro/math-test/*`.
The live site (`lauramiron.mqgrader.ro`, Pages project `lauramiron`) does not change.

What the branch holds:
- `wrangler.jsonc`: the Worker, the folder `/math-test`, the two routes, `run_worker_first` for the admin API only. No `workers.dev` address, no preview addresses.
- `worker/index.mjs`: the admin API. It reuses `functions/tm25mlg/api/`. It adds a same-origin check on saves.
- `tools/build_worker.mjs`: makes the public copy in `.worker-dist/`, with addresses on `https://mqgrader.ro/math-test/`, `noindex` on every address, a content security policy (CSP), and `_headers`/`_redirects` with `/math-test` in front of every rule.

## A. Hard stop before the first deploy

The answer keys (`tm25mlg/raspunsuri/`) are static files. Only Cloudflare Access protects them.
**Do not create the Worker until steps 1 and 2 below pass.**

1. Zero Trust → Access → Applications → Add → Self-hosted.
   - Domain: `mqgrader.ro`, path: `math-test/tm25mlg`.
   - Policy: Allow, emails: Laura's admin email (and yours).
   - Save. Copy the **Application Audience (AUD) tag**.
2. Check, in a private window (logged out): open `https://mqgrader.ro/math-test/tm25mlg/raspunsuri/`.
   - It must show the Access login page. Any other page = stop.
3. Rules → Settings → URL normalization: "Normalize incoming URLs" must be on. Then Access and the Worker see the same path.

## A2. Push the branch, then read the Pages log

1. Push the branch `claude/math-test-worker-94cccd` to GitHub. Workers Builds needs it there.
2. The push also starts a Pages preview build of this branch (project `lauramiron`). Open its build log.
   - It should say that it skips `wrangler.jsonc` (no `pages_build_output_dir`), and the build passes.
   - If Pages uses the file instead, or the build fails: stop and tell the AI. The live site depends on Pages until Step 3.

## B. Make the Worker (this is the first deploy)

1. Workers & Pages → Create → Import a repository → `parameciul/matematica`.
   - Worker name: `lauramiron-math` (must match `wrangler.jsonc`).
   - Production branch: `claude/math-test-worker-94cccd` (`main` does not have these files yet).
   - Build command: empty. (Wrangler runs `node tests/validate.mjs && node tools/build_worker.mjs` by itself.)
   - Deploy command: `npx wrangler@4.173.1 deploy`. (The repo has no `package.json` Wrangler version: keep the version in the command. It must be 4.148 or later.)
   - Builds for non-production branches: off.
2. The deploy makes both routes from `wrangler.jsonc`. Check: Worker → Settings → Domains & Routes shows `mqgrader.ro/math-test` and `mqgrader.ro/math-test/*`.
   - If the deploy fails on the routes, the build token cannot edit Workers Routes on the `mqgrader.ro` zone. Give it that permission.
   - The build log warns "routes will attempt to serve Assets on a configured path". Ignore it: that check does not know `base_path`.
3. Until step C, the admin API answers 403 "Access is not configured". That is safe.

## C. Worker secrets

Worker → Settings → Variables and Secrets. Add all five as type **Secret** (they then survive every deploy):

| Name | Value |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | your team domain, for example `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | the AUD tag from step A.1 (not the Pages one) |
| `ADMIN_EMAILS` | Laura's admin email (comma-separated list) |
| `GITHUB_TOKEN` | a fine-grained token: Contents read and write on `parameciul/matematica` |
| `DATA_BRANCH` | `claude/math-test-worker-94cccd` |

`DATA_BRANCH` = the test branch: a test save then changes only the test branch, and the live site stays as it is.

## D. The checks of Step 2

Open each address. In the browser console (F12), look for red "Content Security Policy" errors.

Pages and files:
- [ ] `https://mqgrader.ro/math-test` goes to `/math-test/` and shows the home page.
- [ ] Clean addresses: `/math-test/clasa-9`, `/math-test/materiale/fisa-lucru-progresii-geometrice-1042`. `/math-test/clasa-9.html` redirects to `/math-test/clasa-9` (307 here, 308 on Pages: fine).
- [ ] English: `/math-test/en/`, `/math-test/en/clasa-9`, an English material page.
- [ ] Search: `/math-test/cautare?q=progresii` lists results.
- [ ] KaTeX: formulas render on a material page.
- [ ] PDF: "Deschide PDF" opens the PDF.
- [ ] YouTube: on `/math-test/materiale/teorie-numere-reale-modul-parte-intreaga-1001`, a video card plays.
- [ ] Quiz: `/math-test/materiale/quiz-multimi-1021` works (timer, answers).
- [ ] 404: `/math-test/nu-exista` and `/math-test/en/nu-exista` show her 404 page.
- [ ] No CSP errors on these pages. If a Cloudflare feature adds a script (Email Address Obfuscation, Rocket Loader, Web Analytics, Zaraz), the CSP blocks it: turn that feature off for `/math-test/*`.

`_redirects` and `_headers` under the base path:
- [ ] Old name, 301: `/math-test/materiale/teorie-numere-reale-modul-parte-intreaga` goes to `...-1001`.
- [ ] Hidden material, 302: `/math-test/materiale/joc-stafeta-pe-echipe-1013` goes to `/math-test/clasa-6` (not to `mqgrader.ro/clasa-6`).
- [ ] `/math-test/data/materials.source.json` goes to `/math-test/`.
- [ ] Response headers (F12 → Network) of any page: `X-Robots-Tag: noindex` and `Content-Security-Policy`.
- [ ] A PDF has `Link: <https://mqgrader.ro/math-test/materiale/...>; rel="canonical"`.
- [ ] A page's `<link rel="canonical">` starts with `https://mqgrader.ro/math-test/`.

The rest of mqgrader.ro:
- [ ] The Ahrefs Bot Worker still runs on `mqgrader.ro/*` (its route is still there; MQGrader pages answer as before).
- [ ] `mqgrader.ro/clasa-9` is not her page (her files exist only under `/math-test/`).

The admin, logged out (private window):
- [ ] Every one of these shows the Access login: `/math-test/tm25mlg`, `/math-test/tm25mlg/`, `/math-test/tm25mlg/index.html`, `/math-test/tm25mlg/rezultate`, `/math-test/tm25mlg/raspunsuri/fisa-lucru-progresii-geometrice-1042`, `/math-test/tm25mlg/api/materials`.
- [ ] The same for odd spellings: `/math-test/tm25ml%67/`, `/math-test/tm25mlg%2Fraspunsuri/fisa-lucru-progresii-geometrice-1042`, `/math-test//tm25mlg/`, `/math-test/./tm25mlg/`, `/math-test/TM25MLG/` (login page, a redirect to the plain address, or 404; never the file).
  - Expected: Cloudflare's asset server redirects an odd spelling to the plain address before it serves a file, and Access catches the plain address.
- [ ] There is no `lauramiron-math.<account>.workers.dev` address (it must not answer).

The admin, logged in as Laura:
- [ ] `/math-test/tm25mlg/` lists the materials. F12 → Network: `api/materials` answers 200.
- [ ] Hide or schedule one harmless material and press Salvează: `api/save` answers 202.
- [ ] The GitHub Action "visibility" runs on the test branch. Workers Builds deploys again. The change shows on `/math-test/`. The live site does not change.
- [ ] `/math-test/tm25mlg/rezultate` and one answer key open.

## E. After the test

- Write down what failed.
- Remove the two routes (or delete the Worker `lauramiron-math`), so `/math-test` does not stay online. Delete the Access application of step A.1 with it.
- Step 3 (the real move) changes `/math-test` to `/math` in `wrangler.jsonc` (3 places). `noindex` then goes away by itself.
