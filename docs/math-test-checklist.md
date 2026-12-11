# Move to mqgrader.ro/math: checklist for Gabi

**The branch now holds the real move: `wrangler.jsonc` names `/math`, indexed.** Sections A–E describe the `/math-test` test; for the real move, follow section F.

This is Step 2 of the move plan. The public site runs as a Cloudflare Worker with static assets only, on `mqgrader.ro/math-test/*`.
The live site (`lauramiron.mqgrader.ro`, Pages project `lauramiron`) does not change.

**The admin does not move.** It stays at `lauramiron.mqgrader.ro/tm25mlg/` on Pages, behind its current Access application.
Reason: on `mqgrader.ro`, the Access cookie would go to every `mqgrader.ro` page, so one bad script there could read the answer keys and save to the repository.
So the Worker has no script, no secrets, no `GITHUB_TOKEN`, and no Access application. Its copy holds no `tm25mlg/` file (a test fails if one gets in).

What the branch holds:
- `wrangler.jsonc`: the Worker, the folder `/math-test`, the two routes. No `workers.dev` address, no preview addresses.
- `tools/build_worker.mjs`: makes the public copy in `.worker-dist/`, with addresses on `https://mqgrader.ro/math-test/`, `noindex` on every address, a content security policy (CSP; not on PDFs), and `_headers`/`_redirects` with `/math-test` in front of every rule.
- `tools/worker-csp-hashes.json`: the allowed inline scripts. A new inline script stops the build until it is reviewed and pinned (`node tools/build_worker.mjs --write-hashes`).

## A. Push the branch, then read the Pages log

1. Push the branch `claude/math-test-worker-94cccd` to GitHub. Workers Builds needs it there.
2. The push also starts a Pages preview build of this branch (project `lauramiron`). Open its build log.
   - It should say that it skips `wrangler.jsonc` (no `pages_build_output_dir`), and the build passes.
   - If Pages uses the file instead, or the build fails: stop and tell the AI. The live site and the admin depend on Pages.

## B. Make the Worker (this is the first deploy)

1. Workers & Pages → Create → Import a repository → `parameciul/matematica`.
   - Worker name: `lauramiron-math` (must match `wrangler.jsonc`).
   - Production branch: `claude/math-test-worker-94cccd` (`main` does not have these files yet).
   - Build command: empty. (Wrangler runs `node tests/validate.mjs && node tools/build_worker.mjs` by itself.)
   - Deploy command: `npx wrangler@4.173.1 deploy`. (The repo has no Wrangler version in `package.json`: keep the version in the command. It must be 4.148 or later.)
   - Builds for non-production branches: off.
2. **Right after the first build, even a failed one:** Worker → Settings → Domains & Routes.
   - `workers.dev`: Disabled. Preview URLs: Disabled. If either is on, turn it off.
   - Routes: `mqgrader.ro/math-test` and `mqgrader.ro/math-test/*`.
   - If the deploy fails on the routes, the build token cannot edit Workers Routes on the `mqgrader.ro` zone. Give it that permission.
   - The build log warns "routes will attempt to serve Assets on a configured path". Ignore it: that check does not know `base_path`.

No secrets and no variables are needed.

## C. The checks of Step 2

Open each address. In the browser console (F12), look for red "Content Security Policy" errors.

Pages and files:
- [ ] `https://mqgrader.ro/math-test` goes to `/math-test/` and shows the home page.
- [ ] Clean addresses: `/math-test/clasa-9`, `/math-test/materiale/fisa-lucru-progresii-geometrice-1042`. `/math-test/clasa-9.html` redirects to `/math-test/clasa-9` (307 here, 308 on Pages: fine).
- [ ] English: `/math-test/en/`, `/math-test/en/clasa-9`, an English material page.
- [ ] Search: `/math-test/cautare?q=progresii` lists results.
- [ ] KaTeX: formulas render on a material page.
- [ ] PDF: "Deschide PDF" opens the PDF in the browser viewer.
- [ ] YouTube: on `/math-test/materiale/teorie-numere-reale-modul-parte-intreaga-1001`, a video card plays.
- [ ] Quiz: `/math-test/materiale/quiz-multimi-1021` works (timer, answers).
- [ ] 404: `/math-test/nu-exista` and `/math-test/en/nu-exista` show her 404 page.
- [ ] Admin not there: `/math-test/tm25mlg/` and `/math-test/tm25mlg/raspunsuri/fisa-lucru-progresii-geometrice-1042` show the 404 page.
- [ ] No CSP errors on these pages. If a Cloudflare feature adds a script (Email Address Obfuscation, Rocket Loader, Web Analytics, Zaraz), the CSP blocks it: turn that feature off for `/math-test/*`.

