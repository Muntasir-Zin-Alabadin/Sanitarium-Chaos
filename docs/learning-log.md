# Learning log

Concepts learned while building Sanitarium Chaos. Newest at the bottom. Add an entry after each step.

## 2026-11-18/19: setup and first deploy

**Render.** Render is a hosting service. A Web Service runs the backend as a Node process, and a Static Site serves the exported frontend files. Free web services sleep after 15 minutes idle and take about a minute to wake. A Blueprint (`render.yaml`) describes the services as code; Render builds from GitHub on each push, and `buildFilter` limits which paths trigger a deploy.

**Build vs start command.** The build command runs once per deploy: install, compile, migrate. The start command runs the app (`node apps/backend/dist/main.js`).

**Environment variables and secrets.** Config lives in environment variables set in the Render dashboard, never in the repo. `.env.example` has placeholders only, and `.env` is gitignored.

**Neon.** Neon is hosted Postgres. The pooled URL (host contains `-pooler`) is used by the app at runtime; the direct (unpooled) URL is used by Prisma migrations. Neon suspends idle compute, so the first connection can fail while it wakes, and `connect_timeout=15` gives it time. A password reset must be copied into both URLs: the P1001 error we hit was a stale password in `DATABASE_URL_UNPOOLED`.

**Port 5432 and the VPN.** Postgres' normal port, 5432, is blocked on the dev network, so migrations can't run locally. The app's runtime driver uses WebSocket on port 443, which works.

**Migrations.** Migrations are versioned SQL files that change the database schema. `prisma migrate deploy` applies the pending ones. `0001_init` created the 13 tables.

**Health check.** `/health/live` lets Render know the new version is up before sending it traffic. It doesn't touch the database, so a sleeping database doesn't fail it.

**gitleaks and pre-commit hooks.** gitleaks is a scanner that blocks commits containing secret-looking strings. The pre-commit hook runs it before each commit. False positives on fake test data are marked `// gitleaks:allow`.

**Kiro hooks.** File Save hooks fire on agent saves, not on the user's Ctrl+S. Command actions run a script cheaply; agent actions cost an extra AI turn each time.

**MCP fetch server.** It lets the agent read live documentation instead of guessing.

**Docker test database.** A throwaway local Postgres 16 container (port 15432) lets integration tests use a real database instead of a fake one.

**Startup env validation.** The backend checks every environment variable before starting and refuses to start if one breaks a rule. The error names the variable but never prints its value. This fails fast at startup instead of failing later in the middle of a request.

## 2026-11-19: task 0.4 failure drill

**`_prisma_migrations`.** This table is Prisma's logbook. It records every migration that started, including failed ones. A failed entry blocks later deploys (error P3009) until it is cleared, which we did from the Neon SQL Editor.

**A failed build is a safe failure.** When a build fails, Render keeps the old version serving. The risky case is a migration that succeeds but breaks the old code, since both versions share one database. So migrations only add things (expand, then contract), with no rename or drop in the same step.

**Retry only some errors.** The retry script retries connection errors (Neon waking up) and stops at once on other errors. Retrying a broken migration would only waste time.

**Specs change with evidence.** The drill showed that the planned recovery path (running from the dev machine) can't work, so decision D-7 was amended (clean-up C-5).

**Throwaway branches.** We used a temporary branch to test a risky change without touching `main`, then deleted it.

## 2026-11-19: task 1.5 HTTP hardening

**CORS.** Browsers only let the frontend read API responses if the API names that page's exact origin in a header. It runs first so even errors and health checks carry the header.
**helmet.** It adds standard security headers and hides the "built with Express" header, giving attackers less to work with.
**Request ids.** Every response gets a unique id in a header and in error bodies, so an error report can be matched to the exact server log line without logging user data.
**Error envelope.** Every error has the same shape with a fixed safe message, so the frontend handles errors one way and nothing internal (stack traces, SQL, secrets) leaks.
**Log redaction.** Logs record only ids, methods, routes and statuses. Tokens and secret values are scrubbed before a line is written.

## 2026-11-19: task 1.6 property test

**Property-based test.** Instead of a few hand-picked examples, fast-check generates 100 random inputs per run and checks that a rule holds for all of them. A failure prints the seed and the smallest failing input, so the exact run can be replayed with `FC_SEED=<seed>`.
**Property 36.** The test builds random environments with timing values placed right at, just inside and just past each startup rule, plus origins with paths, trailing slashes, upper case, ports and userinfo. It checks that the backend starts exactly when every rule holds, that CORS allows only the exact configured origin string, and that no error message ever repeats an input value. To check the test itself, we briefly broke the code twice (a case-insensitive origin match, and `<=` instead of `<` for the renewal rule); the test caught the origin bug every run and the renewal bug in 2 of 3 runs (it needs an exact boundary value to show up), then the code was restored.

## 2026-11-19: task 1.7 database service and readiness

**Liveness vs readiness.** `/health/live` only says "the process is running" and never touches the database, so Render's health check does not wake Neon or restart the service during a database outage. `/health/ready` runs `SELECT 1` and answers 503 with `Retry-After: 3` until the database answers; the frontend's Awakening screen waits on it.
**Connection pooling.** The backend keeps a small pool (at most 5 connections) to Neon's pooled URL and reuses them instead of opening a new connection per request. The pool connects lazily on the first query and is closed when Nest shuts down (Render sends SIGTERM first).
**Retry only before a write.** A sleeping Neon database refuses or times out the first connections, so reads are retried a few times with growing waits (0.5 s, 1 s, 2 s). Once an operation has written, a retry could apply the write twice, so the error is passed on instead. Other errors (bad data, constraint violations) are never retried.
**migrationHead.** Readiness reports the newest applied migration by reading Prisma's `_prisma_migrations` table, so it shows what the database actually has, no matter which folder the server runs from.

## 2026-11-20: tasks 1.8, 1.9, 1.16

**Seeds are data checked by a schema.** Each fake API is a list of rules plus one deliberate weakness. A typo makes the backend refuse to start instead of misbehaving in a demo.
**Deep freezing.** Seed objects are locked after loading, so one request can't change data that every other request reads.
**Store only the hash.** The browser keeps the token and the server stores only its SHA-256 fingerprint, so reading the database isn't enough to impersonate a user.
**Pass randomness in as a parameter.** Tests feed fixed bytes and check the exact output; the app uses Web Crypto by default.
**Kiro task markers.** `[ ]` not started, `[~]` queued, `[-]` in progress, `[x]` done. Kiro sets them itself.
**Storage fallback with a read-back check.** The token store writes the token and reads it back; if the browser throws or returns something else, it tries sessionStorage, then keeps the token in memory and shows "Session will not survive a reload". Private modes and full quotas fail in different ways, so only a successful round trip counts.
**Fail the build, not the user.** `next.config.ts` refuses to build when `NEXT_PUBLIC_API_BASE_URL` is missing or not a bare https origin. A static site bakes the value in at build time, so a wrong value would otherwise only show up as broken calls in the browser.

## 2026-11-20: task 1.10

**Property 17.** The test feeds the token validator 100 random inputs: freshly generated tokens, near misses (one character too few or too many, one character swapped for `=`, `+`, `/`, a space, a newline or a look-alike such as a Cyrillic "А"), random strings and non-strings. A separate, hand-written copy of the rule (43 characters, each a letter, digit, `-` or `_`) decides the expected answer, so a mistake in the validator's regex can't hide behind itself. Every generated token must also decode back to the exact 32 bytes it came from.

## 2026-11-20: task 1.11

**Guard on by default.** SessionGuard is registered globally, so every new route needs an active Session unless it is marked `@PublicRoute()` (health) or `@SessionTokenOnly()` (`POST /sessions`). Forgetting a decorator then fails closed with a 401 instead of leaking data.
**Resume first, under one lock.** Session creation takes a transaction-scoped advisory lock, then looks for an active Session with the same token hash before inserting anything. A repeat or a race returns the existing Session and writes no rows, and the lock is released automatically when the transaction ends.
**Let the database keep time.** Expiry, the activity throttle and the quota window are all computed with `now()` in SQL. The tests expire a Session with `now() - interval '1 minute'` instead of faking a clock.

## 2026-11-20: tasks 1.12 to 1.15

