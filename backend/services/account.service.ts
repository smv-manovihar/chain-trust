import { Types } from 'mongoose';
import CabinetItem from '../models/cabinet.model.js';
import Prescription from '../models/prescription.model.js';
import DosageLog from '../models/dosage.model.js';
import Notification from '../models/notification.model.js';
import Scan from '../models/scan.model.js';
import Product from '../models/product.model.js';
import Batch from '../models/batch.model.js';
import Category from '../models/category.model.js';
import { revokeSessions } from '../helpers/auth.helpers.js';
import RefreshToken from '../models/refresh-token.model.js';
import { deleteUserUploads } from './s3.service.js';

/** Removes everything that belongs to one user. The user record itself is the caller's job. */
export const deleteUserData = async (userId: Types.ObjectId) => {
	await revokeSessions({ userId });
	await deleteUserUploads(String(userId));
	await Promise.all([
		RefreshToken.deleteMany({ userId }),
		CabinetItem.deleteMany({ userId }),
		Prescription.deleteMany({ userId }),
		DosageLog.deleteMany({ userId }),
		Notification.deleteMany({ user: userId }),
		Category.deleteMany({ createdBy: userId }),
		Product.deleteMany({ createdBy: userId }),
		Batch.deleteMany({ createdBy: userId }),
		// The scan stays in the manufacturer's statistics, without the person
		Scan.updateMany({ user: userId }, { $unset: { user: 1, ip: 1, userAgent: 1 } }),
	]);
};
