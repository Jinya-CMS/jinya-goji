import HttpError from '../../static/designer/js/foundation/api/Error/HttpError.js';
import BadRequestError from '../../static/designer/js/foundation/api/Error/BadRequestError.js';
import ConflictError from '../../static/designer/js/foundation/api/Error/ConflictError.js';
import NotAllowedError from '../../static/designer/js/foundation/api/Error/NotAllowedError.js';
import NotFoundError from '../../static/designer/js/foundation/api/Error/NotFoundError.js';
import UnauthorizedError from '../../static/designer/js/foundation/api/Error/UnauthorizedError.js';

describe('HttpError', () => {
  it('preserves the status and API error details', () => {
    const details = { message: 'Invalid input', type: 'validation' };
    const error = new HttpError(400, details);

    expect(error instanceof Error).toBeTrue();
    expect(error.status).toBe(400);
    expect(error.message).toBe(details.message);
    expect(error.type).toBe(details.type);
    expect(error.plainError).toBe(details);
  });

  it('uses the corresponding HTTP status for each specialized error', () => {
    const errorDetails = { message: 'Request failed', type: 'request' };
    const errorTypes = [
      [BadRequestError, 400],
      [UnauthorizedError, 401],
      [NotAllowedError, 403],
      [NotFoundError, 404],
      [ConflictError, 409],
    ];

    errorTypes.forEach(([ErrorType, status]) => {
      const error = new ErrorType(errorDetails);

      expect(error instanceof HttpError).toBeTrue();
      expect(error.status).toBe(status);
      expect(error.message).toBe(errorDetails.message);
    });
  });
});
