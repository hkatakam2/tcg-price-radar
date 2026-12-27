export type EbayErrorCode =
  | 'MISSING_CREDENTIALS'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR';

export class EbayApiError extends Error {
  readonly code: EbayErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    code: EbayErrorCode,
    message: string,
    httpStatus: number,
    retryable = false,
  ) {
    super(message);
    this.name = 'EbayApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}
