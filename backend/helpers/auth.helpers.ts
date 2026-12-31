import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import User from '../models/user.model.js';
import RefreshToken, { IRefreshToken } from '../models/refresh-token.model.js';
import RevokedToken from '../models/revoked-token.model.js';
import {
	JWT_SECRET,
	JWT_ACCESS_EXPIRATION,
	SLIDING_WINDOW_MS,
	INACTIVITY_TIMEOUT_MS,
} from '../config/config.js';
import { Types } from 'mongoose';

/** cookie-parser turns "j:{...}" cookies into objects, which would act as query operators. */
const stringCookie = (req: Request, name: string): string | undefined => {
	const value = req.cookies?.[name];
	return typeof value === 'string' && value ? value : undefined;
};

export const extractToken = (req: Request): string | undefined => {
	const auth = req.headers.authorization;
	if (auth?.startsWith('Bearer ')) {
		return auth.slice(7).trim();
	}
	return stringCookie(req, 'accessToken');
};

export const extractRefreshToken = (req: Request): string | undefined => {
	const cookieToken = stringCookie(req, 'refreshToken');
	if (cookieToken) return cookieToken;
	// Never from the query string: request URLs are logged
	if (typeof req.body?.refreshToken === 'string') return req.body.refreshToken;

	const headerToken =
		req.headers['x-refresh-token'] || req.headers['x-refreshtoken'];
	if (typeof headerToken === 'string' && headerToken.trim()) {
		return headerToken.trim();
	}

	const authHeader = req.headers.authorization;
	if (authHeader?.startsWith('Refresh ')) {
		return authHeader.slice('Refresh '.length).trim();
	}

	return undefined;
};

export const DEVICE_COOKIE = 'deviceId';

const ROTATION_GRACE_MS = 60 * 1000;

/** Message of the error thrown when a session was revoked while it was being refreshed. */
export const SESSION_ENDED = 'Session is no longer active';

/**
 * Lax, not strict: the browser must send the session on a top-level navigation
 * from Google or an email link.
 */
export const sessionCookieOptions = () => ({
	httpOnly: true,
	secure: process.env.NODE_ENV === 'production',
	sameSite: 'lax' as const,
});

/** Matches the session holding this refresh token, or the one rotated out moments ago. */
export const bySessionToken = (token: string) => ({
	$or: [
		{ token },
		{ previousToken: token, previousTokenValidUntil: { $gt: new Date() } },
	],
});

const generateDeviceInfo = (req: Request) => {
	const userAgent = req.headers['user-agent'] || '';
	const ipAddress = req.ip || '';
	const deviceId = stringCookie(req, DEVICE_COOKIE) || randomUUID();

	return {
		userAgent,
		ipAddress,
		deviceId,
		deviceName: parseDeviceName(userAgent),
	};
};

const parseDeviceName = (userAgent: string): string => {
	if (userAgent.includes('iPhone')) return 'iPhone';
	if (userAgent.includes('iPad')) return 'iPad';
	if (userAgent.includes('Android')) return 'Android Device';
	if (userAgent.includes('Windows')) return 'Windows PC';
	if (userAgent.includes('Macintosh')) return 'Mac';
	if (userAgent.includes('Chrome')) return 'Chrome Browser';
	if (userAgent.includes('Safari')) return 'Safari Browser';
	if (userAgent.includes('Firefox')) return 'Firefox Browser';
	if (userAgent.includes('Edge')) return 'Edge Browser';
	return 'Unknown Device';
};

