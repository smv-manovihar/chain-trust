import { Request, Response, NextFunction } from 'express';
import User from '../models/user.model.js';

export const trackUserActivity = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
	// Only track for authenticated requests
	if ((req as any).user && (req as any).user.id) {
		try {
			await User.findByIdAndUpdate((req as any).user.id, {
				lastActivity: new Date(),
			});
		} catch (error) {
			console.error('Error tracking user activity:', error);
			// Don't break the request if activity tracking fails
		}
	}

	next();
};
