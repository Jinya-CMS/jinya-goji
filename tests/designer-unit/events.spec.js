import { EditorChangeEvent } from '../../static/designer/js/foundation/ui/components/events/EditorChangeEvent.js';
import TagEvent from '../../static/designer/js/foundation/ui/components/events/TagEvent.js';
import TagPopupCloseEvent from '../../static/designer/js/foundation/ui/components/events/TagPopupCloseEvent.js';
import TagPopupSubmitEvent from '../../static/designer/js/foundation/ui/components/events/TagPopupSubmitEvent.js';

describe('designer events', () => {
  it('includes the tag details on a tag event', () => {
    const event = new TagEvent('tag-click', 'tag-1', 'Travel', '#123456', '✈️');

    expect(event.type).toBe('tag-click');
    expect(event.id).toBe('tag-1');
    expect(event.name).toBe('Travel');
    expect(event.color).toBe('#123456');
    expect(event.emoji).toBe('✈️');
  });

  it('includes submitted values and bubbles from the tag popup', () => {
    const event = new TagPopupSubmitEvent('Travel', '#123456', '✈️');

    expect(event.type).toBe('submit');
    expect(event.name).toBe('Travel');
    expect(event.color).toBe('#123456');
    expect(event.emoji).toBe('✈️');
    expect(event.bubbles).toBeTrue();
    expect(event.composed).toBeTrue();
    expect(event.cancelable).toBeFalse();
  });

  it('creates a bubbling close event for the tag popup', () => {
    const event = new TagPopupCloseEvent();

    expect(event.type).toBe('close');
    expect(event.bubbles).toBeTrue();
    expect(event.composed).toBeTrue();
  });

  it('carries the editor change value', () => {
    const event = new EditorChangeEvent('<p>Updated</p>');

    expect(event.type).toBe('change');
    expect(event.value).toBe('<p>Updated</p>');
    expect(event.bubbles).toBeTrue();
    expect(event.composed).toBeTrue();
  });
});
