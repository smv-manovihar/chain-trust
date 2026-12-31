import { createHash } from 'node:crypto';

/** The hash part of a printed code, as documented in AGENTS.md. */
export const deriveUnitHash = (batchSalt: string, unitIndex: number) =>
	createHash('sha256').update(`${batchSalt}-${unitIndex}`).digest('hex');
