import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { hash, compare } from 'bcrypt';
import { isValidObjectId } from 'mongoose';
import User, { IUser } from '../models/user.model.js';
import Company from '../models/company.model.js';
import RefreshToken from '../models/refresh-token.model.js';
import RevokedToken from '../models/revoked-token.model.js';
import {
	FRONTEND_URL,
	JWT_SECRET,
	OTP_EXPIRY_MINUTES,
	VERIFICATION_TOKEN_EXPIRY_HOURS,
} from '../config/config.js';
import {
	generateAccessAndRefreshTokens,
	attachTokens,
	extractRefreshToken,
	revokeSessions,
	bySessionToken,
	sessionCookieOptions,
	SESSION_ENDED,
	parseBrowserName,
} from '../helpers/auth.helpers.js';
import { getUserByEmail } from '../utils/user.utils.js';
import {
	generateOTP,
	generateVerificationToken,
	sendEmailVerification,
	sendPasswordResetOTP,
} from '../utils/email.utils.js';

import { OAuth2Client } from 'google-auth-library';
import { randomBytes, timingSafeEqual } from 'crypto';
import { deleteUserData } from '../services/account.service.js';
import { dashboardPath } from '../utils/user.utils.js';
import { safeReturnPath } from '../utils/return-path.util.js';
import { claimCompanyDomain, findCompanyOf, isDomainTaken, isWebsite } from '../services/company.service.js';

interface GoogleUserInfo {
	email: string;
	name?: string;
	picture?: string;
	sub: string;
	email_verified?: boolean;
}

interface PublicUser {
	id: string;
	email: string;
	name: string;
	role: string;
	hasPassword: boolean;
	lastActivity: Date;
	isEmailVerified: boolean;
	mustChangePassword: boolean;
	isApprovedByAdmin: boolean;
	avatar: string | null;
	provider?: string;
	providerId?: string | null;
	phoneNumber?: string;
	address?: string;
	city?: string;
	postalCode?: string;
	country?: string;
}

const publicUser = (u: IUser): PublicUser => ({
	id: u._id.toString(),
	email: u.email,
	name: u.name,
	role: u.role,
	hasPassword: !!u.password,
	lastActivity: u.lastActivity,
	isEmailVerified: u.isEmailVerified,
	mustChangePassword: u.mustChangePassword,
	isApprovedByAdmin: u.isApprovedByAdmin,
	avatar: u.avatar,
	provider: u.provider,
	providerId: u.providerId,
	phoneNumber: u.phoneNumber,
	address: u.address,
	city: u.city,
	postalCode: u.postalCode,
	country: u.country,
});

/** What a signed-in user sees of their own account, with their company if they have one. */
export const ownAccount = async (u: IUser) => {
	const company = u.role === 'customer' ? null : await findCompanyOf(u);
	return {
		...publicUser(u),
		...(company && {
			companyName: company.name,
			website: company.website ?? '',
			isCompanyAdmin: company.adminId.equals(u._id),
		}),
	};
};

// Google OAuth (server-side redirect flow)
const sameValue = (a: unknown, b: unknown): boolean =>
	typeof a === 'string' && typeof b === 'string' && a.length > 0 &&
	a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const googleAuth = async (req: Request, res: Response): Promise<void> => {
	try {
		const { returnTo } = req.query;
		const oauth2Client = new OAuth2Client(
			process.env.GOOGLE_CLIENT_ID,
			process.env.GOOGLE_CLIENT_SECRET,
			process.env.GOOGLE_CALLBACK_URL,
		);

		const scopes = [
			'https://www.googleapis.com/auth/userinfo.profile',
			'https://www.googleapis.com/auth/userinfo.email',
		];

		const state = randomBytes(16).toString('hex');
		res.cookie('oauthState', state, { ...sessionCookieOptions(), maxAge: 10 * 60 * 1000 });

		const returnPath = safeReturnPath(returnTo);
		if (returnPath) {
			res.cookie('oauthReturnTo', returnPath, { ...sessionCookieOptions(), maxAge: 10 * 60 * 1000 });
		} else {
			res.clearCookie('oauthReturnTo', sessionCookieOptions());
		}

		const url = oauth2Client.generateAuthUrl({
			access_type: 'offline',
			scope: scopes,
			prompt: 'consent',
			state,
		});

		res.redirect(url);
	} catch (err) {
		console.error('Google auth error:', err);
		res.redirect(`${FRONTEND_URL}/login?error=google_auth_failed`);
	}
};

