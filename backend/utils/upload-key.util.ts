const MEDIA_PREFIX = '/api/media/';

/**
 * Returns the storage key when `url` points at a file in this user's own upload
 * folder, otherwise null. Stored URLs come from clients, so anything that reads
 * or deletes by URL has to pass through here.
 */
export const ownUploadKey = (url: unknown, ownerId: unknown): string | null => {
	if (typeof url !== 'string' || !ownerId) return null;
	const key = url.startsWith(MEDIA_PREFIX) ? url.slice(MEDIA_PREFIX.length) : url;
	const prefix = `customer-uploads/${String(ownerId)}/`;
	if (!key.startsWith(prefix)) return null;
	const name = key.slice(prefix.length);
	return /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name) ? key : null;
};
