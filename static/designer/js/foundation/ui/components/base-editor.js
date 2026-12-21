import { createJodit } from '../jodit.js';
import { getMutationObserver } from './editor-utils.js';

export class BaseEditorElement extends HTMLElement {
  #internalChange = false;
  #observer = null;

  constructor() {
    super();

    this.root = this;
    this.editor = null;
  }

  static get observedAttributes() {
    return ['content', 'focused', 'type'];
  }

  get type() {
    return this.getAttribute('type');
  }

  set type(value) {
    this.setAttribute('type', value);
    this.#initObserver();
  }

  get content() {
    return this.getAttribute('content');
  }

  get value() {
    return this.editor?.editor?.innerHTML ?? this.editor?.value ?? this.content ?? '';
  }

  set value(value) {
    this.content = value;
  }

  set content(value) {
    this.setAttribute('content', value);
    if (!this.#internalChange) {
      this.editor.value = value;
    }
    this.#internalChange = false;
  }

  get focused() {
    return this.hasAttribute('focused');
  }

  set focused(value) {
    if (value) {
      this.setAttribute('focused', value);
      this.editor.focus();
    } else {
      this.removeAttribute('focused');
    }
  }

  getAdditionalStyles() {
    return '';
  }

  getIsInline() {
    return false;
  }

  connectedCallback() {
    this.root.innerHTML = `
      ${this.getAdditionalStyles()}
      <div x-ignore><textarea></textarea></div>
    `;
    this.editor = createJodit(this.root.querySelector('textarea'), this.getIsInline(), this.height);
    this.editor.value = this.content;
    const notifyChange = () => {
      const value = this.editor.editor.innerHTML;
      this.editor.value = value;
      if (value === this.content) {
        return;
      }

      this.#internalChange = true;
      this.setAttribute('content', value);
      this.#internalChange = false;
      this.dispatchEvent(new Event('change', { bubbles: true }));
    };
    this.root.addEventListener('input', notifyChange, true);
    this.editor.events.on('change', notifyChange);

    this.#initObserver();
  }

  #initObserver() {
    if (this.#observer) {
      this.#observer.disconnect();
    }

    this.#observer = getMutationObserver(this.root, this.type);
    this.#observer.observe(this, { childList: true, subtree: true });
  }

  disconnectedCallback() {
    this.editor?.destruct();
    this.#observer?.disconnect();
  }

  attributeChangedCallback(property, oldValue, newValue) {
    if (oldValue === newValue) {
      return;
    }

    const propertyName = property.replace(/-([a-z])/g, (m, w) => w.toUpperCase());
    this[propertyName] = newValue;
  }
}
