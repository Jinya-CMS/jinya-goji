import { expect, request as apiRequest } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import english from '../../static/designer/lang/en.json' with { type: 'json' };
import german from '../../static/designer/lang/de.json' with { type: 'json' };
import { collectDesignerLocalizationReferences, computedLocalizationPrefixes } from './localization-references.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const storageState = process.env.DESIGNER_STORAGE_STATE;
const databaseUrl = process.env.DESIGNER_DATABASE_URL;
const email = 'designer.test@example.test';
const password = 'DesignerTestPassword_9831';

function readTwoFactorCode() {
  const query = `SELECT COALESCE(two_factor_token, '') FROM users WHERE email = '${email}'`;
  const result = spawnSync('psql', [
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    '--no-align',
    '--tuples-only',
    '--dbname',
    databaseUrl,
    '--command',
    query,
  ], { encoding: 'utf8', env: { ...process.env, PGCONNECT_TIMEOUT: '5' } });
  if (result.status !== 0) {
    throw new Error(`Could not read the test user's 2FA token from the isolated schema: ${result.stderr}`);
  }
  return result.stdout.trim();
}

async function waitForTwoFactorCode() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const code = readTwoFactorCode();
    if (code.length === 6) {
      return code;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Email 2FA was requested but no six-digit code appeared in the isolated database.');
}

async function attachBrowserErrorChecks(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('response', (response) => {
    if (response.status() >= 500 && (response.url().includes('/api/') || response.url().includes('/static/designer/'))) {
      errors.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  return errors;
}

async function authenticatedContext(browser, options = {}) {
  if (!process.env.PW_TEST_CONNECT_WS_ENDPOINT) {
    return browser.newContext({ ...options, storageState });
  }

  const state = JSON.parse(await fs.readFile(storageState, 'utf8'));
  const context = await browser.newContext(options);
  await context.addCookies(state.cookies.map((cookie) => {
    const { domain, path, ...cookieOptions } = cookie;
    delete cookieOptions.expires;
    return {
      ...cookieOptions,
      url: cookie.url ?? `${cookie.secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path ?? '/'}`,
    };
  }));
  if (state.origins.length) {
    await context.addInitScript((origins) => {
      const originState = origins.find(({ origin }) => origin === window.location.origin);
      for (const { name, value } of originState?.localStorage ?? []) {
        window.localStorage.setItem(name, value);
      }
    }, state.origins);
  }
  return context;
}

async function authenticatedPage(browser) {
  const context = await authenticatedContext(browser, { permissions: ['notifications'] });
  return { context, page: await context.newPage() };
}

async function exposeShadowRootsToPlaywright(context) {
  await context.addInitScript(() => {
    const attachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      return attachShadow.call(this, { ...options, mode: 'open' });
    };
  });
}

const testImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
);

async function uploadImage(page, baseURL, name) {
  await page.goto(`${baseURL}/designer/frontstage/media/files`);
  const uploadErrors = [];
  page.on('response', async (response) => {
    if (response.status() >= 400 && response.url().includes('/api/file/')) {
      uploadErrors.push(`${response.status()} ${response.url()} ${await response.text()}`);
    }
  });
  await page.locator('button[x-ref="uploadButtonDropdown"]').click();
  const form = page.locator('form.cosmo-modal__container').filter({ has: page.locator('#uploadSingleFileName') });
  await page.locator('#uploadSingleFileFile').setInputFiles({
    name: `${name}.png`,
    mimeType: 'image/png',
    buffer: testImage,
  });
  await page.locator('#uploadSingleFileName').fill(name);
  const createResponse = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/api/file'));
  await form.locator('button[type="submit"]').click();
  const response = await createResponse;
  expect(response.status(), 'The media upload must create a file record').toBe(201);
  const file = await response.json();
  await expect(form).not.toBeVisible({ timeout: 10_000 }).catch(async () => {
    const message = await form.locator('.cosmo-message.is--negative').allTextContents();
    throw new Error(`Media upload failed: ${message.join(' ')}; ${uploadErrors.join('; ')}`);
  });
  const storedFileResponse = await page.request.get(`/api/file/${file.id}`);
  expect(storedFileResponse.ok(), 'The uploaded file must be readable from the API').toBe(true);
  return file;
}

async function createImageFixture(page, baseURL, name) {
  const createResponse = await page.request.post(`${baseURL}/api/file`, {
    data: { name, tags: [], folderId: null },
  });
  expect(createResponse.status(), 'The isolated media fixture should be created through the API').toBe(201);
  const file = await createResponse.json();
  const fileName = `designer-test-${file.id}.png`;
  await fs.writeFile(path.join(process.env.DESIGNER_STORAGE_PATH, fileName), testImage);
  const update = spawnSync('psql', [
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    '--no-align',
    '--tuples-only',
    '--dbname',
    databaseUrl,
    '--command',
    `UPDATE file SET path = '/jinya-content/${fileName}', type = 'image/png' WHERE id = ${file.id}`,
  ], { encoding: 'utf8', env: { ...process.env, PGCONNECT_TIMEOUT: '5' } });
  if (update.status !== 0) {
    throw new Error(`Could not prepare isolated gallery image fixture: ${update.stderr}`);
  }
  const storedFileResponse = await page.request.get(`${baseURL}/api/file/${file.id}`);
  expect(storedFileResponse.ok(), 'The isolated media fixture must be readable from the API').toBe(true);
  return storedFileResponse.json();
}

async function galleryFileIds(page, galleryId) {
  const response = await page.request.get(`/api/gallery/${galleryId}/file`);
  expect(response.ok(), 'Gallery contents must be readable from the API').toBe(true);
  const files = await response.json();
  return files
    .sort((first, second) => first.position - second.position)
    .map((item) => item.file?.id ?? item.fileId);
}

async function createGalleryFixture(page, baseURL, name) {
  await page.goto(`${baseURL}/designer/frontstage/media/galleries`);
  await page.locator('.cosmo-side-list__items button').click();
  await page.locator('#createGalleryName').fill(name);
  const createResponse = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/api/gallery'));
  await page.locator('form.cosmo-modal__container button[type="submit"]').click();
  const response = await createResponse;
  expect(response.status(), 'The gallery fixture should be created through the designer').toBe(201);
  return response.json();
}

async function readIndexedDb(page, databaseName, storeNames) {
  return page.evaluate(async ({ databaseName, storeNames }) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(`Opening ${databaseName} was blocked`));
    });
    const result = {};
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeNames, 'readonly');
      for (const storeName of storeNames) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => {
          result[storeName] = request.result;
        };
        request.onerror = () => reject(request.error);
      }
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
    return result;
  }, { databaseName, storeNames });
}