**Look for the secret everywhere it could leak.** Property 16 sends each random token not only in the header but also in a body field, the `url` field, a path segment, the query string and an oversized body, then searches every captured log line, response body and response header for it. It also checks the full hash never appears in logs (only its first 8 characters may).
**Race on purpose.** Property 18 starts a real listening server and fires several `POST /sessions` calls for one token at the same time. The advisory lock lets exactly one return 201 and the rest 200, and the Session still has exactly three Patients with one Treatment_State each. It uses 50 runs because each run makes up to about 20 real requests.
**"Rejected" means "nothing changed".** Property 19 snapshots every Patient and Treatment_State column before and after each bad request (extra fields, bad ids, bodies over 16 KB) and requires them to be identical, not only the error status.
**404 must look like "missing".** Property 20 compares the 404 for another Session's Patient with the 404 for an id that exists nowhere. If they differed, a stranger could tell which ids are in use.

## 2026-11-20: tasks 1.17 to 1.19

**A pure reducer for the waiting screen.** The Awakening logic is one function: (state, event) in, new state out. The clock and the random jitter arrive inside the events, so tests can replay any sequence of probe results with exact times. Components only do the side effects (probe, timer, `POST /sessions`) and report results back.
**Backoff that never shrinks.** Waits grow as 1 s × 1.6ⁿ up to 8 s, with ±20 % jitter so many browsers don't retry in step. Each wait is also kept at least as long as the previous one, and the last wait is cut so the total never passes 120 s; then the screen shows Retry and diagnostics.
**Property 34 checked the machine against its own oracle.** fast-check drove 100 random histories (sleeping, rate-limited, offline, capacity-full Backends, slow probes) and a separate copy of the rules checked every step. Writing the oracle exposed one gap before the test ran: a `Retry-After: 0` on a capacity rejection would have retried at once, so capacity waits now last at least 1 s.
**Test the export with a stand-in Backend.** The export gate now routes the API origin inside Playwright: aborted requests show the Awakening screen, fixed synthetic answers mount the facility UI, store the token, and resume it after a reload. Nothing leaves the machine.

## 2026-11-20: tasks 2.1 to 2.5

**A crash is data, not an exception.** The simulation engine never throws. A simulated Flatline is a normal return value with status 500, a fixed synthetic stack and `flatline: true`, so a "crash" in a fake API can never take down the Backend.
**Only one rule looks at the treatment.** Every Demo_Lab rule except the primary-vulnerability rule ignores Treatment_State. Property 13 checks this with 100 random payloads per seed: outside the trigger condition both states give identical results, and inside it only the primary result changes. A counter in the test fails it if fewer than 10 runs reach the trigger branch, so it cannot pass without testing anything.
**Untrusted keys stay plain keys.** Payloads are read with `Object.hasOwn` and echoed bodies are built with `Object.fromEntries`. A `__proto__` key in a payload then stays an ordinary field and cannot change any object's prototype. Property 14 sends such payloads through the executor against the Docker database and checks that `Object.prototype` is unchanged.
**Tables restate the design, not the code.** The seed results test writes out all 27 design payloads and expected statuses by hand and compares them with the seeds, so a typo in a seed file shows up as a test failure.

## 2026-11-20: tasks 2.6 to 2.15

**The expected answer never comes from the AI.** Outcome_Rules pick the expected result from the test category and the seed contract only. A model item that tries to send its own `expectedOutcome` is thrown away whole, and Property 3 checks that changing or removing the AI note never changes the Classifier's verdict.
**First matching rule wins.** The Classifier walks a fixed table (S1, S2, then C1 to C5). Only S1 (a privileged key echoed back) and S2 (SQL-like error text) can say "potential security issue"; a plain 500 is only "unhandled server error observed". Properties 4 and 5 check this against a hand-written copy of the table.
**Name-based ids.** A uuid v5 is a SHA-1 hash of a namespace plus a name, so the same Examination and category always give the same TestCase id. It is about 15 lines with `node:crypto`, checked against published test vectors, so no new package was needed.
**Copy, don't share.** The real seeds build their test payloads by spreading the baseline, which shares nested objects. The Fallback_Generator deep-copies every payload; Property 2 scribbles into every generated payload and checks the baseline is still unchanged.
**Check that a property test tests something.** Property 1 first passed only half its job: its generator almost never produced a fully valid AI set. A counter of the result types it saw caught that, and the generator was fixed before the test was trusted.

## 2026-11-21: task 2.16

**Let the database settle races.** Two safety rules for starting an Examination are unique indexes, not application checks: one on (Session, clientRequestId) and one that allows a single RUNNING Examination per Patient. When three identical requests arrive at once, one insert wins. The others see the unique violation, look up the winner's row and return it (200 if finished, 202 if still running). A second clientRequestId gets 409 `EXAMINATION_IN_PROGRESS`.
**A client disconnect does not stop the work.** The handler never listens for the socket `close` event. The test holds a row lock from a second connection so the request is parked mid-way, drops the client connection, releases the lock, and then checks that the Examination still finishes with all nine findings.

## 2026-11-21: tasks 2.17 to 2.20

**One row lock serializes everything for a Patient.** Apply Treatment, Reset and the Examination start all begin with `SELECT ... FROM treatment_state ... FOR UPDATE` on the same row. Whoever gets the lock first finishes, and the others wait and then see its result. That is why a treatment cannot slip in while an Examination starts, and why two concurrent resets record only one ResetEvent.
**Check against a model, not against the code.** Property 10 keeps a tiny in-memory copy of the rules (apply sets TREATED and bumps the version; reset sets VULNERABLE and bumps version and epoch; a repeat changes nothing). After every random request it compares all three Patients in the database with that copy. Property 11 fires up to six requests at once, then searches every possible order of them for one that explains each response and the final state.
**Reset changes state, not history.** Property 12 snapshots every history row (Examinations, test cases, results, findings, reports, attempts) as JSON before a reset and requires the exact same text afterwards, then replays the triggering payload and expects the Flatline again.

## 2026-11-21: task 2.21

**One report per finding, enforced by the database.** `autopsy_report.finding_id` is unique. The first request builds the report and inserts it; a repeat reads the stored row. When two requests race, the loser gets a unique violation, reads the winner's row and returns that one, so both answers are identical and only one row exists.
**Observation and interpretation stay apart.** The finding keeps the recorded fact (`deterministicObservation`: "status 500, expected a client error"). The Autopsy report holds the explanation, labeled "Rule-based interpretation" and `DETERMINISTIC_FALLBACK`. A later AI version replaces only the explanation, never the recorded fact.
**An exact patch only when we have the code.** The primary finding's report shows the seed's synthetic before/after source as an exact patch. Other findings get a NestJS suggestion marked `isExactPatch: false`, because that source does not contain their fix.

## 2026-11-21: task 2.22

**"Valid" must also mean "storable".** Property 8 writes random TestCases, ExecutionResults and AutopsyReports to PostgreSQL through the production mappers, reads them back and requires deep equality. On its first run it failed on a TestCase named `"\u0000"`: the schema accepted the null character, but PostgreSQL text and jsonb refuse it, and they reject or alter lone surrogates too. The schemas also allowed counters above the `integer` column limit and a 65 to 80 character vulnerability id for a 64-character column. Now the contracts reject such values, so an AI item carrying one is discarded at the boundary and never breaks an insert halfway through an Examination.

## 2026-11-21: task 2.23

**Proof needs a before and an after.** Verify Cure replays the exact payload stored in the TestCase row and sends the valid baseline, then checks six assertions (replay status 400, no crash, a validation body naming the field, baseline status, baseline body, same treatment version for both requests). PASS only when all six hold. Before treatment the three replay checks fail; after treatment all pass. The attempt row is inserted first and its two results after, in one transaction, because each result points to its attempt.

## 2026-11-21: tasks 2.24 to 2.26

**Check the stored bytes, not the object you sent.** Property 9 stores random payloads, reads the raw `payload::text` from PostgreSQL and compares it with what the executor received during Verify Cure. It failed at once on `{"":{"__proto__":{}}}`: the row held `{"":{}}`. Prisma's JSON serializer rebuilds objects, and assigning to `__proto__` sets the prototype instead of adding a key, so the key silently vanished on write. The fix writes the payload column from `JSON.stringify` text in the same transaction; the replay then received exactly the stored value.

## 2026-11-21: task 2.27

**Keep the view logic pure.** The results table, stage list, notices and telemetry line come from plain functions over the recorded `ExaminationView` (`src/lib/examination/view-model.ts`). Unit tests check every label without a browser, and the components only lay the values out.
**Untrusted text stays text.** Response bodies, stacks and AI text go into `<pre>` as React text children, so `<img onerror=...>` shows as characters and never becomes an element. The export gate answers `POST /examinations` with such a body and checks the page has no `img` or `script` in the workspace.
**One table, two layouts.** Under the md breakpoint each row becomes a stacked card and each cell shows its column name from `data-label` through CSS `::before`, so the DOM is not duplicated. The gate checks there is no horizontal scroll at 360 px.
**No fake progress.** The Examination is one synchronous request, so the stage list shows PENDING for every stage until the recorded view arrives instead of a pretend step-by-step animation.