export const googleCallback = async (req: Request, res: Response): Promise<void> => {
	const { code, state } = req.query;

	const expectedState = req.cookies?.oauthState;
	const returnPath = safeReturnPath(req.cookies?.oauthReturnTo);
	res.clearCookie('oauthState', sessionCookieOptions());
	res.clearCookie('oauthReturnTo', sessionCookieOptions());

	if (!sameValue(state, expectedState)) {
		res.redirect(`${FRONTEND_URL}/login?error=invalid_state`);
		return;
	}

	if (!code) {
		res.redirect(`${FRONTEND_URL}/login?error=no_code`);
		return;
	}

	try {
		const oauth2Client = new OAuth2Client(
			process.env.GOOGLE_CLIENT_ID,
			process.env.GOOGLE_CLIENT_SECRET,
			process.env.GOOGLE_CALLBACK_URL,
		);

		const { tokens } = await oauth2Client.getToken({ code: code as string });

		const userInfoRes = await fetch(
			'https://www.googleapis.com/oauth2/v3/userinfo',
			{
				headers: { Authorization: `Bearer ${tokens.access_token}` },
			},
		);

		if (!userInfoRes.ok) {
			throw new Error('Failed to fetch user info');
		}

		const userInfo = (await userInfoRes.json()) as GoogleUserInfo;

		if (!userInfo.email) {
			throw new Error('No email provided by Google');
		}

		// Linking by email is only safe when Google has proved the address
		if (userInfo.email_verified !== true) {
			res.redirect(`${FRONTEND_URL}/login?error=email_not_verified`);
			return;
		}

		let user = await User.findOne({ email: userInfo.email.toLowerCase() });

		const avatar = userInfo.picture?.replace(/=s\d+(-c)?$/, '=s512-c') ?? null;

		if (user) {
			if (!user.isActive) {
				res.redirect(`${FRONTEND_URL}/login?error=account_deactivated`);
				return;
			}

			// Nobody ever proved they own this address, or an admin chose the password
			// for them, so whoever knows it may not be the person now signing in
			if (!user.isEmailVerified || user.mustChangePassword) {
				await revokeSessions({ userId: user._id });
				user.password = null;
				user.mustChangePassword = false;
				user.isEmailVerified = true;
				user.emailVerificationToken = null;
				user.emailVerificationExpiresAt = null;
				user.emailVerificationOtp = null;
				user.emailVerificationOtpExpiresAt = null;
				user.resetPasswordToken = null;
				user.resetPasswordExpiresAt = null;
				user.resetPasswordOtp = null;
				user.resetPasswordOtpExpiresAt = null;
			}

			// Keep what the user chose; only fill gaps
			user.avatar ||= avatar;
			user.name ||= userInfo.name || 'User';

			if (user.provider !== 'google') {
				user.provider = 'google';
				user.providerId = userInfo.sub;
			}

			const newlyVerified = user.isModified('isEmailVerified');
			await user.save();
			if (newlyVerified) await claimCompanyDomain(user);
		} else {
			user = new User({
				email: userInfo.email.toLowerCase(),
				name: userInfo.name || 'User',
				role: 'customer',
				provider: 'google',
				providerId: userInfo.sub,
				avatar,
				isEmailVerified: true,
				isActive: true,
				isApprovedByAdmin: true, // Social login is auto-approved for lower friction
			});

			await user.save();
		}

		attachTokens(await generateAccessAndRefreshTokens(user._id, req), res);

		const redirectPath = returnPath || dashboardPath(user.role);
		res.redirect(`${FRONTEND_URL}${redirectPath}`);
	} catch (err) {
		console.error('Google callback error:', err);
		res.redirect(`${FRONTEND_URL}/login?error=callback_failed`);
	}
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DUMMY_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.Vhq1Fz7m0G3kP9gF0v3b0yQm1p2e';

export const loginUser = async (req: Request, res: Response): Promise<void> => {
	const { email, password } = req.body;

	if (!email || !password) {
		res.status(400).json({ message: 'Email and password are required' });
		return;
	}

	try {
		const user = await getUserByEmail(email);
		// One answer for unknown email, wrong password and Google-only accounts,
		// so the response does not reveal which emails are registered
		// Compare even without a match, so response time does not reveal it either
		const passwordMatches = await compare(password, user?.password || DUMMY_HASH);
		if (!user?.password || !passwordMatches) {
			res.status(401).json({ message: 'Invalid email or password. If you signed up with Google, use Continue with Google.' });
			return;
		}

		if (!user.isActive) {
			res.status(403).json({ message: 'Account is deactivated' });
			return;
		}

		const tokens = await generateAccessAndRefreshTokens(user._id, req);
		const { accessToken, refreshToken, expiresAt } = tokens;
		attachTokens(tokens, res);

		res.json({
			message: 'Login successful',
			user: await ownAccount(user),
			accessToken,
			refreshToken,
			sessionExpiresAt: expiresAt,
			redirectUrl: dashboardPath(user.role),
		});
	} catch (err) {
		console.error('Login error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

export const registerUser = async (req: Request, res: Response): Promise<void> => {
	const { email, password, name, role, phoneNumber, address, city, postalCode, country, companyName, website, industry_registration } = req.body;

	if (!email || !password || !name) {
		res.status(400).json({ message: 'Email, password, and name are required' });
		return;
	}

	if (!EMAIL_REGEX.test(email)) {
		res.status(400).json({ message: 'Invalid email format' });
		return;
	}

	if (password.length < 8) {
		res.status(400).json({ message: 'Password must be at least 8 characters long' });
		return;
	}

	const validRoles = ['customer', 'manufacturer'];
	if (role && !validRoles.includes(role)) {
		res.status(400).json({ message: 'Invalid role' });
		return;
	}

	try {
		const exists = await User.findOne({ email: email.toLowerCase() });

		if (exists) {
			res.status(400).json({ message: 'Email already exists' });
			return;
		}

		if (role === 'manufacturer' && (await isDomainTaken(email))) {
			res.status(400).json({ message: 'A company account already exists for this email domain. Ask its admin to invite you.' });
			return;
		}

		const hashed = await hash(password, 10);

		const verificationToken = generateVerificationToken();
		const verificationOtp = generateOTP();
		const otpExpiry = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
		const tokenExpiry = new Date(
			Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000,
		);

		const newUser = new User({
			email: email.toLowerCase(),
			password: hashed,
			name,
			role: role || 'customer',
			
			// Profile fields
			phoneNumber,
			address,
			city,
			postalCode,
			country,

			emailVerificationToken: verificationToken,
			emailVerificationExpiresAt: tokenExpiry,
			emailVerificationOtp: verificationOtp,
			emailVerificationOtpExpiresAt: otpExpiry,
			
			// Auto-approve for Demo mode (Reliability FIX-008)
			isApprovedByAdmin: process.env.AUTO_APPROVE_USERS === 'true',
		});

		await newUser.save();

		if (role === 'manufacturer') {
			const newCompany = new Company({
				name: companyName || email.split('@')[1],
				website: isWebsite(website) ? website : undefined,
				domain: String(newUser._id), // Claims the mail domain once the address is verified
				industryRegistration: industry_registration,
				adminId: newUser._id,
			});
			try {
				await newCompany.save();
			} catch (companyError) {
				await User.findByIdAndDelete(newUser._id);
				throw companyError;
			}
			
			newUser.companyId = newCompany._id;
			await newUser.save();
		}

		const emailSent = await sendEmailVerification(
			newUser.email,
			verificationOtp,
			verificationToken,
			newUser.name,
		);

		const tokens = await generateAccessAndRefreshTokens(newUser._id, req);
		const { accessToken, refreshToken, expiresAt } = tokens;
		attachTokens(tokens, res);

		res.status(201).json({
			message: 'Registration successful. Please check your email for verification.',
			user: await ownAccount(newUser),
			accessToken,
			refreshToken,
			sessionExpiresAt: expiresAt,
			emailVerification: {
				emailSent,
				message: 'Verification email sent with both OTP and link methods.',
			},
			redirectUrl: dashboardPath(newUser.role),
		});
	} catch (err) {
		console.error('Registration error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

export const refreshAccessToken = async (req: Request, res: Response): Promise<void> => {
	const incomingRefreshToken = extractRefreshToken(req);

	if (!incomingRefreshToken) {
		res.status(401).json({
			code: 'NO_REFRESH_TOKEN',
			message: 'Refresh token not found',
		});
		return;
	}

	try {
		const refreshTokenRecord = await RefreshToken.findOne({
			...bySessionToken(incomingRefreshToken),
			isActive: true,
			expiresAt: { $gt: new Date() },
		}).populate('userId');

		if (!refreshTokenRecord) {
			res.status(401).json({
				code: 'INVALID_REFRESH_TOKEN',
				message: 'Invalid or expired refresh token',
			});
			return;
		}

		const decodedToken = jwt.verify(incomingRefreshToken, JWT_SECRET) as { id: string; type?: string };

		if (decodedToken.type !== 'refresh') {
			res.status(401).json({
				code: 'INVALID_REFRESH_TOKEN',
				message: 'Invalid or expired refresh token',
			});
			return;
		}

		if (decodedToken.id !== (refreshTokenRecord.userId as any)?._id.toString()) {
			res.status(401).json({
				code: 'TOKEN_MISMATCH',
				message: 'Token user mismatch',
			});
			return;
		}

		const populatedUser = refreshTokenRecord.userId as any as IUser;
		if (!populatedUser.isActive) {
			res.status(401).json({
				code: 'USER_INACTIVE',
				message: 'User account is deactivated',
			});
			return;
		}

		const tokens = await generateAccessAndRefreshTokens(
			populatedUser._id,
			req,
			{ id: refreshTokenRecord._id, token: incomingRefreshToken },
		);
		const { accessToken, refreshToken, expiresAt } = tokens;
		attachTokens(tokens, res);

		res.json({
			message: 'Access token refreshed',
			accessToken,
			refreshToken,
			sessionExpiresAt: expiresAt,
			user: await ownAccount(populatedUser),
		});
	} catch (error: any) {
		console.error('Refresh token error:', error);

		// A database problem says nothing about the session, so it must not end it
		if (!(error instanceof jwt.JsonWebTokenError) && error?.message !== SESSION_ENDED) {
			res.status(500).json({ message: 'Server error' });
			return;
		}

		res.clearCookie('refreshToken', sessionCookieOptions());

		res.status(401).json({
			code: 'REFRESH_TOKEN_EXPIRED',
			message: 'Invalid or expired refresh token',
		});
	}
};

import { extractToken } from '../helpers/auth.helpers.js';

export const verifyUser = async (req: Request, res: Response): Promise<void> => {
	try {
		res.json({
			message: 'User verified',
			user: await ownAccount((req as any).user),
			accessToken: extractToken(req),
		});
	} catch (err) {
		console.error('Verify user error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * Public: an expired access token must not leave the session alive or the
 * cookies in place. Holding a token is enough to revoke it.
 */
export const logoutUser = async (req: Request, res: Response): Promise<void> => {
	try {
		const refreshToken = extractRefreshToken(req);
		if (refreshToken) {
			await revokeSessions(bySessionToken(refreshToken));
		}

		const accessToken = extractToken(req);
		if (accessToken) {
			let expiresAt: Date | null = null;
			try {
				const decoded = jwt.verify(accessToken, JWT_SECRET) as { exp: number };
				expiresAt = new Date(decoded.exp * 1000);
			} catch {
				// Expired or forged: nothing left to revoke
			}
			if (expiresAt) {
				await revokeSessions({ 'accessTokens.token': accessToken });
				await RevokedToken.create({ token: accessToken, expiresAt });
			}
		}

		res.clearCookie('accessToken', sessionCookieOptions());
		res.clearCookie('refreshToken', sessionCookieOptions());
		res.setHeader('Authorization', '');

		res.json({ message: 'Logout successful' });
	} catch (err) {
		console.error('Logout error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

export const getUserDevices = async (req: Request, res: Response): Promise<void> => {
	try {
		const devices = await RefreshToken.find({
			userId: (req as any).user.id,
			isActive: true,
			expiresAt: { $gt: new Date() },
		})
			.select('deviceInfo lastUsed expiresAt createdAt accessTokens.token')
			.sort({ lastUsed: -1 });
		const accessToken = extractToken(req);

		res.json({
			devices: devices.map((device) => ({
				id: device._id,
				deviceName: device.deviceInfo.deviceName,
				browser: parseBrowserName(device.deviceInfo.userAgent),
				userAgent: device.deviceInfo.userAgent,
				ipAddress: device.deviceInfo.ipAddress,
				isCurrent: device.accessTokens.some(issued => issued.token === accessToken),
				lastUsed: device.lastUsed,
				expiresAt: device.expiresAt,
				createdAt: device.createdAt,
			})),
		});
	} catch (error) {
		console.error('Get devices error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const logoutDevice = async (req: Request, res: Response): Promise<void> => {
	const { deviceId } = req.params;

	if (!isValidObjectId(deviceId)) {
		res.status(404).json({ message: 'Device not found' });
		return;
	}

	try {
		const revoked = await revokeSessions({
			_id: deviceId,
			userId: (req as any).user.id,
		});

		if (!revoked) {
			res.status(404).json({ message: 'Device not found' });
			return;
		}

		res.json({ message: 'Device logged out successfully' });
	} catch (error) {
		console.error('Logout device error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const logoutAllDevices = async (req: Request, res: Response): Promise<void> => {
	try {
		await revokeSessions({ userId: (req as any).user.id });
		const accessToken = extractToken(req);
		if (accessToken) {
			const decoded = jwt.decode(accessToken) as { exp: number };
			await RevokedToken.create({ token: accessToken, expiresAt: new Date(decoded.exp * 1000) });
		}

		res.clearCookie('accessToken', sessionCookieOptions());
		res.clearCookie('refreshToken', sessionCookieOptions());

		res.json({ message: 'All devices logged out successfully' });
	} catch (error) {
		console.error('Logout all devices error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

// Email verification
const INVALID_CODE_MESSAGE = 'Invalid or expired code. Request a new one.';

export const verifyEmailWithOTP = async (req: Request, res: Response): Promise<void> => {
	const { email, otp } = req.body;

	if (!email || !otp) {
		res.status(400).json({ message: 'Email and OTP are required' });
		return;
	}

	try {
		const user = await User.findOne({ email: email.toLowerCase() });

		if (!user || user.isEmailVerified || !user.emailVerificationOtp || !user.emailVerificationOtpExpiresAt) {
			res.status(400).json({ message: INVALID_CODE_MESSAGE });
			return;
		}

		if (new Date() > user.emailVerificationOtpExpiresAt || user.emailVerificationOtp !== otp) {
			res.status(400).json({ message: INVALID_CODE_MESSAGE });
			return;
		}

		user.isEmailVerified = true;
		user.emailVerificationOtp = null;
		user.emailVerificationOtpExpiresAt = null;
		user.emailVerificationToken = null;
		user.emailVerificationExpiresAt = null;

		await user.save();
		await claimCompanyDomain(user);

		// Refresh tokens to update session with verified status
		const tokens = await generateAccessAndRefreshTokens(user._id, req);
		const { accessToken } = tokens;
		attachTokens(tokens, res);

		res.json({
			message: 'Email verified successfully',
			user: await ownAccount(user),
			accessToken,
		});
	} catch (error) {
		console.error('Email verification OTP error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const verifyEmailWithToken = async (req: Request, res: Response): Promise<void> => {
	const { token } = req.params;

	if (!token) {
		res.status(400).json({ message: 'Verification token is required' });
		return;
	}

	try {
		const user = await User.findOne({
			emailVerificationToken: token,
			emailVerificationExpiresAt: { $gt: new Date() },
		});

		if (!user) {
			res.status(400).json({ message: 'Invalid or expired verification token' });
			return;
		}

		if (user.isEmailVerified) {
			res.status(400).json({ message: 'Email is already verified' });
			return;
		}

		user.isEmailVerified = true;
		user.emailVerificationOtp = null;
		user.emailVerificationOtpExpiresAt = null;
		user.emailVerificationToken = null;
		user.emailVerificationExpiresAt = null;

		await user.save();
		await claimCompanyDomain(user);

		// Refresh tokens to update session with verified status
		const tokens = await generateAccessAndRefreshTokens(user._id, req);
		const { accessToken } = tokens;
		attachTokens(tokens, res);

		res.json({
			message: 'Email verified successfully',
			user: await ownAccount(user),
			accessToken,
		});
	} catch (error) {
		console.error('Email verification token error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const resendVerificationEmail = async (req: Request, res: Response): Promise<void> => {
	const { email } = req.body;

	if (!email) {
		res.status(400).json({ message: 'Email is required' });
		return;
	}

	try {
		const user = await User.findOne({ email: email.toLowerCase() });
		// Same answer whether or not the address is registered
		const answer = {
			message: 'If that address has an unverified account, a new code has been sent.',
			emailVerification: { emailSent: true },
		};

		if (!user || user.isEmailVerified) {
			res.json(answer);
			return;
		}

		const newOtp = generateOTP();
		const newToken = generateVerificationToken();
		const otpExpiry = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
		const tokenExpiry = new Date(
			Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000,
		);

		user.emailVerificationOtp = newOtp;
		user.emailVerificationOtpExpiresAt = otpExpiry;
		user.emailVerificationToken = newToken;
		user.emailVerificationExpiresAt = tokenExpiry;

		await user.save();

		// Not awaited, so response time is the same for unknown addresses
		void sendEmailVerification(user.email, newOtp, newToken, user.name);

		res.json(answer);
	} catch (error) {
		console.error('Resend verification email error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const setupAccount = async (req: Request, res: Response): Promise<void> => {
	const { userId, companyId, otp, password, name, phoneNumber, address, city, postalCode, country } = req.body;

	if ([userId, companyId, otp, password].some(value => typeof value !== 'string' || !value)) {
		res.status(400).json({ message: 'Missing required fields' });
		return;
	}

	if (password.length < 8) {
		res.status(400).json({ message: 'Password must be at least 8 characters long' });
		return;
	}

	try {
		const user = isValidObjectId(userId) ? await User.findById(userId) : null;

		// Verify OTP (using emailVerificationOtp fields reusing them for invite)
		if (
			!user?.isActive ||
			user.companyId?.toString() !== companyId ||
			!user.emailVerificationOtp ||
			user.emailVerificationOtp !== otp ||
			(user.emailVerificationOtpExpiresAt && new Date() > user.emailVerificationOtpExpiresAt)
		) {
			res.status(400).json({ message: INVALID_CODE_MESSAGE });
			return;
		}

		const hashedPassword = await hash(password, 10);

		user.password = hashedPassword;
		user.name = name || user.name;
		user.phoneNumber = phoneNumber;
		user.address = address;
		user.city = city;
		user.postalCode = postalCode;
		user.country = country;
		
		user.mustChangePassword = false;
		user.isEmailVerified = true;
		user.isInvited = false; // no longer just "invited"
		user.emailVerificationOtp = null;
		user.emailVerificationOtpExpiresAt = null;
		user.invitationToken = null;
		
		await user.save();
		await claimCompanyDomain(user);
		await revokeSessions({ userId: user._id });

		// Auto login
		const tokens = await generateAccessAndRefreshTokens(user._id, req);
		const { accessToken, refreshToken, expiresAt } = tokens;
		attachTokens(tokens, res);

		res.json({
			message: 'Account setup successful',
			user: await ownAccount(user),
			accessToken,
			refreshToken,
			sessionExpiresAt: expiresAt,
		});

	} catch (error) {
		console.error('Setup account error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const updateProfile = async (req: Request, res: Response): Promise<void> => {
	const { phoneNumber, address, city, postalCode, country } = req.body;
	const userId = (req as any).user.id;

	try {
		const user = await User.findById(userId);
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		if (phoneNumber !== undefined) user.phoneNumber = phoneNumber;
		if (address !== undefined) user.address = address;
		if (city !== undefined) user.city = city;
		if (postalCode !== undefined) user.postalCode = postalCode;
		if (country !== undefined) user.country = country;

		await user.save();

		res.json({
			message: 'Profile updated successfully',
			user: await ownAccount(user),
		});
	} catch (error) {
		console.error('Update profile error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const changePassword = async (req: Request, res: Response): Promise<void> => {
	const { currentPassword, newPassword } = req.body;
	const userId = (req as any).user.id;

	if (!newPassword || newPassword.length < 8) {
		res.status(400).json({ message: 'New password must be at least 8 characters long' });
		return;
	}

	try {
		const user = await User.findById(userId);
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		if (!user.password) {
			res.status(400).json({ message: 'User has no password set (OAuth user)' });
			return;
		}

		const ok = await compare(currentPassword, user.password);
		if (!ok) {
			res.status(401).json({ message: 'Incorrect current password' });
			return;
		}

		const hashed = await hash(newPassword, 10);
		user.password = hashed;
		user.mustChangePassword = false; // Clear the flag
		
		await user.save();

		res.json({ message: 'Password changed successfully' });
	} catch (error) {
		console.error('Change password error:', error);
		res.status(500).json({ message: 'Server error' });
	}
};

export const deleteAccount = async (req: Request, res: Response): Promise<void> => {
	const userId = (req as any).user.id;

	try {
		const currentUser = await User.findById(userId);
		if (!currentUser) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		// Check if user is a company admin
		const company = await Company.findOne({ adminId: userId });

		// The requester is always included, even without a companyId
		const userIds = [currentUser._id];
		if (company) {
			// CASCADE DELETE: ADMIN is deleting. Wipe the entire company.
			const companyUsers = await User.find({ companyId: company._id, _id: { $ne: currentUser._id } });
			userIds.push(...companyUsers.map(u => u._id));
		}

		for (const id of userIds) {
			await deleteUserData(id);
		}
		await User.deleteMany({ _id: { $in: userIds } });
		if (company) {
			await Company.findByIdAndDelete(company._id);
		}

		// Clear cookies for the requester
		res.clearCookie('accessToken', sessionCookieOptions());
		res.clearCookie('refreshToken', sessionCookieOptions());

		res.json({ message: 'Account and associated data deleted successfully' });
	} catch (error) {
		console.error('Delete account error:', error);
		res.status(500).json({ message: 'Server error during account deletion' });
	}
};

/**
 * Change email for unverified user and restart verification process.
 */
export const changeEmail = async (req: Request, res: Response): Promise<void> => {
	const userId = (req as any).user.id;
	const { newEmail } = req.body;

	if (!newEmail) {
		res.status(400).json({ message: 'New email is required' });
		return;
	}

	if (!EMAIL_REGEX.test(newEmail)) {
		res.status(400).json({ message: 'Invalid email format' });
		return;
	}

	try {
		const user = await User.findById(userId);
		if (!user) {
			res.status(404).json({ message: 'User not found' });
			return;
		}

		if (user.isEmailVerified) {
			res.status(400).json({ message: 'Email is already verified. Use account settings to change it.' });
			return;
		}

		const exists = await User.findOne({ email: newEmail.toLowerCase() });
		if (exists && exists._id.toString() !== user._id.toString()) {
			res.status(400).json({ message: 'New email already in use' });
			return;
		}

		// Update email and generate new verification data
		user.email = newEmail.toLowerCase();
		
		const verificationToken = generateVerificationToken();
		const verificationOtp = generateOTP();
		const otpExpiry = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
		const tokenExpiry = new Date(
			Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000,
		);

		user.emailVerificationToken = verificationToken;
		user.emailVerificationExpiresAt = tokenExpiry;
		user.emailVerificationOtp = verificationOtp;
		user.emailVerificationOtpExpiresAt = otpExpiry;

		await user.save();

		await sendEmailVerification(
			user.email,
			verificationOtp,
			verificationToken,
			user.name,
		);

		res.json({ 
			message: 'Email updated. A new verification code has been sent.', 
			email: user.email 
		});
	} catch (err) {
		console.error('Change email error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

// ─── Forgot / Reset Password ──────────────────────────────────────────────────

export const requestPasswordReset = async (req: Request, res: Response): Promise<void> => {
	const { email } = req.body;

	if (!email) {
		res.status(400).json({ message: 'Email is required' });
		return;
	}

	// Generic success response — always returned to prevent email enumeration
	const genericSuccess = { message: 'If that email is registered, a reset code has been sent.' };

	try {
		const user = await User.findOne({ email: (email as string).toLowerCase() });

		// Unknown and Google-only accounts get the same answer as everyone else
		if (!user?.password) {
			res.json(genericSuccess);
			return;
		}

		const otp = generateOTP();
		const otpExpiry = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

		user.resetPasswordOtp = otp;
		user.resetPasswordOtpExpiresAt = otpExpiry;
		// Clear any stale token-based reset fields
		user.resetPasswordToken = null;
		user.resetPasswordExpiresAt = null;

		await user.save();

		void sendPasswordResetOTP(user.email, otp, user.name);

		res.json(genericSuccess);
	} catch (err) {
		console.error('Request password reset error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
	const { email, otp, newPassword } = req.body;

	if (!email || !otp || !newPassword) {
		res.status(400).json({ message: 'Email, OTP, and new password are required' });
		return;
	}

	if (newPassword.length < 8) {
		res.status(400).json({ message: 'New password must be at least 8 characters long' });
		return;
	}

	try {
		const user = await User.findOne({ email: (email as string).toLowerCase() });

		if (!user?.resetPasswordOtp || !user.resetPasswordOtpExpiresAt) {
			res.status(400).json({ message: 'Invalid or expired reset code' });
			return;
		}

		if (new Date() > user.resetPasswordOtpExpiresAt) {
			// Clean up expired OTP
			user.resetPasswordOtp = null;
			user.resetPasswordOtpExpiresAt = null;
			await user.save();
			res.status(400).json({ message: 'Invalid or expired reset code' });
			return;
		}

		if (user.resetPasswordOtp !== otp) {
			res.status(400).json({ message: 'Invalid or expired reset code' });
			return;
		}

		const hashed = await hash(newPassword, 10);

		user.password = hashed;
		user.mustChangePassword = false;
		// Wipe all reset fields
		user.resetPasswordOtp = null;
		user.resetPasswordOtpExpiresAt = null;
		user.resetPasswordToken = null;
		user.resetPasswordExpiresAt = null;

		await user.save();

		// Invalidate all existing sessions for security
		await revokeSessions({ userId: user._id });

		res.json({ message: 'Password reset successfully. Please log in with your new password.' });
	} catch (err) {
		console.error('Reset password error:', err);
		res.status(500).json({ message: 'Server error' });
	}
};
