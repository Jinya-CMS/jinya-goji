import { categoriesToTree, prepareCategories } from '../../static/designer/js/frontstage/blog/utils.js';

describe('categoriesToTree', () => {
  it('places categories under their parent even when they appear first', () => {
    const child = { id: 2, parent: { id: 1 } };
    const parent = { id: 1, parent: null };

    expect(categoriesToTree([child, parent])).toEqual([{ ...parent, children: [child] }]);
  });
});

describe('prepareCategories', () => {
  it('flattens nested categories and adds their nesting levels', () => {
    const categories = [
      {
        id: 1,
        children: [
          {
            id: 2,
            children: [{ id: 3 }],
          },
        ],
      },
    ];

    expect(prepareCategories(categories).map(({ id, nesting }) => ({ id, nesting }))).toEqual([
      { id: 1, nesting: 0 },
      { id: 2, nesting: 1 },
      { id: 3, nesting: 2 },
    ]);
    expect(categories[0].nesting).toBeUndefined();
  });
});
