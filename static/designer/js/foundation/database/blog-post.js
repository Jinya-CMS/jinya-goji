import { Dexie } from '../../../lib/dexie.js';
import { getTimestamp } from './utils.js';

class BlogPostDatabase {
  #database;

  constructor() {
    this.#database = new Dexie('blogPosts');
    this.#database.version(1).stores({
      sections: `++id,postId`,
      changedPosts: 'postId',
    });
  }

  getSections(id) {
    return this.#database.sections.where('postId').equals(id).toArray();
  }

  getChangedPost(id) {
    return this.#database.changedPosts.get(id);
  }

  async deleteSections(id) {
    await this.#database.transaction('rw', this.#database.sections, this.#database.changedPosts, async () => {
      await this.#database.sections.where('postId').equals(id).delete();
      await this.#database.changedPosts.delete(id);
    });
  }

  async saveSections(id, sections) {
    await this.#database.transaction('rw', this.#database.sections, this.#database.changedPosts, async () => {
      await this.#database.changedPosts.put({
        postId: id,
        updated: { at: getTimestamp() },
      });
      await this.#database.sections.where('postId').equals(id).delete();
      if (sections.length > 0) {
        await this.#database.sections.bulkAdd(sections);
      }
    });
  }
}

const blogPostDatabase = new BlogPostDatabase();

export function getBlogPostDatabase() {
  return blogPostDatabase;
}