function waitForLoginOutcome(page) {
  return new Promise((resolve) => {
    const matches = (request) => request.url().endsWith('/api/login') && request.method() === 'POST';
    const finish = (outcome) => {
      clearTimeout(timer);
      page.off('response', onResponse);
      page.off('requestfailed', onFailure);
      resolve(outcome);
    };
    const onResponse = (response) => {
      if (matches(response.request())) finish(`HTTP ${response.status()}`);
    };
    const onFailure = (request) => {
      if (matches(request)) finish(`Network error: ${request.failure()?.errorText}`);
    };
    const timer = setTimeout(() => finish('No login response within 10 seconds'), 10_000);
    page.on('response', onResponse);
    page.on('requestfailed', onFailure);
  });
}

function lookup(dictionary, key) {
  const normalizedKey = key.includes('.') ? key : key.replaceAll('-', '.');
  return dictionary[normalizedKey];
}

function computedLocalizationKeys(dictionary) {
  return [
    ...Object.keys(dictionary).filter((key) => computedLocalizationPrefixes.some((prefix) => key.startsWith(prefix))),
  ];
}

const allComputedLocalizationKeys = [...new Set([...computedLocalizationKeys(english), ...computedLocalizationKeys(german)])];

async function translationReferenceInventory() {
  return collectDesignerLocalizationReferences(root, [english, german]);
}

async function translationReferences() {
  return (await translationReferenceInventory()).references;
}

