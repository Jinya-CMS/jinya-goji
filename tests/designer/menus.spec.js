import { test, expect } from '@playwright/test';
import { authenticatedPage, readIndexedDb, prepareAuthenticatedStorage } from './support.mjs';

test.describe('Designer menus', () => {
  test.beforeAll(async ({ baseURL }) => prepareAuthenticatedStorage(baseURL));

  test('creates a menu, saves a group item, edits the menu, and deletes it', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    const menuName = `Playwright menu ${Date.now()}`;
    const editedMenuName = `${menuName} edited`;
    const itemTitle = `Playwright group ${Date.now()}`;
    await page.goto(`${baseURL}/designer/frontstage/design/menus`);
    await page.locator('.cosmo-side-list__items button').click();
    await page.locator('#createMenuName').fill(menuName);
    const createResponse = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/menu'));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    const menu = await (await createResponse).json();

    await page.locator('button.is--last.is--menu').click();
    await page.locator('#addItemTitle').fill(itemTitle);
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    await expect(page.locator('.jinya-designer-item.is--menu').filter({ hasText: itemTitle })).toBeVisible();
    const saveItemsResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/menu/${menu.id}/item`));
    await page.getByRole('button', { name: 'Save items' }).click();
    expect((await saveItemsResponse).ok(), 'Menu items should save successfully').toBe(true);
    const itemsResponse = await page.request.get(`${baseURL}/api/menu/${menu.id}/item`);
    const items = await itemsResponse.json();
    expect(items.some((item) => item.title === itemTitle), 'The saved group item should persist').toBe(true);

    await page.locator('.cosmo-toolbar.is--menu .cosmo-toolbar__group').first().locator('button').first().click();
    await page.locator('#editMenuName').fill(editedMenuName);
    const updateResponse = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/menu/${menu.id}`));
    await page.locator('form.cosmo-modal__container button[type="submit"]').click();
    expect((await updateResponse).ok(), 'The menu edit should persist').toBe(true);
    await expect(page.locator('.cosmo-side-list__item', { hasText: editedMenuName })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load unsaved changes' })).toHaveCount(0);

    await page.locator('.cosmo-toolbar.is--menu .cosmo-toolbar__group').first().locator('button').nth(1).click();
    const deleteResponse = page.waitForResponse((response) =>
      response.request().method() === 'DELETE' && response.url().endsWith(`/api/menu/${menu.id}`));
    await page.locator('.cosmo-modal__button-bar button').last().click();
    expect((await deleteResponse).ok(), 'The menu should be deleted after confirmation').toBe(true);
    await expect(page.locator('.cosmo-side-list__item', { hasText: editedMenuName })).toHaveCount(0);
    await context.close();
  });

  test('menu item drag-and-drop reorders items and persists IndexedDB and API state', async ({ browser, baseURL }) => {
    const { context, page } = await authenticatedPage(browser);
    try {
      const suffix = Date.now();
      const menuName = `Drag menu ${suffix}`;
      await page.goto(`${baseURL}/designer/frontstage/design/menus`);
      await page.locator('.cosmo-side-list__items button').click();
      await page.locator('#createMenuName').fill(menuName);
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/menu'));
      await page.locator('form.cosmo-modal__container button[type="submit"]').click();
      const menu = await (await createResponse).json();

      const addLink = async (title) => {
        await page.locator('button.is--last.is--menu').click();
        await page.locator('#addItemType').selectOption('type_external_link');
        await page.locator('#addItemTitle').fill(title);
        await page.locator('#addItemRoute').fill(`https://example.test/${encodeURIComponent(title)}`);
        await page.locator('form.cosmo-modal__container button[type="submit"]').click();
        await expect(page.locator('.jinya-designer-item.is--menu:not(.is--empty)').filter({ hasText: title })).toBeVisible();
      };

      const rootItem = `Root ${suffix}`;
      const movedItem = `Moved ${suffix}`;
      await addLink(rootItem);
      await addLink(movedItem);
      const menuItems = page.locator('.jinya-designer-item.is--menu:not(.is--empty)');
      await expect(menuItems.nth(1)).toHaveCSS('--nesting', '1');
      await menuItems.nth(1).locator('.jinya-designer-item__edit button').first().click();
      await expect(menuItems.nth(1)).toHaveCSS('--nesting', '0');
      const readMenuItemTitles = () => menuItems.evaluateAll((items) => items.map((item) =>
        item.querySelector('.jinya-designer-item__details span')?.textContent.trim()));
      await page.evaluate(() => {
        window.__menuDragEvents = [];
        document.addEventListener('dragstart', (event) => {
          const item = event.target.closest('.jinya-designer-item.is--menu');
          if (item) window.__menuDragEvents.push({ type: 'start', title: item.querySelector('.jinya-designer-item__details span')?.textContent.trim() });
        }, true);
        document.addEventListener('dragover', (event) => {
          const item = event.target.closest('.jinya-designer-item.is--menu');
          if (item) window.__menuDragEvents.push({ type: 'over', title: item.querySelector('.jinya-designer-item__details span')?.textContent.trim() });
        }, true);
      });
      await menuItems.nth(1).dragTo(menuItems.nth(0), {
        sourcePosition: { x: 8, y: 8 },
        targetPosition: { x: 8, y: 8 },
      });
      const dragEvents = await page.evaluate(() => window.__menuDragEvents);
      expect(dragEvents).toContainEqual({ type: 'start', title: movedItem });
      expect(dragEvents).toContainEqual({ type: 'over', title: rootItem });
      const cachedAfterDrag = await readIndexedDb(page, 'menus', ['items', 'changedMenus']);
      const cachedTitlesAfterDrag = cachedAfterDrag.items
        .filter((item) => item.menuId === menu.id)
        .map((item) => item.title);
      const renderedTitlesAfterDrag = await readMenuItemTitles();
      const beforeSaveResponse = await page.request.get(`/api/menu/${menu.id}/item`);
      expect(beforeSaveResponse.ok()).toBe(true);
      const persistedTitlesBeforeSave = (await beforeSaveResponse.json()).map((item) => item.title);
      const saveResponse = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().endsWith(`/api/menu/${menu.id}/item`), { timeout: 10_000 });
      await page.getByRole('button', { name: 'Save items' }).click({ timeout: 5_000 });
      expect((await saveResponse).ok(), 'The reordered menu should save').toBe(true);
      const cachedAfterSave = await readIndexedDb(page, 'menus', ['items', 'changedMenus']);
      const cachedTitlesAfterSave = cachedAfterSave.items
        .filter((item) => item.menuId === menu.id)
        .map((item) => item.title);
      const hasMenuDraftAfterSave = cachedAfterSave.changedMenus.some((changedMenu) => changedMenu.menuId === menu.id);
      const itemsResponse = await page.request.get(`/api/menu/${menu.id}/item`);
      expect(itemsResponse.ok()).toBe(true);
      const items = await itemsResponse.json();
      const persistedTitles = items.map((item) => item.title);

      await page.reload();
      await expect(page.getByRole('button', { name: 'Load unsaved changes' })).toHaveCount(0);
      await page.locator('.cosmo-side-list__item', { hasText: menuName }).click();
      await expect(menuItems).toHaveCount(2);
      const renderedTitlesAfterReload = await readMenuItemTitles();
      expect({
        renderedTitlesAfterDrag,
        cachedTitlesAfterDrag,
        persistedTitlesBeforeSave,
        cachedTitlesAfterSave,
        hasMenuDraftAfterSave,
        persistedTitles,
        renderedTitlesAfterReload,
      }, 'Dragging the second menu item before the first should update the view, cache, API, and reloaded order').toEqual({
        renderedTitlesAfterDrag: [movedItem, rootItem],
        cachedTitlesAfterDrag: [movedItem, rootItem],
        persistedTitlesBeforeSave: [],
        cachedTitlesAfterSave: [],
        hasMenuDraftAfterSave: false,
        persistedTitles: [movedItem, rootItem],
        renderedTitlesAfterReload: [movedItem, rootItem],
      });
    } finally {
      await context.close().catch(() => {});
    }
  });
});