## 2026-11-21: tasks 2.28 to 2.29

**Render the component, not a copy of it.** Without a DOM library, `renderToStaticMarkup` from `react-dom/server` (ships with React) turns the actual results table and findings list into HTML in a plain Node test. A fresh Emotion cache per render keeps the style tags identical between two renders.
**Property 15.** The label comes only from the recorded mode. The test varies the mode (the three known values, near misses like lower case or a trailing space, `__proto__`, label text, numbers, objects, missing) and, independently, every other field, decoy label fields and environment variables. A hand-written label table must match `labelForExecutionMode`, the view-model rows and the "Mode" cells in the rendered markup. Missing or unknown gives "EXECUTION MODE UNKNOWN".
**Property 38: compare against placeholders.** Each untrusted field (bodies, stacks, AI notes, AI interpretations, response excerpts, test names) is rendered once with generated script tags, event handler attributes, entities, Markdown and Unicode, and once with inert placeholders. Swapping each placeholder for the HTML-escaped string must give exactly the first markup, so the strings added text only and no element or attribute. One detail: HTML drops a leading newline inside `<pre>`, so React adds one; the test expects it. No bug was found.

## 2026-11-21: task 2.30

**The screen shows what the Backend said, not what the button did.** After Apply Treatment, Reset or Verify Cure, the store replaces the Patient's Treatment_State with the one in the response, and the confirmation text is built from that response ("already applied", "history was preserved"). A click alone never flips a client flag, so a failed or repeated request cannot make the page claim a treatment that the database does not have.
**"BEFORE RESET" is arithmetic on epochs.** Every finding and Verify Cure attempt records the reset epoch it ran under. An item is marked BEFORE RESET exactly when that number is below the Patient's current epoch, so the marker is right the moment a reset response arrives, without reloading history.
**RECOVERED needs evidence newer than the crash.** The telemetry line says "CURE VERIFIED FOR THE TESTED PAYLOAD" only when the newest Verify Cure attempt is PASS, it is newer than every recorded flatline, and the treatment has not changed since. A reset returns the line to "RESET, NO NEW TELEMETRY".
**Modal dialogs trap focus for free.** MUI's Dialog keeps Tab inside the dialog, closes on Escape and returns focus to the button that opened it. The export gate presses Tab six times and checks that focus never leaves the dialog.
**Clipboard only inside a click.** The copy buttons call `navigator.clipboard.writeText` from the click handler, never during render, so the static prerender never touches a browser-only API. The gate grants clipboard permission to headless Chromium and reads the text back.

## 2026-11-21: task 2.31

**Give the test decoys to ignore.** Property 37 renders the findings list and the Verify Cure panel with random reset epochs placed mostly just below, at and just above the Patient's current epoch, where an off-by-one (`<=` instead of `<`) would show. Every other field changes at random too: timestamps, treatment state and version, PASS or FAIL, and even a stored `beforeReset` flag that disagrees with the epochs. The "BEFORE RESET" chip must appear on exactly the items whose epoch is lower, and each attempt must show the treatment snapshot it stored. No bug was found.

## 2026-11-21: task 2.33

**An end-to-end test runs the whole stack, not a stand-in.** `pnpm e2e:local` creates a fresh database on the Docker PostgreSQL, migrates it, starts the built backend with no Gemini key, builds the static frontend pointed at that backend, serves `out/` and drives Chromium through Admission to Recovery for all three Patients. The Neon driver talks WebSocket to Neon's proxy and cannot reach a plain PostgreSQL, so the backend got an explicit `DATABASE_DRIVER=pg` switch that the env schema refuses in production. The first run caught a wrong test assumption: the Ledger baseline answers 201, not 200, so the test now checks "2xx and the Examination is COMPLETED" (the backend already compared the baseline with the Patient's expected baseline).

## 2026-11-21: deployed checks (CORS and headers)

**CORS preflight.** Before a cross-site request with custom headers, the browser sends an OPTIONS request asking permission. Our API answered with `access-control-allow-origin: https://sanitarium-web.onrender.com`, the allowed methods (GET, POST, OPTIONS) and headers (Content-Type, X-Session-Token), so our site may call it.
**Exposed headers and max-age.** `access-control-expose-headers: Retry-After, X-Request-Id` lets the frontend read those two headers. `access-control-max-age: 600` lets the browser reuse the answer for 10 minutes.
**No credentials.** There is no `allow-credentials` line, which is correct because the Session_Token travels in a header, not a cookie.
**Wrong origin test.** A preflight from `https://evil.example` got no `allow-origin` line, so a browser on that site cannot read our responses. The 204 status alone does not grant access; the missing header blocks it.
**Site headers.** `x-content-type-options: nosniff` (from render.yaml) stops browsers guessing file types. `strict-transport-security` (added by Render) forces HTTPS. `s-maxage=300` means Cloudflare can serve a cached page for up to 5 minutes after a deploy.
**Missing Content-Security-Policy.** The site does not yet send a CSP header, which limits what scripts a page may load. Task 1.20 adds it (or a meta-tag fallback, gate V-8).
**Reset keeps history.** Reset only returns the Treatment_State to VULNERABLE. Earlier Examinations, findings and Verify Cure attempts are kept on purpose (Req 19.2) and are marked BEFORE RESET once the reset epoch increases. Resetting a Patient that is already VULNERABLE changes nothing.
**Fallback is a feature.** The deterministic fallback keeps the app working when Gemini is missing, rate limited or wrong. Every result says which source produced it.

## 2026-11-21: latency display

**Show the measured time, even when it is tiny.** A Demo_Lab call runs in-process and often takes well under 1 ms, which `Math.round` turned into "0 ms". Rounding to 0 or adding a fake delay would both misreport what was recorded, and the number must be honest. `latencyText` now shows 2 significant digits below 1 ms ("0.042 ms"), one decimal from 1 to 100 ms and whole milliseconds above that; only an exact 0 is "0 ms". Results recorded as DIRECT_SERVICE_INVOCATION get " (in-process)" so a reader knows why the number is so small. The results table and the Verify Cure evidence both use it.

## 2026-11-21: content security policy

**What a CSP blocks.** A Content-Security-Policy tells the browser which sources a page may use. Ours allows scripts only from our own site, network calls only to our site and the API, and images only from our site or `data:` URLs. A script injected into the page, a call to a foreign server, a plugin (`object-src 'none'`), a changed `<base>` or a form posting elsewhere is refused, and the browser reports a violation. It also refuses `eval` and `new Function`: Zod 4 tries `new Function("")` each time it builds an object schema, so the contracts package now sets `z.config({ jitless: true })` as its very first import.
**Hashes instead of 'unsafe-inline'.** Next.js puts a few small inline `<script>` tags into each exported page. `'unsafe-inline'` would allow every inline script, including one an attacker manages to inject, so it would cancel most of the protection. After the build, `scripts/apply-csp.cjs` computes the SHA-256 of each of our inline scripts and lists exactly those hashes in the policy; any other inline script has a different hash and is blocked. The export gate proves this by injecting a script and checking it does not run.

## 2026-11-21: task 3.1

**What a lease is.** A lease is a row in the database that says "this process holds one slot until this time". There are 2 Examination slots and 2 job slots. To start work, the Backend inserts a lease row; when it finishes, it deletes the row. While it works, it pushes the end time forward (renews). If the process dies, nobody renews, the time passes, and the next process that asks for a slot deletes the stale row first (lazy reclaim). So a crash can never block a slot forever, and a restart does not reset the limit.
**The database keeps the clock.** Every "has this lease expired?" check is `expires_at <= now()` in SQL. The tests use a 400 ms TTL and wait until the database itself says the lease expired, instead of faking a clock.
**Only the owner can renew or release.** Each lease gets a random 128-bit owner token, known only to the process that took it. Renew and release require that token, and renew also requires that the lease is not yet expired, so a reclaimed lease cannot come back to life.
**One lock per kind.** Acquire takes `pg_advisory_xact_lock` for its kind, deletes expired rows, counts the live ones and inserts only below the limit, all in one short transaction. The lock ends with the transaction, so it can never be left behind.

## 2026-11-21: lease properties

