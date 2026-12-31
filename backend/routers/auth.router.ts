import { type Router as RouterType, Router } from 'express';
import {
	loginUser,
	registerUser,
	verifyUser,
	logoutUser,
	refreshAccessToken,
	getUserDevices,
	logoutDevice,
	logoutAllDevices,
	verifyEmailWithOTP,
	verifyEmailWithToken,
	resendVerificationEmail,
	googleAuth,
	googleCallback,
	setupAccount,
	deleteAccount,
	changeEmail,
	requestPasswordReset,
	resetPassword,
} from '../controllers/auth.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { trackUserActivity } from '../middlewares/activity.middleware.js';
import {
	loginLimiter,
	emailOpsLimiter,
	registerLimiter,
	changeEmailLimiter,
	loginAccountLimiter,
	verifyEmailAccountLimiter,
	setupAccountLimiter,
	resetPasswordAccountLimiter,
} from '../middlewares/rate-limit.middleware.js';

const router: RouterType = Router();

// Public routes
router.post('/login', loginLimiter, loginAccountLimiter, loginUser);
router.post('/register', registerLimiter, registerUser);
router.post('/setup-account', emailOpsLimiter, setupAccountLimiter, setupAccount);
router.post('/refresh', refreshAccessToken);
router.post('/logout', logoutUser);

// Google OAuth
router.get('/google', googleAuth);
router.get('/google/callback', googleCallback);

// Email verification routes (public)
router.post('/verify-email/otp', emailOpsLimiter, verifyEmailAccountLimiter, verifyEmailWithOTP);
router.get('/verify-email/:token', verifyEmailWithToken);
router.post('/resend-verification', emailOpsLimiter, resendVerificationEmail);

// Password reset routes (public)
router.post('/forgot-password', emailOpsLimiter, requestPasswordReset);
router.post('/reset-password', emailOpsLimiter, resetPasswordAccountLimiter, resetPassword);

// Protected routes (require authentication)
router.use(authenticateJWT);
router.use(trackUserActivity);

router.get('/verify', verifyUser);
router.get('/me', verifyUser);
router.post('/change-email', changeEmailLimiter, changeEmail);

// Device management
router.get('/devices', getUserDevices);
router.delete('/devices/:deviceId', logoutDevice);
router.delete('/devices', logoutAllDevices);

router.delete('/me', deleteAccount);

export default router;
