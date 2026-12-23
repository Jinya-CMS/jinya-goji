import { test, expect } from '@playwright/test';
import {
  email,
  password,
  waitForTwoFactorCode,
  attachBrowserErrorChecks,
  authenticatedContext,
  authenticatedPage,
  waitForLoginOutcome,
  lookup,
  allComputedLocalizationKeys,
  translationReferences,
  translationReferenceInventory,
  routes,
  creationDialogs,
  renderedTranslationProblems,
  english,
  german,
  prepareAuthenticatedStorage,
} from './support.mjs';

test.describe('Designer authentication, navigation, and localization', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  test('rejects invalid credentials and authenticates a clean browser with email 2FA', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ permissions: ['notifications'] });
    const page = await context.newPage();
    const browserErrors = await attachBrowserErrorChecks(page);

    await page.goto(`${baseURL}/designer/login`);
    await expect(page.locator('#username')).toBeVisible();
    await page.locator('#username').fill(email);
    await page.locator('#password').fill('incorrect-password');
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('.cosmo-message.is--negative')).toBeVisible();

    await page.locator('#password').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('#two_factor_code')).toBeVisible();
    const twoFactorCode = await waitForTwoFactorCode();
    await page.locator('#two_factor_code').fill(twoFactorCode);
    const loginOutcome = waitForLoginOutcome(page);
    await page.locator('form button[type="submit"]').click();
    expect(await loginOutcome, 'A clean browser with valid email 2FA must be able to log in').toBe('HTTP 200');
    await expect(page.locator('.cosmo-menu.is--top')).toBeVisible();
    await expect(page.locator('.cosmo-menu.is--top a.cosmo-menu__item.is--right')).toBeVisible();
    expect(browserErrors).toEqual([]);

    await context.close();
  });

  for (const route of routes) {
    test(`renders ${route.route}`, async ({ browser, baseURL }) => {
      const { context, page } = await authenticatedPage(browser);
      const browserErrors = await attachBrowserErrorChecks(page);
      await page.goto(`${baseURL}/designer${route.route}`);

      const expectedNavigation = {
        stage: route.stage,
        area: route.area,
        ...(route.area === 'statistics' ? {} : { page: route.page }),
      };
      await expect
        .poll(async () => page.evaluate(() => window.Alpine?.store('navigation')), { timeout: 30_000 })
        .toMatchObject(expectedNavigation);
      await expect(page.locator('#app [x-data]').first()).toBeVisible();
      if (route.area === 'statistics') {
        await expect(page.locator(`a[href="/designer${route.route}"].is--active`).last()).toBeVisible();
      }
      expect(browserErrors).toEqual([]);
      await context.close();
    });
  }

  for (const [language, dictionary] of [
    ['en', english],
    ['de', german],
  ]) {
    test(`checks every JavaScript localize invocation against ${language}`, async () => {
      const { invocationCount, dynamicInvocations, references } = await translationReferenceInventory();
      expect(invocationCount).toBeGreaterThan(300);
      expect(references.some(({ source }) => source === 'localize call')).toBe(true);
      expect(dynamicInvocations.length).toBeGreaterThan(0);
      expect(
        dynamicInvocations.every(
          ({ hasKeyProperty, expression, location }) => hasKeyProperty && expression && location,
        ),
      ).toBe(true);

      const missing = references.filter(
        ({ key }) => typeof lookup(dictionary, key) !== 'string' || !lookup(dictionary, key).trim(),
      );
      if (missing.length) {
        throw new Error(
          `Missing or empty ${language} translations from all scanned references:\n${missing.map(({ key, location }) => `${location}: ${key}`).join('\n')}`,
        );
      }
    });

    test(`all statically referenced designer strings exist in ${language}`, async () => {
      const references = await translationReferences();
      expect(references.length).toBeGreaterThan(100);
      const missing = references.filter(
        ({ key }) => typeof lookup(dictionary, key) !== 'string' || !lookup(dictionary, key).trim(),
      );
      if (missing.length) {
        throw new Error(
          `Missing or empty ${language} translations:\n${missing.map(({ key, location }) => `${location}: ${key}`).join('\n')}`,
        );
      }
    });

    for (const { route } of routes) {
      test(`visible ${language} designer texts render on ${route}`, async ({ browser, baseURL }) => {
        const context = await authenticatedContext(browser, { locale: language, permissions: ['notifications'] });
        try {
          const page = await context.newPage();
          await page.goto(`${baseURL}/designer${route}`);
          await expect(page.locator('#app [x-data]').first(), `${language} ${route} should render designer content`).toBeVisible({
            timeout: 30_000,
          });
          const observed = await renderedTranslationProblems(page, language);
          expect(observed, `Visible ${language} translations should render on ${route}`).toEqual([]);
        } finally {
          await context.close().catch(() => {});
        }
      });
    }

    for (const { route, button, input } of creationDialogs) {
      test(`visible ${language} designer texts render in the create dialog on ${route}`, async ({ browser, baseURL }) => {
        const context = await authenticatedContext(browser, { locale: language, permissions: ['notifications'] });
        try {
          const page = await context.newPage();
          await page.goto(`${baseURL}/designer${route}`);
          await page.locator(button).first().evaluate((element) => element.click());
          await expect(page.locator(input).filter({ visible: true })).toBeVisible({ timeout: 30_000 });
          const observed = await renderedTranslationProblems(page, language);
          expect(observed, `Visible ${language} create-dialog translations should render on ${route}`).toEqual([]);
        } finally {
          await context.close().catch(() => {});
        }
      });
    }

    test(`resolves computed ${language} translations and named placeholders`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ locale: language });
      const page = await context.newPage();
      await page.goto(`${baseURL}/designer/login`);

      const dictionaries = await page.evaluate(async () =>
        Promise.all(
          ['en', 'de'].map(async (dictionaryLanguage) => {
            const response = await fetch(`/static/designer/lang/${dictionaryLanguage}.json`);
            return {
              language: dictionaryLanguage,
              status: response.status,
              contentType: response.headers.get('content-type'),
              dictionary: await response.json(),
            };
          }),
        ),
      );
      for (const { status, contentType, dictionary } of dictionaries) {
        expect(status, `${language} browser should load both JSON dictionaries`).toBe(200);
        expect(contentType).toContain('application/json');
        expect(dictionary['alert.dismiss']).toBeTruthy();
        expect(dictionary.alert).toBeUndefined();
        expect(Object.values(dictionary).every((value) => typeof value === 'string')).toBe(true);
      }

      const interpolationCases = [
        { key: 'blog.categories.delete.message', values: { name: 'Playwright category' } },
        { key: 'statistics.access.total_visits', values: { visits: '47' } },
      ];
      const result = await page.evaluate(
        async ({ computedKeys, interpolations }) => {
          const { default: localize, getLanguage } = await import('/static/designer/js/foundation/utils/localize.js');
          return {
            language: getLanguage(),
            dotted: localize({ key: 'alert.dismiss' }),
            hyphenated: localize({ key: 'alert-dismiss' }),
            missing: localize({ key: 'missing.translation.key' }),
            computed: Object.fromEntries(computedKeys.map((key) => [key, localize({ key })])),
            interpolated: interpolations.map(({ key, values }) => localize({ key, values })),
          };
        },
        { computedKeys: allComputedLocalizationKeys, interpolations: interpolationCases },
      );

      expect(result.language).toBe(language);
      expect(result.dotted).toBe(lookup(dictionary, 'alert.dismiss'));
      expect(result.hyphenated).toBe(lookup(dictionary, 'alert.dismiss'));
      expect(result.missing).toBe('missing.translation.key');
      for (const key of allComputedLocalizationKeys) {
        const translation = lookup(dictionary, key);
        expect(typeof translation, `${key} should exist in ${language}`).toBe('string');
        expect(result.computed[key], `${key} should resolve in ${language}`).toBe(translation);
      }
      interpolationCases.forEach(({ key, values }, index) => {
        const expected = Object.entries(values).reduce(
          (translated, [name, value]) => translated.replaceAll(`{${name}}`, value),
          lookup(dictionary, key),
        );
        expect(result.interpolated[index], `${key} should interpolate in ${language}`).toBe(expected);
        expect(result.interpolated[index]).not.toMatch(/\{(?:name|visits)\}/);
      });

      await context.close();
    });
  }
});