**Property 23: bracket the database clock.** The test runs random sequences of acquire, renew, release, reclaim, keep-alive renewal, restart (a fresh LeaseService on the same database) and waiting, with a 200 ms TTL. Before and after each step it reads `SELECT now()`. A lease whose expiry is before the first read is certainly expired and must be reclaimable and unrenewable; one whose expiry is after the second read is certainly alive and must survive. Expiries between the two reads may go either way, and the in-memory model then adopts what the database did. It uses 40 runs because each run waits on real TTLs (about 27 s). No bug was found.

## 2026-11-21: property 9 counterexample

**Find the broken link before fixing.** Property 9 failed on `{"":{"__proto__":null}}`. A one-off check of that exact payload showed the write itself threw: Prisma's JSON serializer rebuilds each object by assignment, and assigning `__proto__ = null` changes the prototype instead of adding a key, which then crashes its own type check. The raw read, the executor input and the test helpers were all fine. The earlier fix rewrote the payload after `createMany`, but `createMany` still received the payload and crashed first. Now `createMany` stores a `{}` placeholder and the exact `JSON.stringify` text is written right after in the same transaction, so the payload never passes through Prisma's serializer.

## 2026-11-21: task 3.3 (Property 24, lease ownership under concurrency)

**Testing races with bounds instead of one exact answer.** When several processes ask for slots at the same moment, the winner order is random, so the test cannot predict which acquire succeeds. It checks bounds instead: every acquire up to the slots free at the start must succeed, and no more than the free slots plus the slots released in the same round may be granted. Separate Prisma clients (separate connection pools) stand in for separate processes, and the per-kind advisory lock is what keeps the count from overshooting.

## 2026-11-21: task 3.4 (Examination run controller)

**Two clocks with two jobs.** Each Examination run keeps its own process timers: a 90 s deadline, a 60 s deadline for the test run, and a renewal timer every 30 s that extends both leases in the database (each renewal gets 10 s, or the run stops as INTERRUPTED). These timers only stop work that is in progress. Whether a lease has expired is still decided by the database `now()`, so after a restart nothing depends on the old process's timers. A RUNNING Examination without a live lease is an orphan and becomes INTERRUPTED the next time it is read, before a new Examination starts, or at startup. The tests drive the process timers with a manual clock passed in through Nest, while the leases stay in PostgreSQL. A gate that pauses the third test case shows that the deadline keeps the 2 finished results and counts the other 7 as not executed. Database writes are never abandoned halfway, because a write that commits after finalization would change the counts; the per-test-case transaction commits only while the row is still RUNNING.

## 2026-11-21: task 3.5 (Property 31, pipeline invariants)

**A schedule, a timeline and one rule for ties.** Each of the 100 runs is a random schedule for one Examination: which steps are slow (baseline, generation, any of the nine cases) and for how long on the manual clock, which call throws, which renewal tick fails (zero rows, an error, or a hang until the 9 s renewal timeout) and whether the baseline mismatches. A separate oracle replays the schedule on its own timeline (90 s deadline from the start, 60 s job deadline from the end of generation, the failing tick) and predicts the status, the counts and the exact clock time at which the run ends. The test then checks the HTTP answer, the rows (findings only for executed cases), zero leases, zero timers, no RUNNING row, and that a repeated `clientRequestId` gives 202 while running and the same Examination afterwards. The clock is advanced one timer at a time and the test waits for each database renewal to return before moving on, so a slow database never looks like a lost lease. Delays end in `...001` ms so two events never fall on the same instant. To check the oracle itself, the job deadline was shifted by 1 ms in the oracle; the test failed within two runs. No bug was found in the pipeline.

## 2026-11-21: task 3.6 (per-Session execution quota)

**Reserve first, refund the rest.** Each Session may run 300 executions per 24 h. Before an Examination runs anything, one SQL `UPDATE` adds 11 (the baseline plus the 10-case maximum) to the Session's counter, but only if the result stays at or under 300; if the window has ended, the same statement starts a new one at database `now()`. Zero updated rows means the quota is spent, and the request gets 429 with the remaining count, the reset time and `Retry-After`. Every executor call is counted, and a `finally` block gives back what was not used: a fallback run uses 10, so 1 comes back; a 503 for a full job slot gives back all 11. Two requests racing on the same Session cannot both squeeze in, because PostgreSQL makes the second `UPDATE` wait for the first one's row lock and then re-checks the condition on the new value. The tests move the window by writing `exec_window_start = now() - interval '24 hours 1 second'` instead of faking a clock.

## 2026-11-21: Property 23 flake

**A flaky test can have a correct product and a wrong oracle.** Property 23 failed about once in four full runs. Every check in it compared lease expiries with database clock readings taken just before and just after each statement, except the keep-alive step, which assumed "sleep 80 ms, then renew" would always reach the database before a 200 ms lease ran out. With 15 test workers sharing one Docker PostgreSQL, the renewal sometimes arrived late, the database correctly said the lease had expired, and the test called that a bug. The fix applies the clock brackets to every renewal too: expired before the bracket means the renewal must be refused, unexpired after it means it must succeed. A counter checks that at least one keep-alive really kept a lease alive past its original expiry, so the test cannot pass by skipping its main point. The occasional P1001 came from `prisma migrate deploy` hitting the busy database during setup; the test helper now retries it the same way the production deploy script does (connection errors only, 5 attempts, 3 s apart).

## 2026-11-21: task 3.7

**Count inside the lock, with the database clock.** A new Session is admitted only if fewer than 10 Sessions have `created_at` within the last 60 s of `now()`, fewer than 200 are unexpired, and `pg_database_size` is at most 800 MB. All three are read inside the create-Session transaction, after the global advisory lock and after the resume lookup. The lock means two simultaneous creations cannot both see "9 so far". Doing the resume lookup first means a returning visitor is never turned away, even at full capacity. No counter table is needed, and a restart cannot reset the budget because it is just a count of existing rows. **The request window is a speed bump, not a lock.** The 120 requests per minute window lives in process memory, so every Render restart resets it. It is one window for the whole process: a per-visitor window would need the visitor's IP, and trust proxy is off, so the IP would be Render's proxy. Health checks skip it, and CORS runs before it, so a browser can read the 429.

## 2026-11-21: task 3.8

**Check and count in one statement.** `GeminiBudget.tryConsume()` is a single `INSERT ... ON CONFLICT DO UPDATE ... WHERE ... RETURNING`. A new Pacific day inserts its row with both counts at 1; an existing row is incremented only while the day count and the current UTC minute's count are below their caps. When the condition fails, PostgreSQL returns no row, and that empty result is the answer "RATE_LIMIT" (a value, not an error). Two calls racing on the same row wait for each other's row lock and re-check the condition on the newer row, so 20 concurrent calls with a cap of 5 admit exactly 5. Time is moved in the tests by writing rows for the previous minute or day with keys computed by SQL from `now()`, never by faking the clock.

## 2026-11-21: task 3.9

**A restart test needs something that resets and something that must not.** Property 25 plays random sequences of Gemini calls, Session creations, resumes and execution reservations against the full app, and restarts it at random by booting a fresh Nest app on the same database. A small in-memory model predicts every answer: after each step the database counters must equal the model exactly. The request window is the control: it lives in process memory, so after a restart a full window admits requests again, while the Gemini, creation and quota counters carry on from their rows. Counters at the end of the test prove each limit was actually reached and that a full window was emptied by a restart, so the property cannot pass without testing anything. No bug was found.

## 2026-11-21: Property 23 flake, second cause

**Print the failing assertion, then pin the case.** With the reporter now printing the failing check, a pinned example (`acquire`, wait 260 ms, `renew`, `release`) failed at once: `release` returned `true` where the test expected `false`. Once a renew is refused because the lease expired, the test filed that handle as "lost" and assumed a lost handle can release nothing. But the expired row stays in the table until something reclaims it, and it still carries the same owner token, so release deletes it. That is correct and harmless: the row was dead anyway, and a reclaim would delete it too. Under full-suite load a renew 137 ms after acquire could already land after the 200 ms expiry, which is why the failure showed up only in busy runs. The test now expects release to delete exactly the rows that still exist with that owner token, and checks that a lost handle only ever removes a row that has expired by database time. The pinned example stays in the test as a regression case. The suspected cause, Postgres `now()` being the transaction start inside acquire, did not apply: every bracket is read before the transaction begins, so a stale `now()` can only fall inside the bracket.

## 2026-11-21: task 3.10

