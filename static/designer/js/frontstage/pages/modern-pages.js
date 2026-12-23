import { Alpine } from '../../../../lib/alpine.js';
import localize from '../../foundation/utils/localize.js';
import confirm from '../../foundation/ui/confirm.js';
import {
  createModernPage,
  deleteModernPage,
  getModernPage,
  getModernPages,
  getModernPageSections,
  updateModernPage,
  updateModernPageSections,
} from '../../foundation/api/modern-pages.js';
import { getFilesByGallery, getGalleries } from '../../foundation/api/galleries.js';
import isEqual from '../../../lib/lodash/isEqual.js';
import filePicker from '../../foundation/ui/filePicker.js';
import { getModernPageDatabase } from '../../foundation/database/modern-page.js';

import '../../foundation/ui/components/inline-editor.js';
import '../../foundation/ui/components/diagrams/sparkline.js';
import { filterArray } from '../../foundation/utils/search.js';
import { dismissToast, negativeToast, positiveToast } from '../../foundation/ui/toast.js';

const modernPageDatabase = getModernPageDatabase();

Alpine.data('modernPagesData', () => ({
  pages: [],
  sections: [],
  selectedPage: null,
  pendingCacheWrite: Promise.resolve(),
  lastSavedSections: null,
  galleries: [],
  searchTerm: '',
  toastId: null,
  get sectionsString() {
    return JSON.stringify(
      this.sections.map((item, idx) => ({
        id: -1,
        position: idx,
        html: item.html,
        galleryId: item.gallery?.id,
        fileId: item.file?.id,
        pageId: this.selectedPage.id,
        action: item.link ? 'link' : 'none',
        target: item.link,
      })),
    );
  },
  get filteredPages() {
    return filterArray(this.pages, this.searchTerm, ['name']);
  },
  get title() {
    return `#${this.selectedPage.id} ${this.selectedPage.name}`;
  },
  getGalleryText(gallery) {
    return `#${gallery.id} ${gallery.name}`;
  },
  changeSectionGallery(index, e) {
    this.sections[index].gallery = this.galleries[parseInt(e.target.value, 10)];
    this.savePageSections();
  },
  updateHtmlSection(index, value) {
    this.sections[index].html = value;
    this.savePageSections();
  },
  async init() {
    this.galleries = await getGalleries();
    this.pages = await getModernPages();
    if (this.pages.length > 0) {
      await this.selectPage(this.pages[0]);
    }

    this.$watch('selectedPage', () => dismissToast(this.toastId));
  },
  destroy() {
    dismissToast(this.toastId);
  },
  openCreateDialog() {
    this.create.error.reset();
    this.create.title = '';
    this.create.open = true;
  },
  openEditDialog() {
    this.edit.error.reset();
    this.edit.name = this.selectedPage.name;
    this.edit.open = true;
  },
  async selectPage(page) {
    await this.pendingCacheWrite;
    if (!page) {
      this.sections = [];
      this.selectedPage = null;
      return;
    }

    const serverSections = this.cleanSections(await getModernPageSections(page.id), page.id);
    const savedPage = await modernPageDatabase.getChangedPage(page.id);
    const savedSections = await this.getPageSections(page.id);
    this.selectedPage = page;

    if (!savedPage) {
      this.sections = serverSections;
      await this.clearPageSections();
    } else if (!this.sectionsEqual(savedSections, serverSections)) {
      const confirmed = await confirm({
        title: localize({ key: 'pages.modern.designer.load.title' }),
        message: localize({ key: 'pages.modern.designer.load.message' }),
        declineLabel: localize({ key: 'pages.modern.designer.load.decline' }),
        approveLabel: localize({ key: 'pages.modern.designer.load.approve' }),
      });
      if (confirmed) {
        this.sections = savedSections;
      } else {
        this.sections = serverSections;
        await this.clearPageSections();
      }
    } else {
      this.sections = serverSections;
      await this.clearPageSections();
    }
  },
  sectionsEqual(left, right) {
    const withoutTransientIds = (sections) => sections.map(({ uniqueId, id, ...section }) => section);
    return isEqual(withoutTransientIds(left), withoutTransientIds(right));
  },
  getPositions(gallery) {
    return getFilesByGallery(gallery.id);
  },
  async selectFile(section, index) {
    const file = await filePicker({
      title: localize({ key: 'pages.modern.designer.pick_file' }),
      selectedFileId: section.file.id,
    });
    if (file) {
      this.sections[index].file = file;
      await this.savePageSections();
    }
  },
  async savePageSections() {
    if (this.selectedPage) {
      const pageId = this.selectedPage.id;
      const sections = this.cleanSections(Alpine.raw(this.sections), pageId);
      if (this.lastSavedSections?.pageId === pageId && this.sectionsEqual(sections, this.lastSavedSections.sections)) {
        await this.clearPageSections();
        return;
      }

      this.pendingCacheWrite = this.pendingCacheWrite
        .catch(() => {})
        .then(() => modernPageDatabase.saveSections(pageId, sections));
      await this.pendingCacheWrite;
    }
  },
  async clearPageSections() {
    if (this.selectedPage) {
      const pageId = this.selectedPage.id;
      this.pendingCacheWrite = this.pendingCacheWrite
        .catch(() => {})
        .then(() => modernPageDatabase.deleteSections(pageId));
      await this.pendingCacheWrite;
    }
  },
  async getPageSections(id) {
    return this.cleanSections(await modernPageDatabase.getSections(id));
  },
  cleanSections(sections, pageId = null) {
    return sections.map((item) => ({
      uniqueId: crypto.randomUUID(),
      pageId: pageId ?? item.pageId,
      gallery: item.gallery ? Alpine.raw(item.gallery) : null,
      file: item.file ? Alpine.raw(item.file) : null,
      link: item.link ?? null,
      html: item.html ?? null,
      type: item.file ? 'file' : item.gallery ? 'gallery' : 'html',
    }));
  },
  insertHtmlSection(index) {
    this.sections.splice(index, 0, {
      uniqueId: crypto.randomUUID(),
      pageId: this.selectedPage.id,
      gallery: null,
      file: null,
      link: null,
      html: '',
      type: 'html',
    });
    this.savePageSections();
  },
  insertGallerySection(index) {
    this.sections.splice(index, 0, {
      uniqueId: crypto.randomUUID(),
      pageId: this.selectedPage.id,
      gallery: this.galleries[0],
      file: null,
      link: null,
      html: null,
      type: 'gallery',
    });
    this.savePageSections();
  },
  async insertImageSection(index) {
    const file = await filePicker({
      title: localize({ key: 'pages.modern.designer.pick_file' }),
    });
    if (file) {
      this.sections.splice(index, 0, {
        uniqueId: crypto.randomUUID(),
        pageId: this.selectedPage.id,
        gallery: null,
        file: {
          id: file.id,
          name: file.name,
          type: file.type,
          path: file.path,
        },
        link: null,
        html: null,
        type: 'file',
      });
      await this.savePageSections();
    }
  },
  async deleteSection(section, index) {
    const confirmed = await confirm({
      title: localize({ key: 'pages.modern.delete_section.title' }),
      message: localize({
        key: 'pages.modern.delete_section.message',
        values: section,
      }),
      approveLabel: localize({ key: 'pages.modern.delete_section.delete' }),
      declineLabel: localize({ key: 'pages.modern.delete_section.keep' }),
      negative: true,
    });
    if (confirmed) {
      this.sections.splice(index, 1);
      await this.savePageSections();
    }
  },
  async savePage() {
    dismissToast(this.toastId);
    try {
      await this.pendingCacheWrite;
      const pageId = this.selectedPage.id;
      const sections = this.cleanSections(Alpine.raw(this.sections), pageId);
      await updateModernPageSections(
        pageId,
        sections.map((item) => ({
          ...item,
          gallery: item.gallery?.id,
          file: item.file?.id,
        })),
      );
      this.lastSavedSections = { pageId, sections };
      if (this.sectionsEqual(this.cleanSections(Alpine.raw(this.sections), pageId), sections)) {
        await this.clearPageSections();
      }
      this.toastId = positiveToast({
        title: localize({ key: 'pages.modern.designer.success.title' }),
        message: localize({ key: 'pages.modern.designer.success.message' }),
      });
    } catch (e) {
      this.toastId = negativeToast({
        title: localize({ key: 'pages.modern.designer.error.title' }),
        message: localize({ key: 'pages.modern.designer.error.message' }),
      });
    }
  },
  async createPage() {
    try {
      const newPage = await createModernPage(this.create.name);
      this.pages.push(newPage);
      this.create.open = false;
      this.create.name = '';
      await this.selectPage(newPage);
    } catch (e) {
      this.create.error.hasError = true;
      this.create.error.title = localize({ key: 'pages.modern.create.error.title' });
      if (e.status === 409) {
        this.create.error.message = localize({ key: 'pages.modern.create.error.conflict' });
      } else {
        this.create.error.message = localize({ key: 'pages.modern.create.error.generic' });
      }
    }
  },
  async updatePage() {
    try {
      await updateModernPage(this.selectedPage.id, this.edit.name);
      const savedPage = await getModernPage(this.selectedPage.id);
      this.edit.open = false;
      this.pages[this.pages.indexOf(this.selectedPage)].name = savedPage.name;
      this.pages[this.pages.indexOf(this.selectedPage)].created = savedPage.created;
      this.pages[this.pages.indexOf(this.selectedPage)].updated = savedPage.updated;
    } catch (e) {
      this.create.error.hasError = true;
      this.create.error.title = localize({ key: 'pages.modern.create.error.title' });
      if (e.status === 409) {
        this.create.error.message = localize({ key: 'pages.modern.create.error.conflict' });
      } else {
        this.create.error.message = localize({ key: 'pages.modern.create.error.generic' });
      }
    }
  },
  async deletePage() {
    dismissToast(this.toastId);
    const confirmation = await confirm({
      title: localize({ key: 'pages.modern.delete.title' }),
      message: localize({
        key: 'pages.modern.delete.message',
        values: this.selectedPage,
      }),
      declineLabel: localize({ key: 'pages.modern.delete.keep' }),
      approveLabel: localize({ key: 'pages.modern.delete.delete' }),
      negative: true,
    });
    if (confirmation) {
      try {
        await deleteModernPage(this.selectedPage.id);
        await modernPageDatabase.deleteSections(this.selectedPage.id);
        this.pages = this.pages.filter((page) => page.id !== this.selectedPage.id);
        if (this.pages.length > 0) {
          await this.selectPage(this.pages[0]);
        } else {
          this.selectedPage = null;
        }
      } catch (e) {
        let message = '';
        if (e.status === 409) {
          message = localize({ key: 'pages.modern.delete.error.conflict' });
        } else {
          message = localize({ key: 'pages.modern.delete.error.generic' });
        }
        this.toastId = negativeToast({
          title: localize({ key: 'pages.modern.delete.error.title' }),
          message,
        });
      }
    }
  },
  create: {
    open: false,
    name: '',
    error: {
      title: '',
      message: '',
      hasError: false,
      reset() {
        this.title = '';
        this.message = '';
        this.hasError = false;
      },
    },
  },
  edit: {
    open: false,
    name: '',
    error: {
      title: '',
      message: '',
      hasError: false,
      reset() {
        this.title = '';
        this.message = '';
        this.hasError = false;
      },
    },
  },
}));
