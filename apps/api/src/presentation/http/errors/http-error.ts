export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }

  static badRequest(message: string, code = 'BAD_REQUEST'): HttpError {
    return new HttpError(400, code, message);
  }

  static notFound(message: string, code = 'NOT_FOUND'): HttpError {
    return new HttpError(404, code, message);
  }

  static conflict(message: string, code = 'CONFLICT'): HttpError {
    return new HttpError(409, code, message);
  }
}