const routes = [
  { route: '/frontstage/statistics/month', stage: 'frontstage', area: 'statistics', page: 'month' },
  { route: '/frontstage/statistics/quarter', stage: 'frontstage', area: 'statistics', page: 'quarter' },
  { route: '/frontstage/statistics/half-year', stage: 'frontstage', area: 'statistics', page: 'half-year' },
  { route: '/frontstage/statistics/year', stage: 'frontstage', area: 'statistics', page: 'year' },
  { route: '/frontstage/media/files', stage: 'frontstage', area: 'media', page: 'files' },
  { route: '/frontstage/media/galleries', stage: 'frontstage', area: 'media', page: 'galleries' },
  { route: '/frontstage/pages/classic-pages', stage: 'frontstage', area: 'pages', page: 'classic-pages' },
  { route: '/frontstage/pages/modern-pages', stage: 'frontstage', area: 'pages', page: 'modern-pages' },
  { route: '/frontstage/blog/categories', stage: 'frontstage', area: 'blog', page: 'categories' },
  { route: '/frontstage/blog/posts', stage: 'frontstage', area: 'blog', page: 'posts' },
  { route: '/frontstage/design/menus', stage: 'frontstage', area: 'design', page: 'menus' },
  { route: '/frontstage/design/themes', stage: 'frontstage', area: 'design', page: 'themes' },
  { route: '/frontstage/my-jinya/my-profile', stage: 'frontstage', area: 'my-jinya', page: 'my-profile' },
  { route: '/frontstage/my-jinya/active-sessions', stage: 'frontstage', area: 'my-jinya', page: 'active-sessions' },
  { route: '/frontstage/my-jinya/active-devices', stage: 'frontstage', area: 'my-jinya', page: 'active-devices' },
  { route: '/backstage/maintenance/configuration', stage: 'backstage', area: 'maintenance', page: 'configuration' },
  { route: '/backstage/artists/index', stage: 'backstage', area: 'artists', page: 'index' },
];

const creationDialogs = [
  { route: '/frontstage/media/galleries', button: '.cosmo-side-list__items button', input: '#createGalleryName' },
  { route: '/frontstage/pages/classic-pages', button: '.cosmo-side-list__items button', input: '#createPageTitle' },
  { route: '/frontstage/pages/modern-pages', button: '.cosmo-side-list__items button', input: '#createPageTitle' },
  { route: '/frontstage/blog/posts', button: '.cosmo-toolbar__group button', input: '#createTitle' },
  { route: '/frontstage/design/menus', button: '.cosmo-side-list__items button', input: '#createMenuName' },
];

async function renderedTranslationProblems(page, language) {
  return page.evaluate(async (locale) => {
    const dictionaryResponse = await fetch(`/static/designer/lang/${locale}.json`);
    const dictionary = await dictionaryResponse.json();
    const issues = [];
    for (const element of document.querySelectorAll('*')) {
      const localizedAttributes = [...element.attributes].filter((attribute) => attribute.name.startsWith('x-localize:'));
      if (!localizedAttributes.length) continue;
      if (!element.getClientRects().length) continue;
      for (const attribute of localizedAttributes) {
        const localizedAttribute = attribute.name.slice('x-localize:'.length);
        const modifier = ['title', 'placeholder', 'picker', 'html'].find((name) => localizedAttribute.endsWith(`.${name}`));
        const rawKey = modifier ? localizedAttribute.slice(0, -modifier.length - 1) : localizedAttribute;
        const key = rawKey.includes('.') ? rawKey : rawKey.replaceAll('-', '.');
        const translation = dictionary[key];
        if (typeof translation !== 'string' || !translation.trim()) {
          issues.push(`${key}: missing dictionary entry`);
          continue;
        }
        if (attribute.value || modifier === 'html') continue;
        const actual = modifier === 'title' ? element.getAttribute('title')
          : modifier === 'placeholder' ? element.getAttribute('placeholder')
            : modifier === 'picker' ? element.getAttribute('data-picker') : element.textContent;
        if (actual !== translation) issues.push(`${key}: expected ${JSON.stringify(translation)}, got ${JSON.stringify(actual)}`);
      }
    }
    return issues;
  }, language);
}


export async function prepareAuthenticatedStorage(baseURL) {
  const request = await apiRequest.newContext({
    baseURL,
    extraHTTPHeaders: { Cookie: `JinyaDeviceCode=${process.env.DESIGNER_DEVICE_KEY}` },
  });
  try {
    const response = await request.post('/api/login', { data: { username: email, password } });
    expect(response.status(), 'Known-device test fixture must be able to authenticate').toBe(200);
    await request.storageState({ path: storageState });
  } finally {
    await request.dispose();
  }
}

export { root, storageState, databaseUrl, email, password, waitForTwoFactorCode, attachBrowserErrorChecks, authenticatedContext, authenticatedPage, exposeShadowRootsToPlaywright, uploadImage, createImageFixture, galleryFileIds, createGalleryFixture, readIndexedDb, waitForLoginOutcome, lookup, computedLocalizationKeys, allComputedLocalizationKeys, translationReferences, translationReferenceInventory, routes, creationDialogs, renderedTranslationProblems, english, german };
