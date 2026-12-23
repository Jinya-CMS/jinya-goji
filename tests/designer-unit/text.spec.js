import { getRandomEmoji, slugify } from '../../static/designer/js/foundation/utils/text.js';

describe('slugify', () => {
  it('normalizes accents and collapses whitespace into hyphens', () => {
    expect(slugify('  Crème   brûlée  ')).toBe('creme-brulee');
  });

  it('replaces punctuation and collapses adjacent separators', () => {
    expect(slugify('Hello, world!! - Again')).toBe('hello-world-again');
  });
});

describe('getRandomEmoji', () => {
  it('returns an emoji from the available list', () => {
    spyOn(Math, 'random').and.returnValue(0);

    expect(getRandomEmoji()).toBeTruthy();
  });
});
