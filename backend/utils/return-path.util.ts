/** Returns `value` only when it is a path on our own frontend. */
export const safeReturnPath = (value: unknown): string | null =>
	typeof value === 'string' && /^\/(?!\/)[^\\\s]*$/.test(value) ? value : null;
