import { test, expect } from '@playwright/test';
import { attachBrowserErrorChecks, authenticatedPage, creationDialogs, prepareAuthenticatedStorage } from './support.mjs';

test.describe('Designer categories and create-form validation', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  for (const { route, button, input } of creationDialogs) {
    test(`validates and cancels the create dialog on ${route}`, async ({ browser, baseURL }) => {
      const { context, page } = await authenticatedPage(browser);
      await page.goto(`${baseURL}/designer${route}`);
      await page.locator(button).first().click();
      const field = page.locator(input).filter({ visible: true });
      await expect(field).toBeVisible();
      const form = field.locator('xpath=ancestor::form');
      await form.locator('button[type="submit"]').click();
      expect(await field.evaluate((element) => element.validity.valueMissing)).toBe(true);
      await expect(form).toBeVisible();
      await field.evaluate((element) => element.blur());
      await form.locator('.cosmo-modal__button-bar button[type="button"]').first().click();
      await expect(form).not.toBeVisible();
      await context.close();
    });
  }

  test('updates a newly created category immediately in the designer', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const browserErrors = await attachBrowserErrorChecks(page);
    const createdCategory = `Designer category ${Date.now()}`;
    const editedCategory = `${createdCategory} edited`;

    await page.goto(`${baseURL}/designer/frontstage/blog/categories`);
    await expect(page.locator('[x-data="categoriesData"]')).toBeVisible();
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createName').fill(createdCategory);
    await page.locator('#createDescription').fill('Playwright category workflow');
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    await expect(page.locator('.cosmo-side-list__item', { hasText: createdCategory })).toBeVisible();

    await page.locator('.cosmo-toolbar__group').nth(1).locator('button').first().click();
    await page.locator('#editName').fill(editedCategory);
    await page.locator('#editDescription').fill('Updated by the browser suite');
    const updateResponse = page.waitForResponse((response) => response.request().method() === 'PUT' && /\/api\/blog-category\/\d+$/.test(response.url()));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    expect((await updateResponse).ok(), 'Category update API must accept the edit').toBe(true);
    await expect(page.locator('.cosmo-side-list__item', { hasText: editedCategory })).toBeVisible();
    await expect(page.locator('.jinya-designer__content')).toContainText('Updated by the browser suite');
    expect(browserErrors).toEqual([]);
    await context.close();
  });

  test('creates and deletes a blog category through the designer', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const createdCategory = `Delete category ${Date.now()}`;
    await page.goto(`${baseURL}/designer/frontstage/blog/categories`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createName').fill(createdCategory);
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    await expect(page.locator('.cosmo-side-list__item', { hasText: createdCategory })).toBeVisible();

    const actionButtons = page.locator('.cosmo-toolbar__group').nth(1).locator('button');
    await expect(actionButtons).toHaveCount(2);
    await actionButtons.nth(1).click();
    await page.locator('.cosmo-modal__button-bar button').last().click();
    await expect(page.locator('.cosmo-side-list__item', { hasText: createdCategory })).toHaveCount(0);
    await context.close();
  });

  test('creates a nested category and guards parent deletion until the child is removed', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const parentName = `Parent category ${Date.now()}`;
    const childName = `Child category ${Date.now()}`;
    const actionButtons = page.locator('.cosmo-toolbar__group').nth(1).locator('button');
    const modalButtons = page.locator('.cosmo-modal__button-bar button');

    await page.goto(`${baseURL}/designer/frontstage/blog/categories`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createName').fill(parentName);
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const parent = page.locator('.cosmo-side-list__item').filter({ hasText: parentName });
    await expect(parent).toBeVisible();

    await page.locator('.cosmo-toolbar__group').first().locator('button').click();
    await page.locator('#createName').fill(childName);
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const child = page.locator('.cosmo-side-list__item').filter({ hasText: childName });
    await expect(child).toBeVisible();
    await expect(child).toHaveAttribute('style', /--nesting:\s*1/);

    await parent.click();
    await expect(actionButtons).toHaveCount(1);

    await child.click();
    await expect(actionButtons).toHaveCount(2);
    await actionButtons.nth(1).click();
    await expect(modalButtons).toHaveCount(2);
    await modalButtons.first().click();
    await expect(child).toBeVisible();

    await actionButtons.nth(1).click();
    await modalButtons.last().click();
    await expect(child).toHaveCount(0);

    await parent.click();
    await expect(actionButtons).toHaveCount(2);
    await actionButtons.nth(1).click();
    await modalButtons.last().click();
    await expect(parent).toHaveCount(0);
    await context.close();
  });
});