**Cleanup without a scheduler.** Render Free has no cron, so old data is removed when a new Session is created. The request does not wait for it. A single row (`maintenance_state` 'cleanup') says when the next run is due. A run starts only if one `UPDATE ... WHERE next_run_at <= now() AND lease_until <= now()` changes that row, so when several requests or instances try at once, the database lets exactly one through (the test fires 8 at once and gets 1 run). Each run deletes at most 100 expired Sessions, and `ON DELETE CASCADE` removes everything they own. The DELETE checks `expires_at <= now()` again after taking the row locks, so a Session whose activity was extended a moment earlier is never deleted. If the run fails, the next attempt waits 5 minutes. The test proves this with a real database error: a trigger that refuses deletes.
**Retention by count.** After an Examination finishes, only the newest 10 of that Patient are kept. One SQL statement deletes the older ones and adds the number deleted to `patient.deleted_history_count`, so the screen can say "N older Examinations deleted" and not show missing rows. A RUNNING Examination, and the one that just finished, always rank first, so neither can be deleted.

## 2026-11-21: task 3.11

**Move database time on a grid.** Property 21 never fakes a clock. It shifts the Session's timestamps back in SQL (`last_activity_at - make_interval(...)`), which is the same as the database clock moving forward. Every move is a multiple of 70 s, so the model's "seconds since last activity" is never within 20 s of the 300 s throttle and "seconds until expiry" never within 20 s of zero. The second or two a run takes in real time can then never flip a prediction, and the oracle can be exact: Admission writes exactly when the Session is active and the last write is more than 5 minutes old (then expiry is last activity + 24 h), reads, resume and health change neither column, and an expired token gets 401 or, on `POST /sessions`, a brand new Session. 100 runs, about 6 s, no bug found.

## 2026-11-21: task 3.12

**Race the cleanup against the users it must not hurt.** Property 22 builds up to 8 Sessions per run with expiry times set in SQL (expired up to an hour ago, or exactly now, or active for 30 s to an hour) and full history rows, then fires 1 to 4 cleanup claims on two connection pools while other requests push some Sessions' expiry an hour ahead after a random 0 to 25 ms delay. Exactly one claim may run. A Session whose extension committed must survive, which works because the DELETE checks `expires_at <= now()` again on the locked row; when the cleanup locked the row first, the extension finds nothing to update. The batch limit holds, the batch is never cut short while untouched expired Sessions remain, and no history row is left without its Session. Counters require that both race outcomes and a full batch actually happened. 100 runs, about 10 s, no bug found.

## 2026-11-21: task 3.13

**Bytes, characters and escaped bytes are three different sizes.** Property 32 cuts texts at their stored byte limits (body 8192, stack 4096, justification 300, observation 600) and compares `truncateUtf8` with a separate oracle that cuts the raw UTF-8 bytes and then steps back over continuation bytes (`10xxxxxx`), so a 2-, 3- or 4-byte character at the boundary is dropped whole instead of split. That part held. The Autopsy part found a bug: each report field was clipped by UTF-8 bytes, but the 16 KB limit applies to the JSON text, where a quote or newline takes 2 bytes and a control character 6. A source context of 4000 quotes and 4000 U+0001 characters made `deterministicAutopsy` throw instead of producing a report. Now, if the normal report would pass 16 KB, every field is clipped by its escaped size, which bounds the report at about 8.4 KB; normal reports are unchanged. Retention: N Examinations finish one after another, each followed by a prune; exactly one is deleted per Examination after the tenth, the oldest first, and its TestCase, results, Finding, Autopsy and Verify Cure attempt go with it. 100 runs, about 5 s.

## 2026-11-21: task 3.14

**Recover a lost answer by asking again with the same key, then watch, never stream.** If the 105 s `POST /examinations` times out or the connection drops, the Frontend sends the same request again with the same clientRequestId (after 1.5 s, 3 s, 6 s ... at most 30 s, for at most 150 s), so the Backend returns the existing Examination instead of starting a second one. A 202 means "still RUNNING", and only then does a small polling controller ask `GET /examinations/:id` every 1.5 s, slowing down (3 s, 6 s, 12 s, 24 s, 30 s, or longer when Retry-After says so) on 429 or 503, and stopping at a terminal status or after 150 s. The controller is a pure reducer with the clock, sleep and fetch injected, so tests replay any answer sequence instantly. A 503 CAPACITY shows a themed notice whose retry button stays disabled until Retry-After has passed, so a user cannot create a tight loop either. INTERRUPTED and ABORTED_TIMEOUT notices name the counts, give a plain reason and say the completed results were kept.

## 2026-11-21: task 3.15

**A fake clock turns two and a half minutes of polling into one millisecond.** Property 35 runs the polling driver with an injected clock whose `sleep` just adds the requested time, and a scripted `GET` that answers RUNNING, a terminal status, 429/503 with or without Retry-After, 5xx, network errors, timeouts or client errors after a random delay (up to 30 s). A separate model with its own constants predicts the exact time of every status check and why polling stops. The test compares both and also checks the rules directly: nothing is sent for a terminal start, the first check comes 1.5 s after the observed RUNNING, a RUNNING answer is followed by exactly 1.5 s, a slowed answer by more than 1.5 s, at least Retry-After and at most 30 s (or Retry-After), back-to-back slowdowns never shorten the wait, no check follows a terminal or stopping answer, and none is sent later than 150 s after the start. Counters make sure the 150 s stop, a terminal stop after polls, a terminal start and a Retry-After above 30 s all happened. 100 runs, about 1 s, no bug found.

## 2026-11-21: task 3.16

**A restart drill needs a process that wakes up late.** The drill parks a real Examination in one app whose timers never fire (no renewal, no deadline: a frozen process) and boots a second app on the same database as the restarted one. The second app keeps the lease and the quota reservation until the 5 s TTL passes by database time, then marks the Examination INTERRUPTED. When the frozen app woke up, it still wrote its TestCases and planned count into the INTERRUPTED row, because that one write did not check `status = 'RUNNING'`. Every write a run makes after it started must be conditional on the row still being RUNNING; now the TestCase write is too.

## 2026-11-21: hospital-detail tokens

**A decorative color must never carry meaning.** The new teal `accent` (`#2EC4D6`) is only for headings, ward signs, chart labels and frames. If it also meant "fine" or "done", a reader who cannot tell teal from the green `healthy` color would miss that meaning, which breaks the "never color alone" rule (WCAG 1.4.1). State keeps its icon plus text plus color, and the hue gap (186° against 159° for `healthy`) only helps sighted readers tell decoration from state. Its contrast is 9.5:1 on the page and 9.1:1 on panels, above the 4.5:1 text minimum.
**Decoration is exempt from the non-text contrast rule.** The 3:1 rule (WCAG 1.4.11) covers graphics a user needs to understand or operate the page, such as waveform strokes and focus rings. The EKG grid (`#14201C`, about 1.2:1) carries no information, so it may be faint. It must still never sit under text in a way that lowers text contrast, so it stays behind or outside text areas.

## 2026-11-21: task 5.1

**A contrast test should also test its own rules.** The test computes WCAG 2.x contrast for every declared (foreground, background, size) pair, but a ratio check alone would let someone declare crimson at 12 px or on a light surface and still pass, because crimson clears 4.5:1 on dark panels (5.26:1 on bg, 5.01:1 on panel). So the declared pairs also go through usage rules (crimson text at least 14 px, crimson only on bg or panel, no `grid` pair), and the test feeds those rules deliberately bad pairs to prove they reject them. Lowest declared ratios: crimson text 5.01:1 on panel (needs 4.5), textMuted 7.79:1 on panel.

## 2026-11-21: tasks 5.2 and 5.3

**One function decides what the heart monitor says, and it reads only what was recorded.** `deriveEkgState` in `packages/contracts` takes the latest Examination's results and findings, the Verify Cure attempts and the Patient's treatment version and reset epoch, and walks the design 4.3.4 rows in order: nothing recorded (IDLE, or "RESET, NO NEW TELEMETRY" when everything is older than the last reset), a current PASS newer than every flatline (RECOVERED), a flatline under the current treatment (FLATLINE), any non-VALID_REJECTION finding (ADVERSE), otherwise STABLE. It also returns waveform points (2xx pulse, 4xx notch, 5xx flat) and none at all while IDLE, so the screen never fakes activity. The frontend had its own copy of these rules; it now calls the shared function, so the Backend-shaped data and the UI cannot drift apart.