`_redirects` and `_headers` under the base path:
- [ ] Old name, 301: `/math-test/materiale/teorie-numere-reale-modul-parte-intreaga` goes to `...-1001`.
- [ ] Hidden material, 302: `/math-test/materiale/joc-stafeta-pe-echipe-1013` goes to `/math-test/clasa-6` (not to `mqgrader.ro/clasa-6`).
- [ ] `/math-test/data/materials.source.json` goes to `/math-test/`.
- [ ] Response headers (F12 → Network) of any page: `X-Robots-Tag: noindex` and `Content-Security-Policy`.
- [ ] A PDF: `X-Robots-Tag: noindex`, `Link: <https://mqgrader.ro/math-test/materiale/...>; rel="canonical"`, and no `Content-Security-Policy`.
- [ ] A page's `<link rel="canonical">` starts with `https://mqgrader.ro/math-test/`.

The rest of mqgrader.ro:
- [ ] The Ahrefs Bot Worker still runs on `mqgrader.ro/*` (its route is still there; MQGrader pages answer as before).
- [ ] `mqgrader.ro/clasa-9` is not her page (her files exist only under `/math-test/`).
- [ ] There is no `lauramiron-math.<account>.workers.dev` address (it must not answer).

Saves and builds:
- Every admin save (on `lauramiron.mqgrader.ro/tm25mlg/`) and every timer run pushes a commit to `DATA_BRANCH` (`main` today). Each push starts a Pages build, and a Worker build when the Worker builds from that branch.
- [ ] After a save in the subdomain admin, both the Pages site and the `/math-test` Worker rebuild without error, and the change shows on both.
  - This needs the Worker to build from `main`. Do it after this branch is merged to `main` (step A showed that Pages ignores `wrangler.jsonc`), with the Worker's production branch set to `main`. Until then, only the Pages build runs on a save.

## D. Teardown after the test (in this order)

