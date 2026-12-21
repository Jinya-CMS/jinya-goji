import { Dexie } from '../../../lib/dexie.js';

class MenuDatabase {
  #database;

  constructor() {
    this.#database = new Dexie('menus');
    this.#database.version(1).stores({
      items: `++id,menuId`,
    });
    this.#database
      .version(2)
      .stores({
        items: `++id,menuId`,
        changedMenus: 'menuId',
      })
      .upgrade(async (transaction) => {
        const menuIds = await transaction.table('items').toCollection().uniqueKeys();
        await transaction.table('changedMenus').bulkPut(menuIds.map((menuId) => ({ menuId })));
      });
  }

  getItems(id) {
    return this.#database.items.where('menuId').equals(id).toArray();
  }

  getChangedMenu(id) {
    return this.#database.changedMenus.get(id);
  }

  async deleteItems(id) {
    await this.#database.transaction('rw', this.#database.items, this.#database.changedMenus, async () => {
      await this.#database.items.where('menuId').equals(id).delete();
      await this.#database.changedMenus.delete(id);
    });
  }

  async saveItems(id, items) {
    await this.#database.transaction('rw', this.#database.items, this.#database.changedMenus, async () => {
      await this.#database.items.where('menuId').equals(id).delete();
      if (items.length > 0) {
        await this.#database.items.bulkAdd(items);
      }
      await this.#database.changedMenus.put({ menuId: id, updated: { at: new Date().toISOString() } });
    });
  }
}

const menuDatabase = new MenuDatabase();

export function getMenuDatabase() {
  return menuDatabase;
}