export const parseBrowserName = (userAgent: string): string | null => {
	// Edge and Opera also call themselves Chrome, and Chrome calls itself Safari
	if (/Edg(e|A|iOS)?\//.test(userAgent)) return 'Edge';
	if (/OPR\//.test(userAgent)) return 'Opera';
	if (/Firefox\/|FxiOS\//.test(userAgent)) return 'Firefox';
	if (/Chrome\/|CriOS\//.test(userAgent)) return 'Chrome';
	if (/Safari\//.test(userAgent)) return 'Safari';
	return null;
};

export interface TokenResult {
	accessToken: string;
	refreshToken: string;
	refreshTokenId: Types.ObjectId;
	expiresAt: Date;
	deviceId: string;
}

/**
 * Issues a token pair. Pass `rotate` to refresh that session in place; otherwise
 * the session for this device is created or replaced.
 */
export const generateAccessAndRefreshTokens = async (
	userId: Types.ObjectId | string,
	req: Request,
	rotate: { id: Types.ObjectId; token: string } | null = null,
): Promise<TokenResult> => {
	try {
		const user = await User.findById(userId);
		if (!user) {
			throw new Error('User not found');
		}

		// jwtid keeps tokens unique, so revoking one never revokes another
		const accessToken = jwt.sign(
			{ id: userId.toString(), role: user.role, type: 'access' },
			JWT_SECRET,
			{ expiresIn: JWT_ACCESS_EXPIRATION, jwtid: randomUUID() },
		);
		const expiresAt = new Date(Date.now() + SLIDING_WINDOW_MS);
		const refreshToken = jwt.sign(
			{
				id: userId.toString(),
				type: 'refresh',
				exp: Math.floor(expiresAt.getTime() / 1000),
			},
			JWT_SECRET,
			{ jwtid: randomUUID() },
		);

		const accessExpiry = new Date((jwt.decode(accessToken) as { exp: number }).exp * 1000);
		const issued = {
			accessTokens: { $each: [{ token: accessToken, expiresAt: accessExpiry }], $slice: -20 },
		};
		const session = { token: refreshToken, expiresAt, lastUsed: new Date() };

		let record: IRefreshToken | null;
		if (rotate) {
			const owned = { _id: rotate.id, userId, isActive: true };
			record = await RefreshToken.findOneAndUpdate(
				{ ...owned, token: rotate.token },
				{
					$set: { ...session, previousToken: rotate.token, previousTokenValidUntil: new Date(Date.now() + ROTATION_GRACE_MS) },
					$push: issued,
				},
				{ new: true },
			);
			// A parallel refresh got there first: hand out the token it created
			record ??= await RefreshToken.findOneAndUpdate(
				{ ...owned, previousToken: rotate.token, previousTokenValidUntil: { $gt: new Date() } },
				{ $set: { lastUsed: new Date() }, $push: issued },
				{ new: true },
			);
		} else {
			const deviceInfo = generateDeviceInfo(req);
			record = await RefreshToken.findOneAndUpdate(
				{ userId, 'deviceInfo.deviceId': deviceInfo.deviceId, isActive: true },
				{ $set: { ...session, deviceInfo, previousToken: null, previousTokenValidUntil: null }, $push: issued },
				{ upsert: true, new: true, setDefaultsOnInsert: true },
			);
		}
		if (!record) {
			throw new Error(SESSION_ENDED);
		}

		// Clean up expired tokens
		await RefreshToken.deleteMany({
			userId,
			expiresAt: { $lt: new Date() },
		});

		await User.findByIdAndUpdate(userId, { lastActivity: new Date() });

		return {
			accessToken,
			refreshToken: record.token,
			refreshTokenId: record._id,
			expiresAt: record.expiresAt,
			deviceId: record.deviceInfo.deviceId,
		};
	} catch (error: any) {
		if (error.message === SESSION_ENDED) throw error;
		throw new Error('Error generating tokens: ' + error.message);
	}
};

/**
 * Ends the matching sessions: their refresh tokens stop working and every access
 * token still live is added to the revocation list.
 */
export const revokeSessions = async (filter: Record<string, unknown>): Promise<number> => {
	const ids = (await RefreshToken.find(filter).select('_id')).map(record => record._id);
	if (ids.length === 0) return 0;

	await RefreshToken.updateMany({ _id: { $in: ids } }, { isActive: false });

	const records = await RefreshToken.find({ _id: { $in: ids } }).select('accessTokens');
	const now = new Date();
	const live = records
		.flatMap(record => record.accessTokens ?? [])
		.filter(issued => issued.expiresAt > now)
		.map(issued => ({ token: issued.token, expiresAt: issued.expiresAt }));
	if (live.length > 0) {
		await RevokedToken.insertMany(live);
	}
	return ids.length;
};

export const attachTokens = (tokens: TokenResult, res: Response) => {
	const { accessToken, refreshToken, deviceId } = tokens;
	const cookieOptions = sessionCookieOptions();

	res.cookie('accessToken', accessToken, {
		...cookieOptions,
		maxAge: 15 * 60 * 1000,
	});

	res.cookie('refreshToken', refreshToken, {
		...cookieOptions,
		maxAge: INACTIVITY_TIMEOUT_MS,
	});

	res.cookie(DEVICE_COOKIE, deviceId, {
		...cookieOptions,
		maxAge: 365 * 24 * 60 * 60 * 1000,
	});

	res.setHeader('Authorization', `Bearer ${accessToken}`);
};
