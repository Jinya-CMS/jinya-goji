import { test, expect } from '@playwright/test';
import { authenticatedPage, attachBrowserErrorChecks, exposeShadowRootsToPlaywright, createImageFixture, createGalleryFixture, readIndexedDb, prepareAuthenticatedStorage } from './support.mjs';

async function dismissInitialClassicPageDraft(page) {
  const discardButton = page.getByRole('button', { name: 'Discard unsaved changes' });
  try {
    await discardButton.waitFor({ state: 'visible', timeout: 5_000 });
  } catch (error) {
    if (error.name === 'TimeoutError') return;
    throw error;
  }
  await discardButton.click();
}

test.describe('Designer profile and page editors', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  test('saves and reloads content in the profile toolbar editor', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const marker = `Profile editor content ${Date.now()}`;
    const browserErrors = await attachBrowserErrorChecks(page);
    const successfulResponses = new WeakSet();
    page.on('response', (response) => {
      if (response.ok()) {
        successfulResponses.add(response.request());
      }
    });
    page.on('requestfailed', (request) => {
      if (!successfulResponses.has(request)) {
        browserErrors.push(`Failed request ${request.method()} ${request.url()}: ${request.failure()?.errorText}`);
      }
    });
    const profilePageResponse = await page.goto(`${baseURL}/designer/frontstage/my-jinya/my-profile`);
    expect(profilePageResponse?.status()).toBe(200);

    const editor = page.locator('cms-toolbar-editor .jodit-wysiwyg');
    await expect(editor, `Profile editor did not render: ${browserErrors.join('; ')}`).toBeVisible({ timeout: 30_000 });
    await editor.click();
    await editor.pressSequentially(marker);
    await expect(editor).toContainText(marker);
    const updateRequests = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT') updateRequests.push(request.url());
    });
    const saveResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/api/me'), { timeout: 30_000 }).catch(() => {
        throw new Error(`Profile save did not reach /api/me; PUT requests: ${updateRequests.join(', ')}`);
      });
    const saveButton = page.getByRole('button', { name: 'Save profile' });
    await expect(saveButton).toBeEnabled({ timeout: 30_000 });
    await saveButton.click({ timeout: 30_000 });
    expect((await saveResponse).ok(), 'Profile editor content should save successfully').toBe(true);
    const profileResponse = await page.request.get('/api/me');
    expect((await profileResponse.json()).aboutMe).toContain(marker);
    expect(browserErrors).toEqual([]);
    await page.reload();
    await expect(page.locator('cms-toolbar-editor .jodit-wysiwyg')).toContainText(marker, { timeout: 30_000 });
    await context.close();
  });

  test('saves and reloads content in the classic page toolbar editor', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const title = `Classic editor page ${Date.now()}`;
    const marker = `Classic editor content ${Date.now()}`;
    await page.goto(`${baseURL}/designer/frontstage/pages/classic-pages`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createPageTitle').fill(title);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/classic-page'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const pageData = await (await createResponse).json();

    const editor = page.locator('cms-toolbar-editor .jodit-wysiwyg');
    await expect(editor).toBeVisible();
    await editor.click();
    await editor.pressSequentially(marker);
    await expect(editor).toContainText(marker);
    await expect.poll(() => page.locator('cms-toolbar-editor').evaluate((host) => ({
      content: host.content,
      value: host.value,
      editorValue: host.editor.value,
      editorHtml: host.editor.editor.innerHTML,
      wysiwygHtml: host.querySelector('.jodit-wysiwyg')?.innerHTML,
    }))).toMatchObject({ content: expect.stringContaining(marker) });
    await expect.poll(async () => {
      const cache = await readIndexedDb(page, 'classicPages', ['changes']);
      return cache.changes.find((change) => change.id === pageData.id)?.content;
    }).toContain(marker);
    const updateRequests = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT') updateRequests.push(request.url());
    });
    const saveResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/classic-page/${pageData.id}`), { timeout: 10_000 }).catch(() => {
      throw new Error(`Classic page save did not reach the page API; PUT requests: ${updateRequests.join(', ')}`);
    });
    const saveButton = page.locator('.cosmo-toolbar.is--designer button.is--primary');
    await expect(saveButton).toBeEnabled();
    await saveButton.click({ timeout: 5_000 });
    expect((await saveResponse).ok(), 'Classic page editor content should save successfully').toBe(true);
    const savedPageResponse = await page.request.get(`/api/classic-page/${pageData.id}`);
    expect((await savedPageResponse.json()).content).toContain(marker);
    await page.reload();
    await dismissInitialClassicPageDraft(page);
    await page.locator('.cosmo-side-list__item').filter({ hasText: title }).click();
    await expect(page.locator('cms-toolbar-editor .jodit-wysiwyg')).toContainText(marker);
    await context.close();
  });

  test('classic page editor restores an unsaved IndexedDB draft after reload', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    try {
      const title = `Classic cached page ${Date.now()}`;
      const marker = `Classic cached content ${Date.now()}`;
      await page.goto(`${baseURL}/designer/frontstage/pages/classic-pages`);
      await page.locator('.cosmo-side-list__items button').click();
      await page.locator('#createPageTitle').fill(title);
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/classic-page'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      const pageData = await (await createResponse).json();

      const editor = page.locator('cms-toolbar-editor .jodit-wysiwyg');
      await expect(editor).toBeVisible();
      await editor.click();
      await editor.pressSequentially(marker);
      await expect(editor).toContainText(marker);
      await expect.poll(async () => {
        const cache = await readIndexedDb(page, 'classicPages', ['changes']);
        return cache.changes.find((change) => change.id === pageData.id);
      }).toMatchObject({ id: pageData.id, content: expect.stringContaining(marker) });

      await page.reload();
      const selectedPageId = () => page.locator('.cosmo-side-list').evaluate((element) =>
        window.Alpine.$data(element).selectedPage?.id ?? null);
      await expect.poll(selectedPageId).not.toBeNull();
      await expect.poll(async () => {
        const cache = await readIndexedDb(page, 'classicPages', ['changes']);
        return cache.changes.find((change) => change.id === pageData.id)?.content;
      }).toContain(marker);
      if (await selectedPageId() !== pageData.id) {
        await dismissInitialClassicPageDraft(page);
        await page.locator('.cosmo-side-list__item').filter({ hasText: title }).click();
        await expect.poll(selectedPageId).toBe(pageData.id);
      }
      const restoreButton = page.getByRole('button', { name: 'Load unsaved changes' }).last();
      await expect(restoreButton).toBeVisible();
      await restoreButton.click({ noWaitAfter: true });
      await expect(editor).toContainText(marker);
    } finally {
      await context.close().catch(() => {});
    }
  });

  test('saves and reloads content in the modern page inline editor', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const title = `Modern editor page ${Date.now()}`;
    const marker = `Modern editor content ${Date.now()}`;
    await page.goto(`${baseURL}/designer/frontstage/pages/modern-pages`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createPageTitle').fill(title);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/modern-page'));
    await page.locator('#createPageTitle').locator('xpath=ancestor::form').locator('button[type="submit"]').click();
    const pageData = await (await createResponse).json();

    await page.locator('.jinya-section-editor__button.is--last > button').click();
    await page.locator('.jinya-section-editor__button.is--last .jinya-section-type-popup button').last().click();
    const editor = page.locator('.jinya-modern-page-designer cms-inline-editor .jodit-wysiwyg');
    await expect(editor).toBeVisible();
    await editor.click();
    await editor.pressSequentially(marker);
    await expect(editor).toContainText(marker);
    const saveResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/modern-page/${pageData.id}/section`));
    await page.getByRole('button', { name: 'Save page' }).click();
    expect((await saveResponse).ok(), 'Modern page editor content should save successfully').toBe(true);
    const savedSectionsResponse = await page.request.get(`/api/modern-page/${pageData.id}/section`);
    expect((await savedSectionsResponse.json())[0].html).toContain(marker);
    await page.reload();
    await page.locator('.cosmo-side-list__item').filter({ hasText: title }).click();
    await expect(page.locator('.jinya-modern-page-designer cms-inline-editor .jodit-wysiwyg')).toContainText(marker);
    await context.close();
  });

  test('saves and reloads content in the blog post inline editor', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const title = `Blog editor post ${Date.now()}`;
    const marker = `Blog editor content ${Date.now()}`;
    await page.goto(`${baseURL}/designer/frontstage/blog/posts`);
    await page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').first().locator('button').click();
    await page.locator('#createTitle').fill(title);
    await expect(page.locator('#createSlug')).not.toHaveValue('');
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/blog-post'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const post = await (await createResponse).json();
    await page.locator('.jinya-blog-tile').filter({ hasText: title }).click();
    await expect(page.locator('.jinya-blog__editor')).toBeVisible();

    await page.locator('.jinya-section-editor__button.is--last > button').click();
    await page.locator('.jinya-section-editor__button.is--last .jinya-section-type-popup button').last().click();
    const editor = page.locator('.jinya-blog__editor cms-inline-editor .jodit-wysiwyg');
    await expect(editor).toBeVisible();
    await editor.fill(marker);
    await expect(editor).toContainText(marker);
    const saveResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/blog-post/${post.id}/section`));
    await page.getByRole('button', { name: 'Save post' }).click();
    expect((await saveResponse).ok(), 'Blog post editor content should save successfully').toBe(true);
    const savedSectionsResponse = await page.request.get(`/api/blog-post/${post.id}/section`);
    expect((await savedSectionsResponse.json())[0].html).toContain(marker);
    await page.reload();
    await page.locator('.jinya-blog-tile').filter({ hasText: title }).click();
    await expect(page.getByRole('heading', { name: 'Load unsaved changes' })).toHaveCount(0);
    await expect(page.locator('.jinya-blog__editor cms-inline-editor .jodit-wysiwyg')).toContainText(marker);
    await context.close();
  });

  test('modern page editor caches, restores, and saves HTML, gallery, and file sections', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const { context, page } = await authenticatedPage(browser);
    try {
      await exposeShadowRootsToPlaywright(context);
      const suffix = Date.now();
      const htmlMarker = `Modern cached HTML ${suffix}`;
      const gallery = await createGalleryFixture(page, baseURL, `Modern editor gallery ${suffix}`);
      const file = await createImageFixture(page, baseURL, `Modern editor image ${suffix}`);
      const galleryFileResponse = await page.request.post(`${baseURL}/api/gallery/${gallery.id}/file`, {
        data: { position: 0, file: file.id },
      });
      expect(galleryFileResponse.status(), 'The test image should belong to the editor gallery').toBe(201);

      await page.goto(`${baseURL}/designer/frontstage/pages/modern-pages`);
      await page.locator('.cosmo-side-list__items button').click();
      const pageName = `Modern full editor ${suffix}`;
      await page.locator('#createPageTitle').fill(pageName);
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/modern-page'));
      await page.locator('#createPageTitle').locator('xpath=ancestor::form').locator('button[type="submit"]').click();
      const modernPage = await (await createResponse).json();

      const addButton = page.locator('.jinya-modern-page-designer .jinya-section-editor__button.is--last > button');
      const addMenu = page.locator('.jinya-modern-page-designer .jinya-section-editor__button.is--last .jinya-section-type-popup button');
      await addButton.click();
      await addMenu.nth(1).click();
      const gallerySelect = page.locator('.jinya-modern-page-designer .jinya-section-editor__content.is--gallery select');
      await expect(gallerySelect).toBeVisible();
      await gallerySelect.selectOption({ label: gallery.name });

      await addButton.click();
      await addMenu.first().click();
      const filePicker = page.locator('cms-file-picker');
      await filePicker.locator(`[data-title="${file.id} ${file.name}"]`).click();
      await filePicker.locator('#pick').click();
      await expect(page.locator(`.jinya-modern-page-designer img.is--file[alt="${file.name}"]`)).toBeVisible();

      await addButton.click();
      await addMenu.last().click();
      const htmlEditor = page.locator('.jinya-modern-page-designer cms-inline-editor .jodit-wysiwyg');
      await expect(htmlEditor).toBeVisible();
      await htmlEditor.click();
      await htmlEditor.pressSequentially(htmlMarker);
      await expect(htmlEditor).toContainText(htmlMarker);
      await expect.poll(() => page.locator('.jinya-modern-page-designer cms-inline-editor').evaluate((host) => ({
        content: host.content,
        value: host.value,
        editorValue: host.editor.value,
        editorHtml: host.editor.editor.innerHTML,
        wysiwygHtml: host.querySelector('.jodit-wysiwyg')?.innerHTML,
      }))).toMatchObject({ content: expect.stringContaining(htmlMarker) });
      const liveSectionHtml = await page.locator('.jinya-modern-page-designer').evaluate((element) =>
        window.Alpine.$data(element).sections.map((section) => section.html));
      expect(liveSectionHtml.some((html) => html?.includes(htmlMarker)), `Live sections: ${JSON.stringify(liveSectionHtml)}`).toBe(true);

      await expect.poll(async () => {
        const cache = await readIndexedDb(page, 'modernPages', ['sections', 'changedPages']);
        return cache.sections.some((section) => section.pageId === modernPage.id && section.html?.includes(htmlMarker));
      }).toBe(true);
      const cache = await readIndexedDb(page, 'modernPages', ['sections', 'changedPages']);
      const cachedSections = cache.sections.filter((section) => section.pageId === modernPage.id);
      expect(cachedSections.some((section) => section.gallery?.id === gallery.id), 'The gallery selection should be cached').toBe(true);
      expect(cachedSections.some((section) => section.file?.id === file.id), 'The selected image should be cached').toBe(true);
      expect(cachedSections.some((section) => section.html?.includes(htmlMarker)), 'The HTML content should be cached').toBe(true);
      expect(cache.changedPages.some((changedPage) => changedPage.pageId === modernPage.id)).toBe(true);

      await page.reload();
      const selectedPageId = () => page.locator('.jinya-modern-page-designer').evaluate((element) =>
        window.Alpine.$data(element).selectedPage?.id ?? null);
      await expect.poll(selectedPageId).not.toBeNull();
      if (await selectedPageId() !== modernPage.id) {
        await page.locator('.cosmo-side-list__item').filter({ hasText: pageName }).click();
        await expect.poll(selectedPageId).toBe(modernPage.id);
      }
      const restoreDraftButton = page.getByRole('button', { name: 'Load unsaved changes' }).last();
      await expect(restoreDraftButton).toBeVisible();
      await restoreDraftButton.click({ noWaitAfter: true });
      await expect(page.locator('.jinya-modern-page-designer section.jinya-section-editor__entry')).toHaveCount(3);
      await expect(page.locator(`.jinya-modern-page-designer img.is--file[alt="${file.name}"]`)).toBeVisible();
      await expect(page.locator('.jinya-modern-page-designer cms-inline-editor .jodit-wysiwyg')).toContainText(htmlMarker);

      const saveResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/modern-page/${modernPage.id}/section`));
      await page.locator('.cosmo-toolbar.is--modern-page button.is--primary').click();
      expect((await saveResponse).ok(), 'All editor sections should save through the modern page API').toBe(true);
      await expect(page.locator('cms-toast-container .jinya-toast.is--positive')).toBeVisible();
      const persistedResponse = await page.request.get(`/api/modern-page/${modernPage.id}/section`);
      expect(persistedResponse.ok()).toBe(true);
      const persistedSections = await persistedResponse.json();
      expect(persistedSections).toHaveLength(3);
      expect(persistedSections.some((section) => section.gallery?.id === gallery.id || section.gallery === gallery.id || section.galleryId === gallery.id)).toBe(true);
      expect(persistedSections.some((section) => section.file?.id === file.id || section.file === file.id || section.fileId === file.id)).toBe(true);
      expect(persistedSections.some((section) => section.html?.includes(htmlMarker)), 'The HTML section should persist through the API').toBe(true);
      const cacheAfterSave = await readIndexedDb(page, 'modernPages', ['sections', 'changedPages']);
      expect(cacheAfterSave.sections.some((section) => section.pageId === modernPage.id)).toBe(false);
      expect(cacheAfterSave.changedPages.some((changedPage) => changedPage.pageId === modernPage.id)).toBe(false);
    } finally {
      await context.close().catch(() => {});
    }
  });

});
