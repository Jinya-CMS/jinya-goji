# Designer Playwright suite

This standalone suite exercises the designer in a real Chromium or Firefox browser against the Go application and a disposable PostgreSQL schema. Its default database is the same one used by `Justfile`'s `test-go` target (`postgres://jinya:jinya@localhost:5339/jinya?sslmode=disable`); Mailpit is expected on `localhost:1625`.

## Requirements

- PostgreSQL test service and Mailpit from the repository's `docker-compose.yml`.
- Go, Rust/Cargo, `psql`, Bun, Node.js (for Playwright's runtime), and the browser you want to test.
- The Playwright dependency installed in this directory.

## Run

```sh
cd tests/designer
bun install
bun run test
```

From the repository root, `just test-playwright` runs the full suite in Chromium. Select Firefox with `just test-playwright firefox`. The same task accepts `chromium` explicitly; other browser names are rejected before the harness starts.

Chromium uses `/usr/bin/chromium` by default; set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if it is installed elsewhere. Firefox uses Playwright's bundled browser; install it from this directory with `bunx playwright install firefox` before running the suite in Firefox.

`bun run test` builds the Rust and Go application, creates a uniquely named schema in the configured base database, starts the app on port `8090`, creates an admin and configures the local mailer in that schema, runs the browser tests, then stops the app and drops only that schema. It keeps temporary runtime files under `.run/` and removes the run directory afterward. The HTML results are written to `out/designer-report.html`.

Set `DATABASE_URL` to use another integration-test database, `DESIGNER_MAILER_HOST` and `DESIGNER_MAILER_PORT` to use another SMTP service (defaults `127.0.0.1:1625`), or `DESIGNER_REPORT_PATH` to write the report elsewhere. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if Chromium is not at `/usr/bin/chromium`. The app currently binds port `8090`; stop any existing service there before starting the suite. GitLab CI runs Chromium and Firefox as separate matrix jobs, using a pinned Playwright browser service alongside PostgreSQL and Mailpit, and preserves each HTML report as an artifact.

The tested admin and all created content exist only in the isolated schema. The suite itself does not edit application source or manifests.

An isolated known-device fixture allows authenticated-area tests to run independently of the first-time 2FA login test. It is not a substitute for that test, which uses a clean browser and reports failures separately.

The suite is split by workflow: `designer.spec.js` covers authentication, routes and visible translations; `categories.spec.js`, `media-galleries.spec.js`, `menus.spec.js`, `blog-posts.spec.js` and `editors.spec.js` cover those feature areas. `dummy-theme.spec.js` builds and uploads the diagnostic theme, so it also requires `just`, `zip`, and the Rust `wasm32-wasip2` target. Shared fixtures and browser helpers live in `support.mjs`. Each spec prepares its own authenticated storage state so that test discovery or file ordering does not make the feature tests depend on one another.

Designer translations are flat dot-keyed JSON dictionaries at `static/designer/lang/en.json` and `static/designer/lang/de.json`. The synchronous localization function imports both JSON modules and resolves dotted keys directly; legacy hyphen-separated keys remain supported. Translation checks parse every direct JavaScript `localize(...)` invocation, collect static and safely finite keys, inspect template directives and diagram attributes, and check visible localized elements across the designer routes in English and German. Dynamic calls with a known key prefix are checked against dictionary keys in that family; every other unresolved call is listed with its source location in the audit rather than silently skipped. Run `bun run test:localization-scanner` for parser regression tests and `bun run audit:translations` to regenerate `localization-key-audit.md`, which includes missing referenced keys, dictionary-only parity differences, unresolved dynamic calls, and potentially redundant (currently unreferenced) keys. Family expansion is based on existing dictionary entries, so it cannot infer a key absent from both dictionaries; unreferenced keys are candidates, not proven dead strings. Unvisited dialogs and linguistic accuracy require additional testing; a passing run does not prove that every possible string is translated correctly.

Route checks are smoke tests. Selected workflows cover create-form validation and cancellation; category creation, editing, nesting and deletion; media upload and gallery drag-and-drop/CRUD; menu creation, nested item ordering and drag-and-drop; and blog post category/header-image assignment, draft recovery, edit, publish/unpublish, search, save and deletion. Menu item changes are held in IndexedDB and sent to the server only after the user presses Save items; after a successful save, the local draft is cleared. The modern page editor tests HTML, gallery and file sections, IndexedDB draft recovery, and API persistence. IndexedDB paths are also exercised for classic-page drafts, blog-post sections, and menu items. All four WYSIWYG placements (profile, classic page, modern page and blog post) have save/reload checks. Gallery and editor image tests seed records and files only in the disposable test schema and storage directory, so they remain independent of the media-upload workflow. This is broad workflow coverage, not exhaustive coverage of every toolbar command, permission, external integration or interaction combination; the report is written under the repository's ignored `out/` directory.