**"Depends only on recorded data" can be tested directly.** Property 33 runs the function twice under two different fake clocks, once more with unrelated keys added and the attempts shuffled, and compares all three readings; then it compares the result with a separate oracle that merges everything into one time-ordered table. A random generator alone reached some states in only about 4% of inputs, so a 100-run test would miss a state about 1 run in 60; weighted input families (empty, after reset, calm, generic) lift every state to about 12% or more, and the test asserts that each state was seen. No bug found.

## 2026-11-21: flatline rule (Req 29.2, user decision)

**When two spec documents disagree, the user picks, and the code says which won.** Design 4.3.4 said a newer treatment makes a recorded flatline stale, so the monitor showed "ANOMALIES RECORDED" right after Apply Treatment, before anyone had checked the cure. Req 29.2 says a recorded Flatline shows the Flatline state. The user chose the requirement: the monitor now stays on "FLATLINE RECORDED" until a Verify Cure PASS newer than the flatline. The old rule compared treatment versions, which also hid flatlines after a Reset, because the backend Reset raises the version too. The new rule uses the reset epoch for that job instead: only flatlines recorded in the current reset epoch count (the Examination's epoch for its results, the attempt's snapshot epoch for its replay).

## 2026-11-21: task 5.4

**What we learned: an honest monitor has to know when it does not know.** The mini EKG on a Patient card reads the same `deriveEkgState` as the large one, but the page loads a Patient's latest Examination and Verify Cure history only on request. Without a guard, a card would say "NO TELEMETRY RECORDED" or "FLATLINE RECORDED" while the data that says otherwise is still on its way. Each card now loads its own Patient's data (the store skips repeat loads), and until it arrives the monitor says "TELEMETRY NOT LOADED" and draws nothing.

**What we learned: SVG scaling and stroke width are separate decisions.** The monitor uses a fixed `viewBox`, `width="100%"` and `preserveAspectRatio="none"`, so it fills any card width from 360 px up without horizontal scroll. Stretching would also stretch the line thickness, so every stroke uses `vector-effect="non-scaling-stroke"`. The 2 px trace keeps the 3:1 contrast of its token at every width.

**What we learned: motion should be optional decoration on top of a complete still image.** The waveform is one static `<path>` built from the recorded results. The only moving part is a faint sweep bar (Framer Motion `LazyMotion` with `domAnimation`, one pass every 4 s, far below 1 Hz). Under `prefers-reduced-motion: reduce` the bar is not rendered at all, and the drawing is otherwise identical, which the unit test checks by comparing the path data. IDLE has no path and no bar, so nothing on screen suggests activity that was never recorded.

## 2026-11-22: task 5.13 (journey step)

**A decision table read from the top.** `deriveJourneyStep` checks the seven rows of design 4.3.4.2 from row 7 (Recovered) down to row 1 (Admit) and returns the first that holds. A final residual row makes the function total, so the Journey_Step_Bar can never be left without a step. "Since treatment" compares the attempt's stored treatment version and reset epoch with the current ones, so it needs no clock. The step-3 label ("Crash found" or "Finding recorded") comes from a per-seed constant, and a backend test checks that constant against each seed's primary rule.

## 2026-11-22: task 5.14 (Property 43)

**A coverage check catches a weak generator.** Property 43 compares `deriveJourneyStep` with a row-by-row copy of the 4.3.4.2 table and records which row each run hit. One run never reached row 4 (an Autopsy recorded, treatment not yet applied), because random data rarely combined all four conditions. No step was wrong, but the test would have passed without checking that row. An extra "early" input family (untreated, current Examination with a primary finding) now reaches it every run.

## 2026-11-28: tasks 5.15 and 5.16

**One step function, many views.** The Journey_Step_Bar, the action key and the summary sentence all read the same `deriveJourneyStep` result, built from recorded data only by `buildJourneyInput`. While a new Examination runs, the Room keeps the previous terminal Examination, so the step stays put and only the key becomes `aria-disabled` (still focusable, so keyboard users can reach it and read "EXAMINATION IN PROGRESS").

## 2026-11-28: task 5.17

**Group first, then show details on request.** `resultsOverview` is a pure function that splits the latest Examination into the primary finding, other weaknesses and a count of correct rejections, and builds the always-visible label line (source, modes, status, NOT EXECUTED, BEFORE RESET) from recorded data. The full table moves behind a native "Show details" button with `aria-expanded` and `aria-controls`, so Enter and Space work without extra code. "NOT COVERED BY THIS TREATMENT" appears on other findings only once the primary finding has an Autopsy or a Verify Cure attempt.

## 2026-11-28: task 5.18

**One live region, fed by a queue.** The Status_Area lists every active mandatory notice (severity text, icon, color, full text) and holds the page's only `aria-live="polite"` region. A small announcer writes one message at a time and keeps each for 700 ms, so a fast pair such as "Examination started" then "Examination completed" is read in order instead of the first being overwritten. The export gate used to read the region immediately after the result appeared; it now waits up to 5 s for the expected message, because the newest message can arrive a moment after the screen updates. Static rendering reads a zustand store's initial state, so the "exactly one live region" test writes the ACTIVE state there for one render and restores it.

## 2026-11-28: task 5.19

**One owner per control and per notice.** The Room now opens with the step bar and one maroon key for the next step. The care panels lost their own Apply and Verify keys, so a button never appears twice. Limit, stopped-polling and interrupted notices are listed only in the Status_Area under the sticky header, which also holds the "Start a new Examination" retry. While a new Examination runs, the Room keeps showing the last finished one: a small state hook remembers it during render, so no effect is needed. The step, EKG and results stay put until the new answer arrives.

## 2026-11-28: tasks 5.20 and 5.21

**A mock built from the shipped components.** The flatline mock is one HTML file rendered with `renderToStaticMarkup` from the existing Journey_Step_Bar and StepActionPanel plus static drawings in the draft DARK colors. Jest runs the script (`pnpm --filter frontend mock:flatline`) only because it already compiles TSX and the `@/` paths; no route is added, so the static export still has only `/` and `/help/`. The decorations sit in reserved bands (room layer, 12 px vent strip, paper margin) with `aria-hidden`, so they can never cover text.

## 2026-11-29: Stage_Color_Sets (5.22)

**Crossfade contrast.** When a background fades between two colors while the text color stays fixed, the worst contrast is at whichever end is closest to the text's luminance. Here every stage gets lighter than DARK, so the worst point of each crossfade into DARK is DARK itself (5.36), and the test samples 21 steps to prove there is no worse midpoint. Pinning every computed ratio to the design table in the test keeps the documented numbers from drifting away from the hex values.

## 2026-11-22: tasks 5.24 and 5.25

**The room's condition is a lookup on the EKG state.** `deriveDecayStage` maps IDLE and STABLE to STERILE, RECOVERED to STAINED, ADVERSE to DIMMING and FLATLINE to DARK, and reads nothing else, so it can only show what was recorded. The ward takes the worst of the three Patient stages. Property 42 reuses the Property 33 input generators (moved to `ekg.fixture.ts`) and checks that a RUNNING Examination or a newer reset cannot change the stage the wrong way.

## 2026-11-29: stage themes and token migration (5.23)

**Nested themes per surface.** A color pair is only checked if both colors are declared together, so each surface (beige casing, chart paper, CRT glass) gets its own MUI theme and components switch it with a nested `ThemeProvider`. Inside a CRT readout, `text.primary` and `warning.main` resolve to phosphor text and the adverse role, so the same `Typography` props stay correct on every surface. The state role colors live only in those CRT readouts.

## 2026-11-30: task 5.26

**The stage is a wrapper, not a flag on every component.** `DecayScope` sets `data-decay-stage`, the `--sc-*` CSS variables and a nested MUI theme once, so every casing, chart and key inside picks up the stage colors without knowing the stage. The header and the Status_Area read the view's stage from the store (STERILE while the Awakening screen shows). A stage change of the view on screen is announced once ("Ledger room condition: dark"); the first stage after a view opens or its telemetry loads is only a baseline, so opening a Room says nothing and a no-op reset stays silent.

## 2026-11-30: task 5.27

**Decorations can't cover text if they have their own lanes.** Each graphic (vent slats, stains, smears, vignette, the morgue-drawer handle) is an `aria-hidden`, `pointer-events: none` SVG or gradient placed only in a reserved band: the room layer behind the opaque casings, a 12 px vent strip at the top of a casing, or the 24 px punched margin of chart paper. One table (`STAGE_DECORATIONS`) says which stage draws what, and the test renders every decoration per stage and checks it matches the table. The toe tag and stamps are the exception: they are text, stay visible to screen readers and appear only when the record says so (FLATLINE, or the finding's own Failure_Class; never for VALID_REJECTION).

