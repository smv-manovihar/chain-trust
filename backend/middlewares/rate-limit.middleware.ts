import { rateLimit } from 'express-rate-limit';

/**
 * Stricter limiter for authentication attempts (Login)
 * Prevents brute-force attacks on user accounts.
 */
export const loginLimiter = rateLimit({
	windowMs: 15 * 60 * 1000, // 15 minutes
	max: 10, // 10 attempts per 15 minutes
	standardHeaders: true,
	legacyHeaders: false,
	message: { message: 'Too many login attempts. Please try again after 15 minutes.' },
});

/**
 * Caps guesses against one account, whatever IP they come from. Each purpose has
 * its own counter, so failed logins cannot also block a password reset.
 */
const accountLimiter = (field: 'email' | 'userId', max: number) => rateLimit({
	windowMs: 15 * 60 * 1000,
	max,
	standardHeaders: true,
	legacyHeaders: false,
	skipSuccessfulRequests: true,
	keyGenerator: (req) => String(req.body?.[field]).trim().toLowerCase(),
	skip: (req) => !req.body?.[field],
	message: { message: 'Too many attempts for this account. Please try again after 15 minutes.' },
});

// Above the per-IP limit, so one address cannot lock a victim out of logging in
export const loginAccountLimiter = accountLimiter('email', 30);
export const verifyEmailAccountLimiter = accountLimiter('email', 10);
export const setupAccountLimiter = accountLimiter('userId', 10);
export const resetPasswordAccountLimiter = accountLimiter('email', 10);

/** Endpoints that send mail to whatever address the caller gives. */
export const registerLimiter = rateLimit({
	windowMs: 60 * 60 * 1000,
	max: 10,
	standardHeaders: true,
	legacyHeaders: false,
	message: { message: 'Too many accounts created from this network. Please try again later.' },
});

export const changeEmailLimiter = rateLimit({
	windowMs: 10 * 60 * 1000,
	max: 5,
	standardHeaders: true,
	legacyHeaders: false,
	message: { message: 'Too many email requests. Please wait before trying again.' },
});

/**
 * Limiter for public verification scans
 * Prevents automated scraping of batch/unit data.
 */
export const verificationLimiter = rateLimit({
	windowMs: 60 * 60 * 1000, // 1 hour
	max: 60, // 60 scans per hour
	standardHeaders: true,
	legacyHeaders: false,
	message: { message: 'Too many verification attempts. Please try again after an hour.' },
});

/**
 * Limiter for email-related operations (verification, OTP resend)
 */
export const emailOpsLimiter = rateLimit({
	windowMs: 10 * 60 * 1000, // 10 minutes
	max: 5, // 5 attempts per 10 minutes
	standardHeaders: true,
	legacyHeaders: false,
	message: { message: 'Too many email requests. Please wait before trying again.' },
});
