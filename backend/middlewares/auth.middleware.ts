import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/user.model.js';
import RevokedToken from '../models/revoked-token.model.js';
import { JWT_SECRET, INTERNAL_API_KEY } from '../config/config.js';
import { extractToken, sessionCookieOptions } from '../helpers/auth.helpers.js';

/** Verifies signature, expiry and type. Refresh tokens are not accepted. */
const verifyAccessToken = (token: string): { id: string } => {
	const decoded = jwt.verify(token, JWT_SECRET) as { id: string; type?: string };
	if (decoded.type !== 'access') {
		throw new jwt.JsonWebTokenError('Not an access token');
	}
	return decoded;
};

export const authenticateJWT = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
	try {
		const token = extractToken(req);

		if (!token) {
			res.status(401).json({
				code: 'NO_TOKEN',
				message: 'Access token required',
			});
			return;
		}

		// Blacklist check (FIX-005)
		const isRevoked = await RevokedToken.findOne({ token });
		if (isRevoked) {
			res.status(401).json({
				code: 'TOKEN_REVOKED',
				message: 'This session has been revoked. Please login again.',
			});
			return;
		}

		const decoded = verifyAccessToken(token);
		const user = await User.findById(decoded.id).select('-password');

		if (!user || !user.isActive) {
			res.status(401).json({
				code: 'USER_NOT_FOUND',
				message: 'User not found or inactive',
			});
			return;
		}

		(req as any).user = user;
		(req as any).userId = user._id.toString();
		next();
	} catch (error: any) {
		res.clearCookie('accessToken', sessionCookieOptions());

		if (error.name === 'TokenExpiredError') {
			res.status(401).json({
				code: 'TOKEN_EXPIRED',
				message: 'Access token expired',
				expired: true,
			});
			return;
		}

		if (error.name === 'JsonWebTokenError') {
			res.status(401).json({
				code: 'INVALID_TOKEN',
				message: 'Invalid access token',
			});
			return;
		}

		res.status(401).json({
			code: 'AUTH_FAILED',
			message: 'Authentication failed',
		});
	}
};

export const authenticateJWTOptional = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
	try {
		const token = extractToken(req);

		if (token && !(await RevokedToken.findOne({ token }))) {
			const decoded = verifyAccessToken(token);
			const user = await User.findById(decoded.id).select('-password');

			if (user && user.isActive) {
				(req as any).user = user;
				(req as any).userId = user._id.toString();
			}
		}

		next();
	} catch (_error) {
		next();
	}
};

export const authenticateOrInternal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
	const internalSecret = req.headers['x-internal-secret'];
	if (internalSecret && internalSecret === INTERNAL_API_KEY) {
		next();
		return;
	}
	// Fall back to regular JWT authentication
	await authenticateJWT(req, res, next);
};

/** Blocks changes until the account's email address is verified. Reading stays open. */
export const requireVerifiedEmail = (req: Request, res: Response, next: NextFunction): void => {
	const user = (req as any).user;
	// No user means an internal service call, which has its own check
	if (!user || req.method === 'GET' || user.isEmailVerified) {
		next();
		return;
	}
	res.status(403).json({
		code: 'EMAIL_NOT_VERIFIED',
		message: 'Verify your email address to do this.',
	});
};

export const checkRole = (roles: string[]) => {
	return (req: Request, res: Response, next: NextFunction): void => {
		const user = (req as any).user;
		if (!user) {
			res.status(401).json({ 
				code: 'UNAUTHORIZED',
				message: 'User authentication required' 
			});
			return;
		}
		
		if (!roles.includes(user.role)) {
			res.status(403).json({ 
				code: 'FORBIDDEN',
				message: 'Insufficient permissions for this action' 
			});
			return;
		}
		
		next();
	};
};