## 2026-11-30: task 5.28

**Darken once, keyed by the response.** Every response that can show a new crash passes its results to `observeFlatlines`, which compares their ids with the ones already seen (anything loaded by a plain `GET` counts as history). Only new flatlines for the open Room leave a token `{ patientId, responseSeq }`, and the Room's `DecayScope` uses it once, in the same render that switches to DARK, so CSS crossfades the backgrounds over 2 s while the text colors change at once. A reload has no token, so the Room is DARK immediately. The DIMMING flicker is a 2 s keyframe between the declared high and low colors, and both effects sit inside `prefers-reduced-motion: no-preference`.

## 2026-11-30: task 5.29

**Place decorations by surface, not by screen.** Three small helpers (`RoomDecor`, `CasingDecor`, `PaperMarginDecor`) read the stage from the nearest theme and draw into one reserved band each; a casing or chart only adds the helper and the padding that keeps the band free. The toe tag and the "FLATLINE RECORDED" stamp sit in the chart header band and show only while the recorded state is FLATLINE, and finding charts use the same stamp component as the 5.27 tests. The Playwright journey now reads the stage sign plates: DARK after Execute, STAINED after Recovery, STERILE with "RESET RECORDED. HISTORY WAS PRESERVED" after Reset, and the ward text alongside.

## 2026-11-29: task 5.30

**A display rhythm is a schedule, not a measurement.** `buildBeatStrip` turns each recorded result into one beat slot (2xx a normal complex, 4xx a weak one, anything else flat) and picks the timing from the EKG_State only: 1000 ms slots for STABLE and RECOVERED, 60000 / 110 ms on average for ADVERSE, flat slots for FLATLINE. ADVERSE varies each slot by a factor chosen from the status code and position, then rescales all slots so the mean is exactly 545.45 ms, and adds a pause after each result that has an anomalous finding. The rate text ("RHYTHM 60/MIN") is tagged "atmosphere" because no heart rate was ever measured. `beatTimes` lists the R-peaks once, so the pen and later the beeps read the same times.

## 2026-11-29: task 5.31

**Animate through refs, not state.** `BedsideEkg` draws the loop path twice, each copy clipped by its own rectangle: the current pass from 0 to the pen, and the previous pass from 6% ahead of the pen to the right edge, which leaves an erased gap in front of the pen. One `requestAnimationFrame` loop writes the rectangle widths and the pen dot position straight onto the SVG elements through refs, so React does not re-render 60 times a second. The loop stops while the tab is hidden and is cancelled on unmount. With reduced motion the same path is drawn once, with no clips and no pen, and every text stays. The text alternative now ends in ", leads not connected" for IDLE and ", no pulse" for FLATLINE, and the visible texts sit outside the `role="img"` element so screen readers can still read them as text.

## 2026-11-30: task 5.33

**Retire the old component in one change.** The cards and the Room now use `BedsideEkg` (mini and large), and `EkgMonitor` with its sweep and its tests is deleted in the same commit, so no screen can show both drawings. The export gate and the Playwright journey now look for the bedside monitor and assert "LEADS NOT CONNECTED" while IDLE and after Reset and "NO PULSE" after Execute. The moving trace is two clipped copies of one path, so a locator that reads its stroke must pick `.first()`.

## 2026-11-30: task 5.34

**Put the audio clock behind a port.** The sound engine talks only to an `AudioBackend` port (clock, running state, oscillator, gain), so the tests use a recording fake and check the schedule itself: nothing is created before activation or while sound is off, the master gain is only ever set to 0 or 0.2, and after a mute every source stops by `t + 0.04 s` on the audio clock. Voices never overlap: beeps that would land inside the alarm or the flatline tone are dropped or cut, and when one response asks for both, the alarm plays first and the tone starts 250 ms after it. A stop time earlier than a source's start means the source never sounds, which is how a mute also cancels sounds scheduled for later.

## 2026-11-30: task 5.35

**Browsers decide when audio may start.** An `AudioContext` created before a user gesture stays `suspended`, and not every key counts as a gesture, so the SoundProvider calls `resume()` inside the first qualifying `pointerdown`, `keydown` or `touchend` and treats sound as activated only once the context reports `running`; otherwise its listeners stay attached for the next input. Beeps come from a 50 ms timer that looks 200 ms ahead on the same rhythm clock as the pen trace and books each beat on the audio clock. The alarm is driven by the store's per-response flatline counter, so it sounds at most once per response and its announcement is made whether sound is on or off.

## 2026-11-30: task 5.36

**Read browser storage without a hydration mismatch.** The static export is prerendered with no `window`, so the stored sound preference cannot be read during render. Calling `setState` in an effect works but triggers an extra render, and the React lint rule rejects it. `useSyncExternalStore` solves both: the server snapshot is the default ON, the client snapshot reads `sanitarium.sound.v1`, and saving notifies subscribers. The Playwright test holds the readiness probe so the Awakening_Screen stays visible, switches the toggle off, reloads, and checks it is still off.

## 2026-11-30: task 5.8

**A fixed element that never covers content.** `position: fixed` would float the Watcher over text while the page scrolls. Instead the Room grid reserves a right column from 900 px, and the eye sits in it with `position: sticky; bottom: 16px`: it stays in the viewport's bottom corner while the Room scrolls but can only ever overlap its own empty column. The eye's mood is a pure function (`watcherMood`): closed while an IntersectionObserver sees the Autopsy panel on screen, narrowed on FLATLINE, relaxed on RECOVERED. The pupil writes its transform through a ref once per animation frame, so pointer moves cause no React re-render.

## 2026-11-30: task 5.9

**Put a rule where its test can reach it.** Property 33 lives in `packages/contracts`, and that package cannot import frontend code. So the whisper templates went into a pure `deriveWhispers` in contracts, next to `deriveEkgState`, and the frontend only renders its output on CRT glass. The property test now also checks every whisper: either it links to an existing finding of the current reset epoch and quotes that finding's recorded status, or it is the single ambient line tagged "atmosphere".

## 2026-11-30: task 5.10

**Animate the sentence, not the key.** A Framer Motion fade keyed on the journey step mounts its children again on every change. Wrapping the whole StepActionPanel that way would drop keyboard focus from the primary key each time the step moved. So only the summary sentence is keyed; panels fade once on mount without a key. The textured stains and smears use a static `feTurbulence` displacement filter, with ids from `useId` stripped to `[A-Za-z0-9_-]` so `url(#id)` never needs escaping.

## 2026-11-30: task 5.5

**Test the keyboard with the keyboard.** `locator.focus()` skips the browser's keyboard-modality check, so `:focus-visible` and MUI's `Mui-focusVisible` class may not apply and a focus-ring test can pass or fail for the wrong reason. The new Playwright test presses Tab until each control holds focus, then reads the computed outline (2 px solid `rgb(47, 95, 208)`, 2 px offset) and operates the control with Enter or Space. Reviewing the layout for it showed one gap: a scrollable `<pre>` with a 240 px max height had no tab stop, so keyboard users could not scroll a long response body. It now has `tabIndex={0}`.

## 2026-11-30: task 5.6

**Restyle without touching the machine.** The Awakening polish changed only components: the title became a casing sign plate, the rotating messages moved onto a CRT readout, Retry became the panel's one maroon key, and the Session-creation capacity notice is now also listed in the Status_Area. The gate reducer and its Property 34 test were left as they were. The export gate compares the message text exactly, so a decorative prompt glyph in front of each message would have broken that check. It was left out instead of being hidden with CSS.

## 2026-11-30: task 5.7

**Help text must match the build it ships in.** The `/help/` data handling notice says that tests and Autopsy reports come from the rule-based generator and that no Examination data goes to an AI provider. That is true only while no Gemini code exists, so task 4.11 has to replace it with the Req 16.6 wording when Phase 4 lands. The export gate now checks each help topic and fails if the page uses the word "secure". The Sound_Toggle label is written out on the page instead of being imported, because a constant exported from a `'use client'` module becomes a client reference when a server page imports it.

## 2026-11-23: task 5.11 axe scans

