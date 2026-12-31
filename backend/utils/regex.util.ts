/** Makes user input match literally inside a MongoDB $regex. */
export const escapeRegex = (value: unknown): string =>
	String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
