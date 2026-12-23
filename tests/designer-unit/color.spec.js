import { getRandomColor, lightenDarkenColor } from '../../static/designer/js/foundation/utils/color.js';

describe('lightenDarkenColor', () => {
  it('adjusts each color channel by the requested amount', () => {
    expect(lightenDarkenColor('#123456', 1)).toBe('133557');
  });

  it('accepts a hex color without a leading hash', () => {
    expect(lightenDarkenColor('123456', 1)).toBe('133557');
  });
});

describe('getRandomColor', () => {
  it('returns a six-digit hex color and pads leading zeroes', () => {
    spyOn(Math, 'random').and.returnValue(0);

    expect(getRandomColor()).toBe('#000000');
  });

  it('uses the random value to choose the color', () => {
    spyOn(Math, 'random').and.returnValue(0.5);

    expect(getRandomColor()).toBe('#7fffff');
  });
});
