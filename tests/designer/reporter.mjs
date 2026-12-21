import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultOutput = path.resolve(fileURLToPath(new URL('../../out/designer-report.html', import.meta.url)));

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function describeFailure(name) {
  if (name.includes('authenticates a clean browser with email 2FA')) {
    return 'Reproduce with a new browser: enter valid credentials, request the email code, and submit that code. The connection closes instead of returning a successful login. Source inspection suggests api/authentication.go dereferences the absent known-device record returned by auth/authentication_checker.go; this cause is inferred from code, not a captured server stack.';
  }
  if (name.includes('updates a newly created category immediately')) {
    return 'Create a category, edit its name, and save. The update API accepted the request, but the sidebar did not show the new name. In static/designer/js/frontstage/blog/categories.js the newly selected category is a separate object from the list item; updateCategory searches for it by identity.';
  }
  if (name.includes('statically referenced designer strings')) {
    return 'The following source references have no nonempty string in this language dictionary. These are source-level findings; a conditional dialog or error may need additional interaction to display a particular key.';
  }
  if (name.includes('visible designer texts render')) {
    return 'With the browser set to this language, the listed keys were missing or did not match their rendered text on the specified screens or creation dialogs.';
  }
  return '';
}

export async function writeDesignerReport({ title, summary, failures = [], notes = [] }) {
  const outputFile = process.env.DESIGNER_REPORT_PATH ?? defaultOutput;
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  const failureCards = failures.length
    ? failures
        .map(
          ({ name, status, duration, error }) => `
            <article class="card failure">
              <h2>${escapeHtml(name)}</h2>
              <p><strong>Status:</strong> ${escapeHtml(status)}${duration == null ? '' : ` · ${escapeHtml(duration)} ms`}</p>
              ${describeFailure(name) ? `<p>${escapeHtml(describeFailure(name))}</p>` : ''}
              <pre>${escapeHtml(error || 'No error details were provided by the test runner.')}</pre>
            </article>`,
        )
        .join('')
    : '<p class="empty">No test failures were observed.</p>';
  const noteItems = notes.length
    ? `<ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Designer Playwright report</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, sans-serif; color: #17212b; background: #f3f6f8; }
    body { max-width: 1000px; margin: 0 auto; padding: 2rem 1rem 4rem; }
    h1 { margin-bottom: .35rem; }
    .summary, .card { background: white; border: 1px solid #d5dee5; border-radius: .65rem; padding: 1rem 1.25rem; margin: 1rem 0; }
    .failure { border-left: .35rem solid #b42318; }
    .failure h2 { margin: 0 0 .5rem; font-size: 1.1rem; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; background: #f7f8fa; padding: .8rem; border-radius: .35rem; }
    .empty { color: #176b3a; font-weight: 600; }
    .muted { color: #52616d; }
  </style>
</head>
<body>
  <h1>Designer Playwright report</h1>
  <p class="muted">Generated ${escapeHtml(new Date().toISOString())}. Test failures below are observations from this run; setup limitations are listed separately.</p>
  <section class="summary">
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(summary)}</p>
    ${noteItems}
  </section>
  <section aria-label="Failures">
    <h2>Failures and errors (${failures.length})</h2>
    ${failureCards}
  </section>
</body>
</html>`;

  await fs.writeFile(outputFile, html, 'utf8');
  return outputFile;
}

export default class DesignerHtmlReporter {
  constructor(options = {}) {
    this.outputFile = options.outputFile;
    this.failures = [];
    this.passed = 0;
    this.skipped = 0;
    this.total = 0;
  }

  onTestEnd(test, result) {
    this.total += 1;
    if (result.status === 'skipped') {
      this.skipped += 1;
      return;
    }

    if (result.status === test.expectedStatus) {
      this.passed += 1;
      return;
    }

    this.failures.push({
      name: test.titlePath().filter(Boolean).join(' › '),
      status: result.status,
      duration: result.duration,
      error: result.errors.map((error) => error.stack ?? error.message ?? String(error)).join('\n\n'),
    });
  }

  onError(error) {
    this.failures.push({ name: 'Playwright runner error', status: 'failed', error: error.stack ?? error.message });
  }

  async onEnd(result) {
    const outputFile = this.outputFile ?? process.env.DESIGNER_REPORT_PATH ?? defaultOutput;
    process.env.DESIGNER_REPORT_PATH = outputFile;
    await writeDesignerReport({
      title: `Run status: ${result.status}`,
      summary: `${this.passed} passed · ${this.failures.length} failed · ${this.skipped} skipped · ${this.total} total.`,
      failures: this.failures,
      notes: [
        'The suite provisions a unique PostgreSQL schema from the same base DATABASE_URL used by the Go integration tests and drops only that schema after the run.',
        'Application code is not modified by the Playwright suite.',
        'The authenticated-area tests use an isolated known-device fixture and run even if first-time login fails.',
        'Route checks are smoke tests; selected category CRUD/nesting, media upload, gallery drag-and-drop and CRUD, menu nesting/reordering, blog post category/header-image assignment, publishing, search and CRUD, and create-form validation/cancellation are covered, but other CRUD actions and permissions are not exhaustive.',
        'IndexedDB coverage exercises classic-page draft writes/recovery, modern-page and blog-post section drafts/recovery, and menu item drafts/order persistence. Menu item changes remain local until the explicit Save items action, after which the test verifies the API order and cleared draft cache. Modern page HTML/gallery/file sections and menu drag-and-drop are also checked against persisted API state; other cached stores and failure modes are not exhaustive.',
        'Save-and-reload coverage exercises all four WYSIWYG placements: profile, classic page, modern page, and blog post; individual toolbar commands and every content type are not exhaustive.',
        'Translation checks parse every direct JavaScript localize invocation, check literal and safely finite keys, inspect template directives and diagram attributes, and cover dictionary-backed computed prefixes; unresolved runtime-only invocations are listed by source location in localization-key-audit.md. Existing dictionary keys define candidate values for dynamic families, so a key absent from both dictionaries and linguistic accuracy require separate review.',
      ],
    });
  }
}

export async function writeHarnessFailure(message) {
  return writeDesignerReport({
    title: 'Harness setup did not complete',
    summary: 'The browser tests could not start, so no designer behavior has been classified as a product bug.',
    failures: [{ name: 'Test environment setup', status: 'failed', error: message }],
    notes: [
      'Check the setup error below (Go/Rust build, PostgreSQL, Mailpit, port 8090, or Chromium) and rerun the suite.',
      'No application files are changed by the harness.',
    ],
  });
}