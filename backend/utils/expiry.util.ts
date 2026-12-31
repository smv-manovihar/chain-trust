/** A medicine stays usable through its expiry date. */
export const isExpired = (expiryDate: Date | string | undefined | null, now = new Date()): boolean =>
	!!expiryDate && now.getTime() >= new Date(expiryDate).getTime() + 24 * 60 * 60 * 1000;
