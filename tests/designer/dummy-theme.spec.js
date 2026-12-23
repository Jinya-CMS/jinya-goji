import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { authenticatedPage, createImageFixture, prepareAuthenticatedStorage, root } from './support.mjs';

const themeDir = path.join(root, 'themes/dummy-theme');

test.describe('Dummy test theme', () => {
  test.beforeAll(async ({ baseURL }) => {
    const build = spawnSync('just', ['package'], { cwd: themeDir, encoding: 'utf8' });
    if (build.status !== 0) throw new Error(`Could not build dummy theme: ${build.stderr || build.stdout}`);
    await prepareAuthenticatedStorage(baseURL);
  });

  test('uploads the theme, configures links and Sass, and renders frontend data', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const { context, page } = await authenticatedPage(browser);
    try {
      const create = async (endpoint, data) => {
        const response = await page.request.post(endpoint, { data });
        expect(response.status(), `Creating ${endpoint}: ${await response.text()}`).toBe(201);
        return response.json();
      };
      const suffix = Date.now();
      const file = await createImageFixture(page, baseURL, `Theme file ${suffix}`);
      const gallery = await create('/api/gallery', { name: `Theme gallery ${suffix}` });
      const classic = await create('/api/classic-page', { title: `Theme classic ${suffix}`, content: '<p>Classic & content</p>' });
      const modern = await create('/api/modern-page', { name: `Theme modern ${suffix}` });
      const category = await create('/api/blog-category', { name: `Theme category ${suffix}`, description: 'Test category' });
      const post = await create('/api/blog-post', { title: `Theme post ${suffix}`, slug: `theme-post-${suffix}`, categoryId: category.id });
      expect((await page.request.put(`/api/blog-post/${post.id}`, { data: { public: true } })).ok()).toBe(true);
      expect((await page.request.post(`/api/gallery/${gallery.id}/file`, { data: { position: 0, file: file.id } })).status()).toBe(201);
      const sections = [
        { type: 'html', html: '<p>Theme section</p>' },
        { type: 'gallery', gallery: gallery.id },
        { type: 'file', file: file.id, link: '/test-classic' },
      ];
      for (const endpoint of [`/api/modern-page/${modern.id}/section`, `/api/blog-post/${post.id}/section`]) {
        expect((await page.request.put(endpoint, { data: sections })).status(), endpoint).toBe(204);
      }
      const userResponse = await page.request.get('/api/me');
      expect(userResponse.ok()).toBe(true);
      const user = await userResponse.json();
      const menu = await create('/api/menu', { name: `Theme menu ${suffix}` });
      const itemsResponse = await page.request.put(`/api/menu/${menu.id}/item`, { data: [
        { title: 'Classic page', route: 'test-classic', classicPageId: classic.id, items: [
          { title: 'External link', route: 'https://example.test/', items: [] },
        ] },
        { title: 'Modern page', route: 'test-modern', modernPageId: modern.id, items: [] },
        { title: 'Gallery', route: 'test-gallery', galleryId: gallery.id, items: [] },
        { title: 'Blog category', route: 'test-category', blogCategoryId: category.id, items: [] },
        { title: 'Blog homepage', route: 'test-blog', blogHomePage: true, items: [] },
        { title: 'Profile', route: 'test-profile', artistId: user.id, items: [] },
        { title: 'Raw link', route: 'test-raw', items: [] },
      ] });
      expect(itemsResponse.status()).toBe(204);

      await page.goto(`${baseURL}/designer/frontstage/design/themes`);
      await page.locator('.cosmo-side-list__items button').click();
      await page.locator('#uploadFile').setInputFiles(path.join(themeDir, 'theme.zip'));
      const uploaded = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/theme'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      const uploadResponse = await uploaded;
      expect(uploadResponse.ok()).toBe(true);
      const themesResponse = await page.request.get('/api/theme');
      expect(themesResponse.ok()).toBe(true);
      const theme = (await themesResponse.json()).find((item) => item.displayName === 'Dummy test theme');
      expect(theme).toBeDefined();

      for (const [type, field, id] of [
        ['file', 'file', file.id], ['gallery', 'gallery', gallery.id], ['menu', 'menu', menu.id],
        ['classic-page', 'classicPage', classic.id], ['modern-page', 'modernPage', modern.id],
        ['blog-category', 'blogCategory', category.id],
      ]) {
        const response = await page.request.put(`/api/theme/${theme.id}/${type}/sample`, { data: { [field]: id } });
        expect(response.status(), `${type}: ${await response.text()}`).toBe(204);
      }

      await page.reload();
      await page.locator('.cosmo-side-list__item', { hasText: 'Dummy test theme' }).click();
      await page.locator('[x-localize\\:design-themes-tabs-links]').click();
      for (const [model, id] of [
        ['menus[menuLink]', menu.id], ['galleries[galleryLink]', gallery.id],
        ['classicPages[pageLink]', classic.id], ['modernPages[pageLink]', modern.id],
        ['blogCategories[blogCategoryLink]', category.id],
      ]) {
        await expect(page.locator(`[x-model\\.number="selectedThemeData.${model}"]`)).toHaveValue(String(id));
      }
      await expect(page.locator('[x-text="getSelectedFileName(selectedThemeData.files[fileLink])"]')).toBeVisible();

      await page.locator('[x-localize\\:design-themes-tabs-configuration]').click();
      await page.getByLabel('Label', { exact: true }).fill('Browser test');
      await page.getByLabel('Enabled', { exact: true }).check();
      const configurationSaved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith(`/api/theme/${theme.id}/configuration`));
      await page.locator('form[x-show="activeTab === \'configuration\'"] button[type="submit"]').click();
      expect((await configurationSaved).ok()).toBe(true);

      await page.locator('[x-localize\\:design-themes-tabs-variables]').click();
      await page.locator('[id="$background"]').fill('#123456');
      const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith(`/api/theme/${theme.id}/styling`));
      await page.locator('form[x-show="activeTab === \'variables\'"] button[type="submit"]').click();
      expect((await saved).ok()).toBe(true);

      const activate = await page.request.put(`/api/theme/${theme.id}/active`);
      expect(activate.ok()).toBe(true);
      const homeResponse = await page.goto(`${baseURL}/`);
      expect(homeResponse.status()).toBe(200);
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      const data = JSON.parse(await page.locator('[data-json]').textContent());
      expect(data[0].type).toBe('homepage');
      expect(data[1].file.id).toBe(file.id);
      expect(data[1].gallery.id).toBe(gallery.id);
      expect(data[1].gallery_files).toHaveLength(1);
      expect(data[1].menu.id).toBe(menu.id);
      expect(data[1].modern_page.id).toBe(modern.id);
      expect(data[1].modern_page_sections).toHaveLength(3);
      expect(data[1].classic_page.title).toBe(classic.title);
      expect(data[1].blog_category.id).toBe(category.id);
      expect(data[1].configuration).toEqual({ label: 'Browser test', enabled: true });
      const jsonResponse = await page.request.get('/', { headers: { Accept: 'application/json' } });
      expect(jsonResponse.headers()['content-type']).toContain('application/json');
      expect(await jsonResponse.json()).toEqual(data);
      await expect(page.getByRole('link', { name: 'External link' })).toHaveAttribute('href', 'https://example.test/');
      await expect(page.getByRole('link', { name: 'Raw link' })).toHaveAttribute('href', '/test-raw');
      for (const [route, type] of [
        ['test-classic', 'classic-page'], ['test-modern', 'modern-page'], ['test-gallery', 'gallery'],
        ['test-category', 'blog-category'], ['test-blog', 'blog-homepage'], ['test-profile', 'profile'],
        [`${post.created.at.slice(0, 10).replaceAll('-', '/')}/${post.slug}`, 'blog-post'],
      ]) {
        const response = await page.goto(`${baseURL}/${route}`);
        expect(response.status(), route).toBe(200);
        const object = JSON.parse(await page.locator('[data-json]').textContent())[0];
        expect(object.type).toBe(type);
        if (type === 'gallery') expect(object.files).toHaveLength(1);
        if (type === 'modern-page' || type === 'blog-post') {
          expect(object.sections).toHaveLength(3);
          expect(object.sections.some((section) => section.html === '<p>Theme section</p>')).toBe(true);
          expect(object.sections.some((section) => section.gallery_id === gallery.id)).toBe(true);
          expect(object.sections.some((section) => section.file_id === file.id)).toBe(true);
        }
      }
    } finally {
      await context.close().catch(() => {});
    }
  });
});