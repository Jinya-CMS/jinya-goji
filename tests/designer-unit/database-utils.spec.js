import { getTimestamp } from '../../static/designer/js/foundation/database/utils.js';

describe('getTimestamp', () => {
  it('returns a parseable ISO timestamp without a timezone suffix', () => {
    const timestamp = getTimestamp();

    expect(timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/);
    expect(Number.isNaN(Date.parse(`${timestamp}Z`))).toBeFalse();
  });
});
