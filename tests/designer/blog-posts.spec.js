import { test, expect } from '@playwright/test';
import { authenticatedPage, exposeShadowRootsToPlaywright, createImageFixture, readIndexedDb, prepareAuthenticatedStorage } from './support.mjs';

test.describe('Designer blog posts', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  test('selects a newly created blog post for editing', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    try {
      const title = `Blog selection post ${Date.now()}`;
      await page.goto(`${baseURL}/designer/frontstage/blog/posts`);
      await page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').first().locator('button').click();
      await page.locator('#createTitle').fill(title);
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/blog-post'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      expect((await createResponse).status()).toBe(201);
      await expect(page.locator('.jinya-blog__editor')).toBeVisible({ timeout: 5_000 });
    } finally {
      await context.close();
    }
  });

  test('blog post lifecycle covers category, header image, draft recovery, publishing, search, and deletion', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    try {
      await exposeShadowRootsToPlaywright(context);
      const suffix = Date.now();
      const categoryName = `Post suite category ${suffix}`;
      const file = await createImageFixture(page, baseURL, `Blog post image ${suffix}`);
      await page.goto(`${baseURL}/designer/frontstage/blog/categories`);
      await page.locator('.cosmo-side-list__items button').click();
      await page.locator('#createName').fill(categoryName);
      await page.locator('#createDescription').fill(`Category for blog post suite ${suffix}`);
      const categoryResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/blog-category'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      const categoryResult = await categoryResponse;
      expect(categoryResult.status()).toBe(201);
      const category = await categoryResult.json();

      await page.goto(`${baseURL}/designer/frontstage/blog/posts`);
      await page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').first().locator('button').click();
      const title = `Post full suite ${suffix}`;
      await page.locator('#createTitle').fill(title);
      await page.locator('#createCategory').selectOption(String(category.id));
      await page.locator('#createHeaderImage').click();
      const filePicker = page.locator('cms-file-picker');
      await filePicker.locator(`[data-title="${file.id} ${file.name}"]`).click();
      await filePicker.locator('#pick').click();
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/blog-post'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      const post = await (await createResponse).json();
      expect(post.category?.name ?? post.categoryName).toBe(categoryName);
      expect(post.headerImage?.id ?? post.headerImageId).toBe(file.id);
      await page.locator('.jinya-blog-tile').filter({ hasText: title }).click();
      await expect(page.locator('.jinya-blog__editor')).toBeVisible();

      const addButton = page.locator('.jinya-blog__editor .jinya-section-editor__button.is--last > button');
      await addButton.click();
      await page.locator('.jinya-blog__editor .jinya-section-editor__button.is--last .jinya-section-type-popup button').first().click();
      const sectionPicker = page.locator('cms-file-picker');
      await sectionPicker.locator(`[data-title="${file.id} ${file.name}"]`).click();
      await sectionPicker.locator('#pick').click();
      await expect.poll(async () => {
        const cache = await readIndexedDb(page, 'blogPosts', ['sections', 'changedPosts']);
        return cache.sections.filter((section) => section.postId === post.id).length;
      }).toBe(1);
      const draft = await readIndexedDb(page, 'blogPosts', ['sections', 'changedPosts']);
      expect(draft.sections.some((section) => section.postId === post.id && section.file?.id === file.id)).toBe(true);
      expect(draft.changedPosts.some((changedPost) => changedPost.postId === post.id)).toBe(true);

      await page.reload();
      await page.locator('.jinya-blog-tile').filter({ hasText: title }).click();
      await expect(page.locator('.cosmo-modal__button-bar button').last()).toBeVisible();
      await page.locator('.cosmo-modal__button-bar button').last().click();
      await expect(page.locator(`.jinya-blog__editor img[alt="${file.name}"]`)).toBeVisible();
      const saveSectionsResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/blog-post/${post.id}/section`));
      await page.getByRole('button', { name: 'Save post' }).click();
      expect((await saveSectionsResponse).ok(), 'The recovered file section should save').toBe(true);
      const savedSections = await page.request.get(`/api/blog-post/${post.id}/section`);
      const sections = await savedSections.json();
      expect(sections.some((section) => section.file?.id === file.id || section.file === file.id || section.fileId === file.id)).toBe(true);
      const cacheAfterSave = await readIndexedDb(page, 'blogPosts', ['sections', 'changedPosts']);
      expect(cacheAfterSave.sections.some((section) => section.postId === post.id)).toBe(false);
      expect(cacheAfterSave.changedPosts.some((changedPost) => changedPost.postId === post.id)).toBe(false);
      const keepDraftConfirmation = page.locator('.cosmo-modal__button-bar').last().locator('button').first();
      await expect(keepDraftConfirmation).toBeVisible();
      await keepDraftConfirmation.click();
      await expect(page.locator('.cosmo-modal__container:visible')).toHaveCount(0);

      const editButtons = page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').nth(3).locator('button');
      await page.locator('.jinya-blog-tile').filter({ hasText: title }).click();
      await expect(page.locator('.cosmo-modal__container:visible')).toHaveCount(0);
      await expect(editButtons.first()).toBeEnabled();
      await editButtons.first().click();
      const editedTitle = `${title} edited`;
      await page.locator('#editTitle').fill(editedTitle);
      await page.locator('#editSlug').fill(`post-full-suite-${suffix}-edited`);
      const updateResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/blog-post/${post.id}`));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      expect((await updateResponse).ok(), 'Post metadata should update').toBe(true);
      await expect(page.locator('.jinya-blog-tile').filter({ hasText: editedTitle })).toBeVisible();
      const categoryPostsResponse = await page.request.get(`/api/blog-category/${category.id}/post`);
      expect(categoryPostsResponse.ok(), 'Posts assigned to the category should be readable').toBe(true);
      const postRemainsAssigned = (await categoryPostsResponse.json()).some((item) => item.id === post.id);

      const search = page.locator('.cosmo-input.is--sidelist-search.is--blog');
      await search.fill(String(suffix));
      await expect(page.locator('.jinya-blog-tile').filter({ hasText: editedTitle })).toHaveCount(1);
      await search.fill('no matching post');
      await expect(page.locator('.jinya-blog-tile')).toHaveCount(0);
      await search.fill('');
      await expect(page.locator('.jinya-blog-tile').filter({ hasText: editedTitle })).toBeVisible();

      const publishButton = page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').nth(2).locator('button').first();
      const unpublishButton = page.locator('.cosmo-toolbar.is--designer .cosmo-toolbar__group').nth(2).locator('button').nth(1);
      const publishResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/blog-post/${post.id}`));
      await publishButton.click();
      const publishConfirmation = page.getByRole('button', { name: 'Publish post', exact: true }).last();
      await expect(publishConfirmation).toBeVisible();
      await publishConfirmation.click({ timeout: 5_000 });
      expect((await publishResponse).ok(), 'Post publishing should succeed').toBe(true);
      await expect(publishButton).toBeDisabled();
      await expect(unpublishButton).toBeEnabled();

      const unpublishResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/blog-post/${post.id}`));
      await unpublishButton.click();
      const unpublishConfirmation = page.locator('.cosmo-modal__button-bar').last().locator('button').last();
      await expect(unpublishConfirmation).toBeVisible();
      await unpublishConfirmation.click({ timeout: 5_000 });
      expect((await unpublishResponse).ok(), 'Post unpublishing should succeed').toBe(true);
      await expect(publishButton).toBeEnabled();
      await expect(unpublishButton).toBeDisabled();

      await editButtons.nth(1).click();
      const deleteResponse = page.waitForResponse((response) =>
        response.request().method() === 'DELETE' && response.url().endsWith(`/api/blog-post/${post.id}`));
      const deleteConfirmation = page.locator('.cosmo-modal__button-bar').last().locator('button').last();
      await expect(deleteConfirmation).toBeVisible();
      await deleteConfirmation.click({ timeout: 5_000 });
      expect((await deleteResponse).ok(), 'Post deletion should succeed').toBe(true);
      await expect(page.locator('.jinya-blog-tile').filter({ hasText: editedTitle })).toHaveCount(0);
      expect(postRemainsAssigned, 'The edited post should remain assigned to its category').toBe(true);
    } finally {
      await context.close().catch(() => {});
    }
  });
});
