import { filterArray } from '../../static/designer/js/foundation/utils/search.js';

describe('filterArray', () => {
  it('filters records by the selected fields using case-insensitive word prefixes', () => {
    const records = [
      { title: 'Modern Gallery', description: 'Landscape photography' },
      { title: 'Archive', description: 'Modern architecture' },
    ];

    expect(filterArray(records, '  MODern ', ['title'])).toEqual([records[0]]);
  });

  it('returns the original records when the search term is empty', () => {
    const records = [{ title: 'Modern Gallery' }];

    expect(filterArray(records, '   ', ['title'])).toBe(records);
  });

  it('does not match text in the middle of a word', () => {
    expect(filterArray([{ title: 'Modern' }], 'dern', ['title'])).toEqual([]);
  });

  it('searches every record field when fields are omitted', () => {
    const records = [
      { title: 'Archive', description: 'Landscape photography' },
      { title: 'Modern Gallery', description: 'Architecture' },
    ];

    expect(filterArray(records, 'landscape')).toEqual([records[0]]);
  });

  it('matches accented text without requiring the same accent in the search term', () => {
    expect(filterArray([{ title: 'Café' }], 'cafe', ['title'])).toEqual([{ title: 'Café' }]);
  });
});