**axe in the browser, every stage.** `e2e/a11y.spec.mjs` drives one Ledger journey by keyboard only and runs `@axe-core/playwright` (WCAG 2.x A and AA, color-contrast included) in all four Decay_Stages at 360 px and 1920 px. The ADVERSE (DIMMING) state comes from a new Examination after Recovery: the treated Patient still has two non-primary anomalies and no Verify Cure yet. A test-only style holds the flicker at its darker level. No code violations were found. Two failures came from the test itself. The first was a contrast hit while the reset dialog was still fading in, so the test now waits for opacity 1. The second was a second `aria-live`, which turned out to be Next.js's built-in `next-route-announcer`. It sits in a shadow root and has no opt-out, so the check counts the light DOM and allows only that one shadow host.

## 2026-11-22: task 4.2 (Redactor)

**A type that only one module can make.** `Sanitized<T>` is `T` plus a brand keyed by a symbol that `redaction/redactor.ts` never exports, so the only way to get one is to call `redactor.sanitize` or `sanitizeText`. The prompt builder (4.4) will accept only that type, so passing an unredacted payload to Gemini becomes a compile error. Stored stack traces are redacted before truncation (a cut cannot leave half a secret the pattern would have caught), and every log line passes through the same text rules. Long random runs count as secrets only when they contain a digit, so UUIDs, file paths and long identifiers survive.

## 2026-11-22: task 4.3 (Property 26)

**Plant the secret, then look for it.** The generator builds random JSON trees whose strings mix filler words with planted emails, phone numbers, bearer tokens, JWT-like triples, keys, long hex runs and credential URLs, and whose keys include `password`, `Authorization`, `cookie` and `__proto__`. Each planted secret travels with the tree, so the test knows exactly which substrings must be gone. It deep-freezes the input, then checks that no planted secret survives, keys and shape are unchanged, filler-only strings stay identical, and a second pass changes nothing. Writing the generator exposed a rule-order gap before the first run: a phone pattern could take the last digits of a hex run and leave the rest too short to count as a long run, so the long-run rule now runs before the phone rules.

## 2026-11-22: task 4.4 (prompt builder)

**Data cannot close its own tag.** `buildPrompt` takes only `Sanitized<JsonObject>` and puts it as JSON inside `<untrusted_data>`. `<` and `>` are written as the JSON escapes `\u003c` and `\u003e`, so a payload holding `</untrusted_data>` stays text and the tag closes only once. Over 24 KB, the largest string is cut first to a prefix plus `…[TRUNCATED: n bytes omitted]`, and the cut prefix is redacted again because a cut can complete a pattern (a phone number whose next digit was dropped). A literal marker already in the data is rewritten with ASCII dots, so the marker means a cut happened.

## 2026-11-22: task 4.5 (Property 27)

**Ask the builder twice.** The test plants secrets in random Patient inputs of any size (multi-byte text, `</untrusted_data>`, a literal marker, large number arrays), builds the prompt under a random limit between 1500 bytes and 24 KB, and checks the instruction, the single tag pair, that no planted secret or unredacted payload appears, and that every string in the data is already redacted. To know whether a cut was due, it builds the same input again with no limit: the prompt is truncated, and shows the marker and `_truncated`, exactly when that uncut prompt is over the limit. A counter fails the test if fewer than 10 runs reach the cut path. No bug was found.

## 2026-11-22: task 4.6

**Read the installed types, not memory.** The Gemini SDK's `.d.ts` files settled the call shape: both `responseSchema` and `responseJsonSchema` exist, `abortSignal` only stops the client (Google still runs and bills the call), and two settings can re-send a request (`retryOptions.attempts`, documented as 5 when not given, and `automaticContinuation`, on by default), so the adapter sets 1 attempt and turns continuation off. A port with one adapter keeps the SDK in a single file, and a scripted fake replaces it in tests through Nest DI, so no test ever calls Google.

## 2026-11-22: task 4.7 (Gemini in the TestGenerator)

**Cheap checks before the paid one.** The generator now tries Gemini once per Examination, in a fixed order: no key means NOT_CONFIGURED; less than 27 s left (Gemini timeout plus the execution reserve) means TIME_BUDGET; then the database budget is consumed, and zero rows means RATE_LIMIT. Only after those checks does the gateway get called. The key and time checks run first so a skipped call never spends a count. A count spent on a call that then fails is never refunded. The remaining time comes from a `now()` added to the run's timer port, so the manual test clock drives it too. `generate` never throws: a budget database error becomes PROVIDER_ERROR and the fallback, so the journey with no key behaves exactly as before.

## 2026-11-22: task 4.8 (Property 29)

**Test the text, not the parsed value.** The test feeds raw response text through the real SDK adapter (its client is a scripted function, so nothing leaves the machine) and then the TestGenerator. The inputs include valid envelopes, envelopes cut in half, random strings, empty text, and items whose names, notes, payloads and envelope keys carry URLs, HTTP methods and headers. Every run must give a valid set: AI payloads must be ones the model offered, fallback payloads must be the seed's, and the fallback reason must be INVALID_OUTPUT. To check the request side, the inline ExecutionRequest in the orchestrator became a small function, `adversarialRequest`. The test checks its exact keys: the stored Patient's id and seed key plus the TestCase payload (the same object), and nothing the model could steer. No bug was found.

## 2026-11-22: task 4.9 (Autopsy via Gemini)

**Let the model write prose, not facts.** The new `AutopsyGenerator` follows the same order as the TestGenerator: no key means NOT_CONFIGURED, less than the 12 s Gemini timeout left on the 15 s Autopsy deadline means TIME_BUDGET, then the database budget, then one gateway call. The deadline starts when the request arrives, and a timer aborts the call when it runs out. The prompt gets the whole evidence object (payload, response excerpt, stack, source context) only after it passes through the Redactor. A valid answer replaces only the four prose fields of the rule-based report (root cause, interpretation, remediation, commentary). Severity and confidence still come from the Classifier rule, the evidence list stays the recorded evidence, and the code example is still built from the stored source context. So the model can never call its own code an exact patch. Extra keys, missing fields or an oversized report give INVALID_OUTPUT and the rule-based report. A repeat request reads the stored row before any of this, so it spends no Gemini call.

## 2026-11-22: task 4.10 (Property 30)

**Generate the settings, not only the input.** The test draws timing settings that pass the startup rules (Gemini timeout, execution reserve, Examination and Autopsy caps), then a remaining time just below the threshold that applies: Gemini timeout plus reserve for an Examination, Gemini timeout alone for an Autopsy. Negative values stand for a deadline that already passed. The fake gateway is configured and would answer with valid output, so only the time rule can stop the call. In every run, both generators return the deterministic fallback with reason TIME_BUDGET, the fake records no call, and the budget counter stays at zero, so a skipped call never spends quota. No bug was found.

## 2026-11-22: task 4.11 (AI labels and the Gemini data notice)

**Label the AI path before it runs live.** The grouped results now show the discard count ("2 AI ITEMS DISCARDED") in the label line, the AI note of the primary test as "AI NOTE (UNTRUSTED)", and the source of each short card. "Show details" lists the discard log as plain text ("AI item 3: unexpected property"); an unknown reason code shows "failed validation" and never the raw code. An AI Autopsy keeps its "AI GENERATED" source label and adds a line saying the model text is untrusted. The help page no longer says that no data goes to an AI provider. It now says data goes to the Gemini API only when a key is configured, only as a sanitized copy, and under the provider's terms for the tier in use. The export gate's synthetic Backend gained an AI variant (a MIXED test set and an AI Autopsy) so axe scans those surfaces at 360 px and 1920 px with no Gemini call. The first scan failed on the step summary at 4.26:1. The cause was the scan running mid-fade during the step-change reveal, not the colors. Waiting 1 s fixed it.

## 2026-11-22: task 4.12 (Gemini paths with the gateway double)

**Test every reason through the HTTP endpoint.** The new `gemini-double.int.test.ts` drives `POST /examinations` and `POST /findings/:id/autopsy` against PostgreSQL with the scriptable fake gateway. It covers timeout, 429, malformed JSON, extra keys, extra items, valid output, no key, the time budget skip, and per-minute and per-day exhaustion, once for the Examination and once for the Autopsy. Every failure answers 200 with the rule-based result and its reason category. A call that reached the gateway leaves its quota count in the database (never refunded). No key, the time budget skip and exhaustion make no call and change no count. Exhaustion is set up by writing the `gemini_quota` row for the current database minute and day, never by mocking `now()`. For the Autopsy time budget test, AutopsyService now reads its 15 s deadline clock from the RunTimers port that the Examination already used, instead of `Date.now()`. A test clock can then jump once after the deadline is set, so the skip is checked without real waiting. During the first full integration run, Property 21 failed once (a row time 25 ms before the earlier database clock read). That file was not changed, and the second run passed. The local Playwright journey still passes with no key.
