import { Request, Response } from 'express';
import { hash, compare } from 'bcrypt';
import User from '../models/user.model.js';
import { ownAccount } from './auth.controller.js';
import { findCompanyOf, isWebsite } from '../services/company.service.js';
import { extractToken, revokeSessions } from '../helpers/auth.helpers.js';
import { newVerificationCodes, sendEmailVerification } from '../utils/email.utils.js';

const EDITABLE_FIELDS = ['name', 'phoneNumber', 'address', 'city', 'postalCode', 'country', 'avatar'];

export const getUserById = async (req: Request, res: Response): Promise<void> => {
	const { id } = req.params;
	if (id !== (req as any).user.id) {
		res.status(403).json({ message: 'Access denied', user: null });
		return;
	}
	try {
		const user = await User.findById(id);
		if (!user) {
			res.status(404).json({ message: 'User not found', user: null });
			return;
		}
		res.json({ message: 'User found', user: await ownAccount(user) });
	} catch (err) {
		res.status(500).json({ message: 'Server error' });
	}
};

export const changeUserPassword = async (req: Request, res: Response): Promise<void> => {
	const userId = (req as any).user.id;
	const { currentPassword, newPassword } = req.body;
	if (typeof newPassword !== 'string' || newPassword.length < 8) {
		res.status(400).json({ message: 'New password must be at least 8 characters long' });
		return;
	}
	try {
		const user = await User.findById(userId);
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}
		
		// If user already has a password, currentPassword is REQUIRED
		if (user.password) {
			if (!currentPassword) {
				res.status(400).json({ message: 'Current password is required to change password' });
				return;
			}
			const isMatch = await compare(currentPassword, user.password);
			if (!isMatch) {
				res.status(400).json({ message: 'Incorrect current password' });
				return;
			}
		}

		const hashedPassword = await hash(newPassword, 10);
		// Invited employees verify their address right after choosing a password
		const codes = user.mustChangePassword && !user.isEmailVerified ? newVerificationCodes() : null;
		await User.updateOne(
			{ _id: userId },
			{ 
				$set: { 
					password: hashedPassword,
					mustChangePassword: false, // Clear the flag if it was set
					...codes
				} 
			},
		);
		if (codes) {
			void sendEmailVerification(user.email, codes.emailVerificationOtp, codes.emailVerificationToken, user.name);
		}
		// Sign out every other session; this one holds the request's access token
		await revokeSessions({ userId, 'accessTokens.token': { $ne: extractToken(req) } });
		res.json({ message: 'Password updated successfully' });
	} catch (err) {
		console.error('Change password error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

export const updateUserDetails = async (req: Request, res: Response): Promise<void> => {
	const userId = (req as any).user.id;
	const details = Object.fromEntries(
		EDITABLE_FIELDS
			.filter(field => typeof req.body?.[field] === 'string')
			.map(field => [field, req.body[field]]),
	);
	if (details.name !== undefined && !details.name.trim()) {
		res.status(400).json({ message: 'Name is required' });
		return;
	}

	const { companyName, website } = req.body ?? {};
	const changesCompany = companyName !== undefined || website !== undefined;
	if (companyName !== undefined && (typeof companyName !== 'string' || companyName.trim().length < 2 || companyName.length > 120)) {
		res.status(400).json({ message: 'Company name must be 2 to 120 characters long' });
		return;
	}
	if (website !== undefined && website !== '' && !isWebsite(website)) {
		res.status(400).json({ message: 'Website must be a full address such as https://example.com' });
		return;
	}

	try {
		const user = await User.findById(userId);
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}
		if (changesCompany) {
			const company = user.role === 'customer' ? null : await findCompanyOf(user);
			if (!company?.adminId.equals(user._id)) {
				res.status(403).json({ message: 'Only the company admin can change company details' });
				return;
			}
			if (companyName !== undefined) company.name = companyName;
			if (website !== undefined) company.website = website;
			await company.save();
		}
		await User.updateOne(
			{ _id: userId },
			{ $set: details },
		);
		res.json({ message: 'Details updated successfully' });
	} catch (err) {
		res.status(500).json({ message: 'Server error' });
	}
};

export const getNotificationPreferences = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const user = await User.findById(userId).select('notificationDefaults');
		
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		res.json({ preferences: user.notificationDefaults });
	} catch (error) {
		console.error('Error fetching notification preferences:', error);
		res.status(500).json({ message: 'Internal Server Error' });
	}
};

export const updateNotificationPreferences = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const preferences = req.body;

		const user = await User.findOneAndUpdate(
			{ _id: userId },
			{ $set: { notificationDefaults: preferences } },
			{ new: true }
		).select('notificationDefaults');

		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		res.json({ message: 'Notification preferences updated', preferences: user.notificationDefaults });
	} catch (error) {
		console.error('Error updating notification preferences:', error);
		res.status(500).json({ message: 'Internal Server Error' });
	}
};
