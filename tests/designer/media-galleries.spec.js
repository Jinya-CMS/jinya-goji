import { test, expect } from '@playwright/test';
import { authenticatedPage, uploadImage, createImageFixture, galleryFileIds, prepareAuthenticatedStorage } from './support.mjs';

test.describe('Designer media and galleries', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  test('uploads a file through the media manager', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    try {
      await uploadImage(page, baseURL, `Uploaded media ${Date.now()}`);
    } finally {
      await context.close();
    }
  });

  test('adds media images to a gallery from the toolbox', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const first = await createImageFixture(page, baseURL, `Gallery first ${Date.now()}`);
    const second = await createImageFixture(page, baseURL, `Gallery second ${Date.now()}`);
    const galleryName = `Playwright gallery ${Date.now()}`;

    await page.goto(`${baseURL}/designer/frontstage/media/galleries`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createGalleryName').fill(galleryName);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/gallery'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const galleryResponse = await createResponse;
    expect(galleryResponse.status(), 'The gallery should be created through the designer').toBe(201);
    const gallery = await galleryResponse.json();

    const result = page.locator('.jinya-designer__result');
    await expect(page.locator(`.jinya-designer__toolbox img[alt="${first.name}"]`)).toBeVisible();
    await page.locator(`.jinya-designer__toolbox img[alt="${first.name}"]`).dragTo(result);
    await expect.poll(() => galleryFileIds(page, gallery.id)).toEqual([first.id]);
    await page.locator(`.jinya-designer__toolbox img[alt="${second.name}"]`).dragTo(result);
    await expect.poll(() => galleryFileIds(page, gallery.id)).toEqual([first.id, second.id]);
    await context.close();
  });

  test('reorders existing gallery images by drag-and-drop', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const first = await createImageFixture(page, baseURL, `Gallery reorder first ${Date.now()}`);
    const second = await createImageFixture(page, baseURL, `Gallery reorder second ${Date.now()}`);
    const galleryName = `Playwright reorder gallery ${Date.now()}`;

    await page.goto(`${baseURL}/designer/frontstage/media/galleries`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createGalleryName').fill(galleryName);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/gallery'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const galleryResponse = await createResponse;
    expect(galleryResponse.status(), 'The gallery should be created through the designer').toBe(201);
    const gallery = await galleryResponse.json();

    for (const [position, file] of [first, second].entries()) {
      const addResponse = await page.request.post(`${baseURL}/api/gallery/${gallery.id}/file`, {
        data: { position, file: file.id },
      });
      expect(addResponse.status(), 'The gallery fixtures should be added through the API').toBe(201);
    }
    await page.reload();
    await page.locator('.cosmo-side-list__item', { hasText: galleryName }).click();
    await expect(page.locator('.jinya-designer__result img')).toHaveCount(2);

    await page.locator(`.jinya-designer__result img[alt="${first.name}"]`)
      .dragTo(page.locator(`.jinya-designer__result img[alt="${second.name}"]`));
    await expect.poll(() => galleryFileIds(page, gallery.id)).toEqual([second.id, first.id]);
    await context.close();
  });

  test('removes a gallery image by dragging it into the toolbox', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const first = await createImageFixture(page, baseURL, `Gallery remove first ${Date.now()}`);
    const second = await createImageFixture(page, baseURL, `Gallery remove second ${Date.now()}`);
    const galleryName = `Playwright removal gallery ${Date.now()}`;

    await page.goto(`${baseURL}/designer/frontstage/media/galleries`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createGalleryName').fill(galleryName);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/gallery'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const gallery = await (await createResponse).json();
    for (const [position, file] of [first, second].entries()) {
      const addResponse = await page.request.post(`${baseURL}/api/gallery/${gallery.id}/file`, {
        data: { position, file: file.id },
      });
      expect(addResponse.status()).toBe(201);
    }
    await page.reload();
    await page.locator('.cosmo-side-list__item', { hasText: galleryName }).click();

    const deleteResponse = page.waitForResponse((response) =>
      response.request().method() === 'DELETE' && response.url().includes(`/api/gallery/${gallery.id}/file/`),
    { timeout: 30_000 });
    await page.locator(`.jinya-designer__result img[alt="${first.name}"]`)
      .dragTo(page.locator('.jinya-designer__toolbox-container'), { steps: 10 });
    expect((await deleteResponse).ok(), 'Dragging to the toolbox should remove the file').toBe(true);
    await expect.poll(() => galleryFileIds(page, gallery.id)).toEqual([second.id]);
    await context.close();
  });

  test('edits and deletes a gallery through the designer', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const galleryName = `Playwright editable gallery ${Date.now()}`;
    const editedGalleryName = `${galleryName} edited`;
    await page.goto(`${baseURL}/designer/frontstage/media/galleries`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createGalleryName').fill(galleryName);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/gallery'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const gallery = await (await createResponse).json();

    await page.locator('.cosmo-side-list__content .cosmo-toolbar__group button').first().click();
    await page.locator('#editGalleryName').fill(editedGalleryName);
    const updateResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/gallery/${gallery.id}`));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    expect((await updateResponse).ok(), 'The gallery edit should persist').toBe(true);
    await expect(page.locator('.cosmo-side-list__item', { hasText: editedGalleryName })).toBeVisible();

    await page.locator('.cosmo-side-list__content .cosmo-toolbar__group button').nth(1).click();
    const deleteResponse = page.waitForResponse((response) =>
      response.request().method() === 'DELETE' && response.url().endsWith(`/api/gallery/${gallery.id}`));
    await page.locator('.cosmo-modal__button-bar button').last().click();
    expect((await deleteResponse).ok(), 'The gallery should be deleted after confirmation').toBe(true);
    await expect(page.locator('.cosmo-side-list__item', { hasText: editedGalleryName })).toHaveCount(0);
    await context.close();
  });

});
