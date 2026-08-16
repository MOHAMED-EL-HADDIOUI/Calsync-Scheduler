export const ERROR_CODES = { UNAUTHORIZED: "UNAUTHORIZED", FORBIDDEN: "FORBIDDEN", VALIDATION: "VALIDATION", INTERNAL: "INTERNAL" } as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
export class AppError extends Error { constructor(public code: ErrorCode, message: string) { super(message); this.name = "AppError"; } }
