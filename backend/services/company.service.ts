import Company from '../models/company.model.js';
import User, { IUser } from '../models/user.model.js';
import { isPublicEmailDomain } from '../utils/email-domain.util.js';

const mailDomain = (email: string) => email.toLowerCase().split('@')[1];

/** True when a verified admin already holds this address's mail domain. */
export const isDomainTaken = async (email: string): Promise<boolean> => {
	const domain = mailDomain(email);
	if (isPublicEmailDomain(domain)) return false;
	const holder = await Company.findOne({ domain });
	return !!holder && !!(await User.exists({ _id: holder.adminId, isEmailVerified: true }));
};

/**
 * A company only holds its mail domain once its admin has proved an address there.
 * Until then, and for public mail providers, `domain` is the admin's user id.
 */
export const claimCompanyDomain = async (admin: IUser): Promise<void> => {
	const domain = mailDomain(admin.email);
	if (admin.role !== 'manufacturer' || isPublicEmailDomain(domain) || (await isDomainTaken(admin.email))) return;
	try {
		// Whoever registered it first never verified, so they lose it
		const holder = await Company.findOne({ domain, adminId: { $ne: admin._id } });
		if (holder) await Company.updateOne({ _id: holder._id }, { domain: String(holder.adminId) });
		await Company.updateOne({ adminId: admin._id }, { domain });
	} catch (error) {
		// Losing the race for a domain must not undo the email verification
		console.error('Could not claim company domain:', error);
	}
};

/** The company someone runs or was invited to. */
export const findCompanyOf = (user: Pick<IUser, '_id' | 'companyId'>) =>
	user.companyId ? Company.findById(user.companyId) : Company.findOne({ adminId: user._id });

/** Only web addresses: other schemes such as javascript: would run when the link is opened. */
export const isWebsite = (value: unknown): value is string => {
	if (typeof value !== 'string' || value.length > 200) return false;
	try {
		return ['http:', 'https:'].includes(new URL(value).protocol);
	} catch {
		return false;
	}
};