1. Disconnect Workers Builds (Worker → Settings → Builds → Disconnect), or delete the Worker `lauramiron-math`.
2. Confirm that `https://mqgrader.ro/math-test/` answers 404 (MQGrader's own answer, not her site).
3. Write down what failed.

## E. Design for Step 3 (the real move): what stays on the subdomain

After the move, `lauramiron.mqgrader.ro` redirects every address to `https://mqgrader.ro/math/` with 301, **except** the admin and the files the admin loads from its own host.
Do not change the live `_redirects` now.

What the admin pages (`tm25mlg/index.html`, `tm25mlg/rezultate.html`) load, and what must stay on the subdomain:

| Path on lauramiron.mqgrader.ro | Why it stays |
| --- | --- |
| `/tm25mlg` and `/tm25mlg/*` | The admin pages, `admin.js`, `rezultate.js`, `admin.css`, the answer keys in `raspunsuri/`, and the API (Pages Functions). |
| `/assets/*` | The admin pages load `../assets/css/style.css` and `../assets/js/` (`i18n`, `catalog`, `shell`, `site`, `searchbox`, `visibility`). |
| `/data/results/*` | `rezultate.js` fetches `../data/results/<name>.json`. A fetch to another host would fail (no CORS). |
| `/data/materials.json` | `site.js` fetches it for the search box in the admin header. Same CORS reason. |
| `/favicon.ico`, `/favicon.svg`, `/apple-touch-icon.png` | The admin pages' icons. |
| `/cdn-cgi/*` | The Access login and logout (`/cdn-cgi/access/...`). A redirect breaks the login. |

Links that may redirect (plain navigation, they work through the 301): the header grade links, the search results, "view material" (`../materiale/<name>`) and the back link on the results page.
The admin pages do not use `SITE_URL`; they build their addresses from the page path. KaTeX and Google Fonts come from their own hosts.

**Use a Cloudflare Redirect Rule, not Pages `_redirects`.** A `_redirects` file has no "except" rule: a `/*` line would also catch `/tm25mlg/*` and `/assets/*`. A Redirect Rule (Rules → Redirect Rules → Single Redirects, zone `mqgrader.ro`) can exclude paths, and it runs at the edge before Access and before Pages.

- When incoming requests match (custom filter expression):

  ```
  (http.host eq "lauramiron.mqgrader.ro"
   and http.request.uri.path ne "/tm25mlg"
   and not starts_with(http.request.uri.path, "/tm25mlg/")
   and not starts_with(http.request.uri.path, "/assets/")
   and not starts_with(http.request.uri.path, "/data/results/")
   and http.request.uri.path ne "/data/materials.json"
   and not http.request.uri.path in {"/favicon.ico" "/favicon.svg" "/apple-touch-icon.png"}
   and not starts_with(http.request.uri.path, "/cdn-cgi/"))
  ```
- Then: Dynamic, `concat("https://mqgrader.ro/math", http.request.uri.path)`, status 301, preserve query string.
- Check after: logged out, `lauramiron.mqgrader.ro/tm25mlg/` asks for the Access login; logged in, the admin lists, saves and shows results; `lauramiron.mqgrader.ro/clasa-9` goes to `mqgrader.ro/math/clasa-9` in one step.
- `wrangler.jsonc` already names `/math` on this branch (2 places), so `noindex` is off.

## F. Real move to mqgrader.ro/math (in this order)

Warning first: if Workers Builds still builds from `claude/math-test-worker-94cccd`, a push of this branch deploys `/math` at once. Disconnect it, or move it to `main` (step b), before you push the branch.

a. **Merge to `main`.** Merge the branch `claude/math-test-worker-94cccd` into `main`. The Pages build of `main` must pass (step A showed that Pages ignores `wrangler.jsonc`).

b. **Worker from `main`.** Worker `lauramiron-math` → Settings → Builds: production branch `main`. Start a deploy (or let the merge start it). Then Worker → Settings → Domains & Routes:
   - routes `mqgrader.ro/math` and `mqgrader.ro/math/*` are there;
   - the routes `mqgrader.ro/math-test` and `mqgrader.ro/math-test/*` are gone (delete them by hand if not);
   - `workers.dev`: Disabled. Preview URLs: Disabled.

c. **The checks of section C, at `/math/`** (replace `/math-test` with `/math` in each address). Differences:
   - pages and PDFs have **no** `X-Robots-Tag: noindex` now; only internal paths (`/math/data/*`, `/math/docs/*` and the like) keep it;
   - `<link rel="canonical">`, the PDF `Link` header, `/math/sitemap.xml`, `/math/robots.txt` and `/math/llms.txt` all name `https://mqgrader.ro/math/`;
   - `https://mqgrader.ro/math-test/` answers 404.

d. **The Redirect Rule of section E.** Target: `concat("https://mqgrader.ro/math", http.request.uri.path)`, status 301, preserve query string. Then check:
   - logged out, `https://lauramiron.mqgrader.ro/tm25mlg/` asks for the Access login;
   - logged in, the admin lists the materials, saves one, and shows results;
   - `https://lauramiron.mqgrader.ro/clasa-9` goes to `https://mqgrader.ro/math/clasa-9` in one step.

e. **Bulk Redirect for `lauramiron.pages.dev`.** Edit the existing entry: target `https://mqgrader.ro/math/`, so no link goes through two redirects. Keep "Preserve path suffix" and "Preserve query string" on, and "Include subdomains" off (the branch previews). Check: `https://lauramiron.pages.dev/clasa-9` goes to `https://mqgrader.ro/math/clasa-9` in one step.

