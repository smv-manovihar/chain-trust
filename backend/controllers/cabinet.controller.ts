import { Request, Response } from 'express';
import { isValidObjectId } from 'mongoose';
import CabinetItem from '../models/cabinet.model.js';
import Scan from '../models/scan.model.js';
import Batch from '../models/batch.model.js';
import Prescription from '../models/prescription.model.js';
import DosageLog from '../models/dosage.model.js';
import User from '../models/user.model.js';
import { AI_SERVICE_URL, INTERNAL_API_KEY } from '../config/config.js';
import { generateIdSlug } from '../utils/identifier.util.js';
import { ownUploadKey } from '../utils/upload-key.util.js';
import { escapeRegex } from '../utils/regex.util.js';
import { sendNotification } from '../services/notification.service.js';
import { isOccurrenceOnDay } from '../utils/medicine.util.js';

const WINDOW_MINUTES = 180; // 3 hours window for "in time"

const calculateStreak = async (item: any, userTimezone: string = 'UTC'): Promise<number> => {
	if (!item.reminderTimes || item.reminderTimes.length === 0) return 0;

	const now = new Date();
	
	// Normalize "Start of Today" based on user's timezone to prevent server-drift resets
	let startOfToday: Date;
	try {
		const formatter = new Intl.DateTimeFormat('en-US', {
			timeZone: userTimezone,
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
		});
		const parts = formatter.formatToParts(now);
		const m = parts.find(p => p.type === 'month')?.value;
		const d = parts.find(p => p.type === 'day')?.value;
		const y = parts.find(p => p.type === 'year')?.value;
		// Construct UTC literal for the user's local start-of-day
		startOfToday = new Date(`${y}-${m?.padStart(2, '0')}-${d?.padStart(2, '0')}T00:00:00Z`);
	} catch (e) {
		// Fallback to UTC if timezone is invalid
		startOfToday = new Date(now);
		startOfToday.setUTCHours(0, 0, 0, 0);
	}

	// Get logs for this item sorted DESC
	const logs = await DosageLog.find({ cabinetItemId: item._id })
		.sort({ timestamp: -1 })
		.limit(200)
		.lean();
	
	let streak = 0;
	let checkDate = new Date(startOfToday);

	// Function to check if a single day was "Perfect"
	const isDayPerfect = (day: Date, dayLogs: any[]): boolean => {
		const remindersDueOnDay = item.reminderTimes.filter((r: any) => isOccurrenceOnDay(r, day));
		const reminderCount = remindersDueOnDay.length;

		if (reminderCount === 0) return dayLogs.length === 0;
		if (dayLogs.length !== reminderCount) return false;

		return dayLogs.every(log => {
			if (log.wasPunctual !== undefined) return log.wasPunctual;
			
			const dayReminders = [...remindersDueOnDay].sort((a: any, b: any) => {
				const da = new Date(a.time);
				const db = new Date(b.time);
				return (da.getHours() * 60 + da.getMinutes()) - (db.getHours() * 60 + db.getMinutes());
			});
			
			const sortedLogs = [...dayLogs].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
			const logIndex = sortedLogs.indexOf(log);
			const reminderTime = new Date(dayReminders[logIndex].time);
			const scheduled = new Date(day);
			scheduled.setHours(reminderTime.getHours(), reminderTime.getMinutes(), 0, 0);
			const diffMins = Math.abs(log.timestamp.getTime() - scheduled.getTime()) / (1000 * 60);
			return diffMins <= WINDOW_MINUTES;
		});
	};

	// Function to check if Today is still "On Track"
	const isTodayOnTrack = (dayLogs: any[]): boolean => {
		const remindersDueToday = item.reminderTimes.filter((r: any) => isOccurrenceOnDay(r, startOfToday));
		const dayReminders = [...remindersDueToday].sort((a: any, b: any) => {
			const da = new Date(a.time);
			const db = new Date(b.time);
			return (da.getHours() * 60 + da.getMinutes()) - (db.getHours() * 60 + db.getMinutes());
		});

		for (let i = 0; i < dayReminders.length; i++) {
			const reminderTime = new Date(dayReminders[i].time);
			const scheduled = new Date(startOfToday);
			scheduled.setHours(reminderTime.getHours(), reminderTime.getMinutes(), 0, 0);

			if (scheduled.getTime() < now.getTime() - (WINDOW_MINUTES * 60 * 1000)) {
				const matchingLog = dayLogs.find(l => {
					if (l.wasPunctual !== undefined) return l.wasPunctual;
					const diffMins = Math.abs(l.timestamp.getTime() - scheduled.getTime()) / (1000 * 60);
					return diffMins <= WINDOW_MINUTES;
				});
				
				if (!matchingLog) return false;
			}
		}
		return true;
	};

	// 1. Check Today
	const logsToday = logs.filter(l => l.timestamp >= startOfToday);
	if (!isTodayOnTrack(logsToday)) return 0;

	// If today is actually finished, count it
	const remindersDueTodayCount = item.reminderTimes.filter((r: any) => isOccurrenceOnDay(r, startOfToday)).length;
	if (remindersDueTodayCount > 0 && logsToday.length === remindersDueTodayCount && isDayPerfect(startOfToday, logsToday)) {
		streak++;
	}

	// 2. Check previous days
	checkDate.setDate(checkDate.getDate() - 1);
	while (true) {
		const dayStart = new Date(checkDate);
		const dayEnd = new Date(checkDate);
		dayEnd.setHours(23, 59, 59, 999);

		const dayLogs = logs.filter(l => l.timestamp >= dayStart && l.timestamp <= dayEnd);
		if (isDayPerfect(checkDate, dayLogs)) {
			streak++;
			checkDate.setDate(checkDate.getDate() - 1);
		} else {
			break;
		}
		if (streak > 365) break;
	}

	return streak;
};

/** Keeps only the user's own prescriptions: linked ones are returned with their full content. */
const ownPrescriptionIds = async (ids: unknown, userId: string) => {
	// The edit page may send back the populated prescriptions
	const valid = Array.isArray(ids) ? ids.map(id => id?._id ?? id).filter(id => isValidObjectId(id)) : [];
	return valid.length === 0 ? [] : Prescription.find({ _id: { $in: valid }, userId }).distinct('_id');
};

const refreshStreak = async (itemId: string, userTimezone: string = 'UTC', ownerId?: string): Promise<number> => {
	const item = await CabinetItem.findOne({ _id: itemId, ...(ownerId && { userId: ownerId }) });
	if (!item) return 0;
	const streak = await calculateStreak(item, userTimezone);
	item.currentStreak = streak;
	item.lastStreakUpdate = new Date();
	await item.save();
	return streak;
};

export const refreshStreakHandler = async (req: Request, res: Response): Promise<void> => {
	try {
		const { id } = req.params;
		const timezoneHeader = req.headers['x-timezone'];
		const userTimezone = (Array.isArray(timezoneHeader) ? timezoneHeader[0] : timezoneHeader) || 'UTC';
		// No user means the request came in with the internal secret
		const streak = await refreshStreak(id as string, userTimezone, (req as any).user?.id);
		res.json({ streak });
	} catch (err) {
		console.error("Error refreshing streak:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * GET /api/cabinet/upcoming
 * Returns a list of upcoming doses for the next 24 hours.
 */
export const getUpcomingDoses = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const now = new Date();
		const startOfDay = new Date(now);
		startOfDay.setUTCHours(0, 0, 0, 0);
		const endOfDay = new Date(now);
		endOfDay.setUTCHours(23, 59, 59, 999);

		const items = await CabinetItem.find({ 
			userId, 
			status: 'active', 
			'reminderTimes.0': { $exists: true } 
		}).lean();
		
		const upcoming: any[] = [];

		for (const item of items) {
			if (!item.reminderTimes) continue;

			const logsTodayCount = await DosageLog.countDocuments({
				cabinetItemId: item._id,
				timestamp: { $gte: startOfDay, $lte: endOfDay }
			});

			const currentStreak = item.currentStreak || 0;

			for (const reminder of item.reminderTimes) {
				let checkDate = new Date(now);
				let found = false;
				let iterations = 0;

				while (!found && iterations < 90) { // Look ahead up to 90 days
					if (isOccurrenceOnDay(reminder, checkDate)) {
						const rTime = new Date(reminder.time);
						const scheduled = new Date(checkDate);
						scheduled.setUTCHours(rTime.getUTCHours(), rTime.getUTCMinutes(), 0, 0);

						const isToday = checkDate.toISOString().split('T')[0] === now.toISOString().split('T')[0];
						
						// If it's today, we need to see if it's already fulfilled
						if (isToday) {
							// Sort reminders due today to find this specific one's index
							const remindersToday = item.reminderTimes
								.filter((r: any) => isOccurrenceOnDay(r, now))
								.sort((a: any, b: any) => {
									const da = new Date(a.time);
									const db = new Date(b.time);
									return (da.getUTCHours() * 60 + da.getUTCMinutes()) - (db.getUTCHours() * 60 + db.getUTCMinutes());
								});
							
							const index = remindersToday.findIndex((r: any) => r._id?.toString() === (reminder as any)._id?.toString() || r.time === reminder.time);

							if (index < logsTodayCount) {
								// Already taken today, move to next occurrence
								checkDate.setDate(checkDate.getDate() + 1);
								iterations++;
								continue;
							}

							const isMissed = scheduled.getTime() < now.getTime();
							
							upcoming.push({
								cabinetItemId: item._id,
								name: item.name,
								brand: item.brand,
								image: item.images?.[0],
								scheduledTime: scheduled,
								isMissed,
								mealContext: reminder.mealContext,
								dosage: item.dosage,
								unit: item.unit,
								currentStreak
							});
							found = true;
						} else {
							// Future occurrence
							upcoming.push({
								cabinetItemId: item._id,
								name: item.name,
								brand: item.brand,
								image: item.images?.[0],
								scheduledTime: scheduled,
								isMissed: false,
								mealContext: reminder.mealContext,
								dosage: item.dosage,
								unit: item.unit,
								currentStreak
							});
							found = true;
						}
					} else {
						checkDate.setDate(checkDate.getDate() + 1);
						iterations++;
					}
				}
			}
		}

		// Sort all upcoming doses by their next scheduled time
		upcoming.sort((a, b) => a.scheduledTime.getTime() - b.scheduledTime.getTime());

		res.json({ upcoming: upcoming.slice(0, 10) }); // Limit to next 10
	} catch (err) {
		console.error("Error getting upcoming doses:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * GET /api/cabinet/stats
 * Dashboard counters for the cabinet.
 */
export const getCabinetStats = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;

		const totalItems = await CabinetItem.countDocuments({ userId });
		const expiringSoon = await CabinetItem.countDocuments({ 
			userId, 
			expiryDate: { $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0] } 
		});
		const scheduledToday = await CabinetItem.countDocuments({
			userId,
			'reminderTimes.0': { $exists: true }
		});

		res.json({
			totalItems,
			expiringSoon,
			scheduledToday
		});
	} catch (err) {
		console.error("Error getting cabinet stats:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * GET /api/cabinet/list
 * Paginated list of medications.
 */
export const getPersonalCabinet = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const page = parseInt(req.query.page as string) || 1;
		const limit = parseInt(req.query.limit as string) || 10;
		const searchTerm = req.query.search as string;
		const status = req.query.status as string;

		const query: any = { userId };
		if (searchTerm) {
			const pattern = escapeRegex(searchTerm);
			query.$or = [
				{ name: { $regex: pattern, $options: 'i' } },
				{ brand: { $regex: pattern, $options: 'i' } },
				{ composition: { $regex: pattern, $options: 'i' } },
				{ doctorName: { $regex: pattern, $options: 'i' } },
				{ notes: { $regex: pattern, $options: 'i' } },
				{ productId: { $regex: pattern, $options: 'i' } },
			];
		}
		if (status === 'all') {
			// No filter on status
		} else if (status) {
			query.status = status;
		} else {
			query.status = 'active'; // Default to active items
		}

		const total = await CabinetItem.countDocuments(query);
		const items = await CabinetItem.find(query)
			.sort({ createdAt: -1 })
			.skip((page - 1) * limit)
			.limit(limit)
			.populate('batchId', 'isRecalled')
			.populate('prescriptionIds')
			.lean();

		// Fetch scan counts for all items in bulk to avoid N+1 queries
		const scanPairs = items
			.filter(item => item.batchId && item.salt?.includes(':'))
			.map(item => ({
				batch: (item.batchId as any)._id,
				unitIndex: parseInt(item.salt?.split(':')[1] || '0', 10)
			}));

		let countsMap = new Map<string, number>();
		if (scanPairs.length > 0) {
			const counts = await Scan.aggregate([
				{ $match: { $or: scanPairs } },
				{ $group: { 
					_id: { batch: "$batch", unit: "$unitIndex" }, 
					count: { $sum: 1 } 
				}}
			]);
			counts.forEach(c => {
				countsMap.set(`${c._id.batch}:${c._id.unit}`, c.count);
			});
		}

		// Bulk-fetch today's dose log counts to compute isDoseDoneToday without N+1 queries
		const startOfTodayUTC = new Date();
		startOfTodayUTC.setUTCHours(0, 0, 0, 0);
		const itemIds = items.map(item => item._id);
		const todayLogCounts = await DosageLog.aggregate([
			{ $match: { cabinetItemId: { $in: itemIds }, timestamp: { $gte: startOfTodayUTC } } },
			{ $group: { _id: '$cabinetItemId', count: { $sum: 1 } } }
		]);
		const todayLogCountMap = new Map<string, number>(
			todayLogCounts.map((r: any) => [r._id.toString(), r.count])
		);

		const nowForList = new Date();
		const enrichedItems = items.map((item: any) => {
			const batch = item.batchId as any;
			const currentStreak = item.currentStreak || 0;

			// Compute daily completion: has the user taken all doses scheduled for today?
			const logsToday = todayLogCountMap.get(item._id.toString()) || 0;
			const remindersDueToday = (item.reminderTimes || []).filter((r: any) => isOccurrenceOnDay(r, nowForList)).length;
			const isDoseDoneToday = remindersDueToday > 0 && logsToday >= remindersDueToday;
			
			if (batch) {
				const salt = item.salt as string | undefined;
				const unitIndex = salt?.includes(':') ? salt.split(':')[1] : '0';
				const countKey = `${batch._id}:${unitIndex}`;
				return {
					...item,
					isRecalled: batch.isRecalled,
					liveScanCount: countsMap.get(countKey) || 0,
					currentStreak,
					isDoseDoneToday
				};
			}
			return { ...item, currentStreak, isDoseDoneToday };
		});

		// Fire-and-forget: refresh stale streaks for items whose lastStreakUpdate predates today.
		const userTimezone = req.headers['x-timezone'] as string || 'UTC';
		const staleItems = enrichedItems.filter((item: any) =>
			item.reminderTimes?.length > 0 &&
			(!item.lastStreakUpdate || new Date(item.lastStreakUpdate) < startOfTodayUTC)
		);
		if (staleItems.length > 0) {
			Promise.all(staleItems.map((item: any) => refreshStreak(item._id.toString(), userTimezone)))
				.catch((err: any) => console.error('Background streak refresh failed:', err));
		}

		res.json({ 
			cabinet: enrichedItems,
			pagination: {
				total,
				page,
				limit,
				pages: Math.ceil(total / limit)
			}
		});
	} catch (err) {
		console.error("Error getting cabinet:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * GET /api/cabinet/:id
 * Single medication details.
 */
export const getCabinetItem = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;
		const item = await CabinetItem.findOne({ userId, _id: id })
			.populate('batchId', 'isRecalled')
			.populate('prescriptionIds')
			.lean();
		
		if (!item) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}

		let enrichedItem: any = { ...item };
		const batch = item.batchId as any;
		if (batch) {
			const unitIndexString = item.salt?.includes(':') ? item.salt.split(':')[1] : '0';
			const unitIndex = parseInt(unitIndexString, 10) || 0;
			const liveScanCount = await Scan.countDocuments({ batch: batch._id, unitIndex });
			
			enrichedItem.isRecalled = batch.isRecalled;
			enrichedItem.liveScanCount = liveScanCount;
		}

		enrichedItem.currentStreak = item.currentStreak || 0;

		res.json({ item: enrichedItem });
	} catch (err) {
		console.error("Error getting cabinet item:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * POST /api/cabinet/add
 * Add verified or manual medication.
 */
export const addToCabinet = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const productData = req.body;
		const isUserAdded = !!productData.isUserAdded;
		
		const productId = isUserAdded ? generateIdSlug(productData.name) : productData.productId;

		const existingItem = await CabinetItem.findOne({ 
			userId, 
			productId,
			isUserAdded
		});

		if (existingItem) {
			res.status(400).json({ message: `This medication is already in your cabinet.` });
			return;
		}

		let batch = null;
		if (!isUserAdded && typeof productData.salt === 'string') {
			batch = await Batch.findOne({ batchSalt: productData.salt.split(':')[0] });
		}
		const batchId = batch?._id ?? null;

		// Own uploads, or the product images of the verified batch
		const images: string[] = Array.isArray(productData.images) ? productData.images : [];
		const allowedImages = images.filter(url =>
			ownUploadKey(url, userId) || batch?.images?.includes(url));
		if (isUserAdded && allowedImages.length !== images.length) {
			res.status(400).json({ message: 'Images must be files you uploaded.' });
			return;
		}
		
		// Fetch user defaults for notifications
		const user = await User.findById(userId);
		const notificationOverrides = user?.notificationDefaults || {};

		const newItem = new CabinetItem({
			userId,
			name: productData.name,
			brand: productData.brand,
			productId,
			batchId,
			batchNumber: productData.batchNumber,
			medicineCode: productData.medicineCode,
			composition: productData.composition,
			expiryDate: productData.expiryDate,
			images: allowedImages,
			salt: productData.salt,
			isUserAdded,
			dosage: productData.dosage,
			frequency: productData.frequency,
			currentQuantity: productData.currentQuantity,
			totalQuantity: productData.totalQuantity,
			unit: productData.unit,
			doctorName: productData.doctorName,
			notes: productData.notes,
			reminderTimes: productData.reminderTimes || [],
			prescriptionIds: await ownPrescriptionIds(productData.prescriptionIds, userId),
			notificationOverrides: notificationOverrides
		});

		try {
			await newItem.save();
			res.status(201).json({ message: 'Added to cabinet', item: newItem });
			return;
		} catch (saveErr: any) {
			if (saveErr.code === 11000) {
				res.status(400).json({ message: 'This medication is already in your cabinet.' });
				return;
			}
			throw saveErr;
		}
	} catch (err) {
		console.error("Error adding to cabinet:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * POST /api/cabinet/mark-taken/:id
 * Decrement inventory.
 */
export const markDoseTaken = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;

		const item = await CabinetItem.findOne({ _id: id, userId });
		if (!item) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}

		// 1. Recency Check (Double-click prevention)
		// Threshold: 5 minutes
		const RE_SCAN_THRESHOLD_MS = 5 * 60 * 1000;
		if (item.lastDoseTaken) {
			const timeSinceLastDose = Date.now() - new Date(item.lastDoseTaken).getTime();
			if (timeSinceLastDose < RE_SCAN_THRESHOLD_MS) {
				const remainingMinutes = Math.ceil(( RE_SCAN_THRESHOLD_MS - timeSinceLastDose ) / 1000 / 60);
				res.status(400).json({ 
					message: `Dose recently recorded. Please wait ${remainingMinutes} minute(s) before logging another dose for this medicine.`,
					lastDoseTaken: item.lastDoseTaken
				});
				return;
			}
		}

		// 2. Inventory Logic
		const decrement = item.dosage || 1;
		const inventoryBefore = item.currentQuantity || 0;

		// 3. Create Dosage Log (Audit Trail)
		const log = new DosageLog({
			userId,
			cabinetItemId: item._id,
			timestamp: new Date(),
			doseAmount: decrement,
			inventoryBefore
		});

		// 4. Calculate Punctuality
		let wasPunctual = false;
		if (item.reminderTimes && item.reminderTimes.length > 0) {
			const nowForPunctuality = new Date();
			// Only evaluate reminders that are actually due today per their frequency schedule
			const remindersToday = item.reminderTimes.filter((r: any) => isOccurrenceOnDay(r, nowForPunctuality));
			for (const reminder of remindersToday) {
				const rTime = new Date(reminder.time);
				const scheduled = new Date();
				scheduled.setHours(rTime.getHours(), rTime.getMinutes(), 0, 0);
				
				const diffMins = Math.abs(nowForPunctuality.getTime() - scheduled.getTime()) / (1000 * 60);
				if (diffMins <= WINDOW_MINUTES) {
					wasPunctual = true;
					break;
				}
			}
		}
		log.wasPunctual = wasPunctual;
		await log.save();

		// 5. Atomic Update: Decrement inventory and set lastDoseTaken (FIX-002)
		const updateResult = await CabinetItem.findOneAndUpdate(
			{ _id: id, userId },
			{ 
				$inc: { currentQuantity: item.currentQuantity !== undefined && item.currentQuantity > 0 ? -decrement : 0 },
				$set: { lastDoseTaken: log.timestamp }
			},
			{ new: true }
		).lean();

		if (!updateResult) {
			res.status(404).json({ message: 'Failed to update cabinet item inventory.' });
			return;
		}

		// Ensure quantity never goes below 0
		if (updateResult.currentQuantity !== undefined && updateResult.currentQuantity < 0) {
			await CabinetItem.updateOne({ _id: id }, { $set: { currentQuantity: 0 } });
			updateResult.currentQuantity = 0;
		}

		// 6. Update Streak
		const tzHeader = req.headers['x-timezone'];
		const userTimezone = (Array.isArray(tzHeader) ? tzHeader[0] : tzHeader) || 'UTC';
		const currentStreak = await refreshStreak(id as string, userTimezone);

		const nowForPunctuality = new Date();

		// 7. Compute "all doses done today" so the UI can disable the Take Dose button
		const startOfTodayForCheck = new Date();
		// Use local start of day if possible for completion check
		try {
			const formatter = new Intl.DateTimeFormat('en-US', {
				timeZone: userTimezone,
				year: 'numeric', month: 'numeric', day: 'numeric',
			});
			const p = formatter.formatToParts(nowForPunctuality);
			const y = p.find(x => x.type === 'year')?.value;
			const m = p.find(x => x.type === 'month')?.value;
			const d = p.find(x => x.type === 'day')?.value;
			startOfTodayForCheck.setTime(new Date(`${y}-${m?.padStart(2, '0')}-${d?.padStart(2, '0')}T00:00:00Z`).getTime());
		} catch (e) {
			startOfTodayForCheck.setUTCHours(0, 0, 0, 0);
		}

		const logsTodayCount = await DosageLog.countDocuments({
			cabinetItemId: item._id,
			timestamp: { $gte: startOfTodayForCheck }
		});
		const remindersDueTodayCount = (item.reminderTimes || []).filter((r: any) => isOccurrenceOnDay(r, startOfTodayForCheck)).length;
		const isDoseDoneToday = remindersDueTodayCount > 0 && logsTodayCount >= remindersDueTodayCount;

		// 8. Dynamic Low-Stock Alert
		const finalQuantity = updateResult.currentQuantity || 0;
		const dailyRequirement = item.reminderTimes?.length || 1; 
		const lowStockThreshold = dailyRequirement * 3;

		if (finalQuantity <= lowStockThreshold) {
			await sendNotification({
				user: userId.toString(),
				type: 'low_stock',
				title: 'Low Medication Stock',
				message: `Your supply for "${item.name}" is low (${finalQuantity} remaining). This is less than a 3-day buffer based on your routine.`,
				link: `/customer/cabinet/${item._id}`,
				metadata: {
					cabinetItemId: item._id,
					medicineName: item.name,
					currentQuantity: finalQuantity,
					isLowStock: true
				},
				throttle: { window: 'daily', key: 'cabinetItemId' }
			});
		}

		res.json({ 
			message: 'Dose marked as taken', 
			currentQuantity: finalQuantity,
			lastDoseTaken: log.timestamp,
			currentStreak,
			wasPunctual: log.wasPunctual,
			isDoseDoneToday,
			logId: log._id
		});
	} catch (err) {
		console.error("Error marking dose as taken:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * POST /api/cabinet/undo-dose/:id
 * Reverts the last taken dose using DosageLog history.
 */
export const undoDose = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;

		// 1. Find the cabinet item
		const item = await CabinetItem.findOne({ _id: id, userId });
		if (!item) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}

		// 2. Find the most recent log for this item
		const latestLog = await DosageLog.findOne({ 
			userId, 
			cabinetItemId: id 
		}).sort({ timestamp: -1 });

		if (!latestLog) {
			res.status(400).json({ message: 'No dose records found to undo.' });
			return;
		}

		// 3. Find the next most recent log (if any) to set lastDoseTaken correctly
		const previousLog = await DosageLog.findOne({ 
			userId, 
			cabinetItemId: id,
			_id: { $ne: latestLog._id }
		}).sort({ timestamp: -1 });
		
		// 4. Delete the latest log
		await DosageLog.findByIdAndDelete(latestLog._id);
		
		// 5. Atomic Update: Restore inventory and update lastDoseTaken
		const updateResult = await CabinetItem.findOneAndUpdate(
			{ _id: id, userId },
			{ 
				$inc: { currentQuantity: latestLog.doseAmount },
				$set: { lastDoseTaken: previousLog ? previousLog.timestamp : null }
			},
			{ new: true }
		).lean();
		
		if (!updateResult) {
			res.status(404).json({ message: 'Failed to revert dose. Cabinet item not found.' });
			return;
		}
		
		// 6. Update Streak (Calculate on Write)
		const userTimezone = req.headers['x-timezone'] as string || 'UTC';
		const currentStreak = await refreshStreak(id as string, userTimezone);
		
		res.json({ 
			message: 'Dose reverted successfully', 
			currentQuantity: updateResult.currentQuantity,
			lastDoseTaken: updateResult.lastDoseTaken,
			currentStreak
		});
	} catch (err) {
		console.error("Error undoing dose:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * PUT /api/cabinet/:id
 * Update metadata (dosage, reminders, etc).
 */
export const updateCabinetItem = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;
		const updates = req.body;

		const item = await CabinetItem.findOne({ _id: id, userId });

		if (!item) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}

		// Prevent modification of verified product data
		if (!item.isUserAdded) {
			delete updates.name;
			delete updates.brand;
			delete updates.expiryDate;
			delete updates.batchNumber;
			delete updates.batchId;
			delete updates.productId;
			delete updates.salt;
			delete updates.isUserAdded;
		} else {
			// Even for user-added items, these should remain stable after creation
			delete updates.productId;
			delete updates.salt;
			delete updates.isUserAdded;
		}
		
		delete updates.userId;
		delete updates.batchId;

		if (updates.images !== undefined) {
			const valid = Array.isArray(updates.images) && updates.images.every((url: string) =>
				ownUploadKey(url, userId) || item.images?.includes(url));
			if (!valid) {
				res.status(400).json({ message: 'Images must be files you uploaded.' });
				return;
			}
		}

		if (updates.prescriptionIds !== undefined) {
			updates.prescriptionIds = await ownPrescriptionIds(updates.prescriptionIds, userId);
		}

		// Perform update
		Object.assign(item, updates);
		await item.save();

		if (!item) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}

		res.json({ message: 'Cabinet item updated', item });
	} catch (err) {
		console.error("Error updating cabinet item:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * DELETE /api/cabinet/:id
 * Remove record.
 */
export const removeFromCabinet = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;
		
		const result = await CabinetItem.findOneAndDelete({ userId, _id: id });
		if (!result) {
			res.status(404).json({ message: 'Cabinet item not found' });
			return;
		}
		
		res.status(200).json({ message: 'Removed from cabinet' });
	} catch (err) {
		console.error("Error removing from cabinet:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

/**
 * GET /api/cabinet/recent-scans
 * Last 5 scans for the user.
 */
export const getRecentUserScans = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		
		const scans = await Scan.find({ user: userId })
			.sort({ createdAt: -1 })
			.limit(5)
			.populate({
				path: 'batch',
				select: 'productName batchNumber brand'
			});

		res.json({
			scans: scans.map((s: any) => ({
				id: s._id,
				name: (s.batch as any)?.productName || 'Unknown Product',
				brand: (s.batch as any)?.brand || 'Unknown Brand',
				batchNumber: (s.batch as any)?.batchNumber || 'Unknown',
				status: (s.batch as any)?.isRecalled ? 'Recalled' : 'Authentic',
				date: s.createdAt
			}))
		});
	} catch (err) {
		console.error("Error getting recent scans:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

// --- Prescription Pool Management ---

/**
 * GET /api/cabinet/prescriptions/list
 * User's prescription pool with pagination and linked medication metadata.
 * Query params: page (number), limit (number)
 */
export const getUserPrescriptions = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const skip = parseInt(req.query.skip as string) || 0;
		const limit = parseInt(req.query.limit as string) || 10;
		const search = req.query.search as string;

		const query: any = { userId };
		if (search) {
			const pattern = escapeRegex(search);
			query.$or = [
				{ label: { $regex: pattern, $options: 'i' } },
				{ doctorName: { $regex: pattern, $options: 'i' } },
				{ notes: { $regex: pattern, $options: 'i' } },
			];
		}

		// 1. Fetch prescriptions with pagination and search
		const prescriptions = await Prescription.find(query)
			.sort({ createdAt: -1 })
			.skip(skip)
			.limit(limit);

		const total = await Prescription.countDocuments(query);

		const prescriptionIds = prescriptions.map(p => p._id);
		const allLinkedMedications = await CabinetItem.find({
			userId,
			prescriptionIds: { $in: prescriptionIds }
		}).select('name brand productId batchNumber isUserAdded images prescriptionIds');

		// 2. For each prescription, filter the pre-fetched medications
		const prescriptionsWithMedData = prescriptions.map((p) => {
			const linkedMedications = allLinkedMedications.filter(med => 
				med.prescriptionIds.some(id => id.toString() === p._id.toString())
			);

			return {
				...p.toObject(),
				linkedMedications,
				itemCount: linkedMedications.length
			};
		});

		res.json({
			prescriptions: prescriptionsWithMedData,
			pagination: {
				total,
				skip,
				limit,
				hasMore: skip + prescriptions.length < total
			}
		});
	} catch (error) {
		console.error('Error fetching prescriptions:', error);
		res.status(500).json({ message: 'Internal Server Error' });
	}
};

/**
 * POST /api/cabinet/prescriptions/upload
 * Add new prescription to the pool.
 */
export const uploadPrescription = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { url, label, doctorName, issuedDate, notes } = req.body;

		if (!url || !label) {
			res.status(400).json({ message: 'URL and label are required' });
			return;
		}

		if (!ownUploadKey(url, userId)) {
			res.status(400).json({ message: 'The file must be one you uploaded.' });
			return;
		}

		// Max Overall Media Uploads Limit Check
		const MAX_PRESCRIPTIONS_PER_USER = 50; 
		const currentCount = await Prescription.countDocuments({ userId });
		
		if (currentCount >= MAX_PRESCRIPTIONS_PER_USER) {
			res.status(403).json({ 
				message: `Vault Limit Reached: You have reached the maximum allowed prescriptions (${MAX_PRESCRIPTIONS_PER_USER}). Please delete old documents to add new ones.` 
			});
			return;
		}

		// Ensure label includes extension from URL if missing
		const extension = url.includes('.') ? url.slice(url.lastIndexOf('.')) : '';
		const finalLabel = label.toLowerCase().endsWith(extension.toLowerCase()) 
			? label 
			: `${label}${extension}`;

		const prescription = new Prescription({
			userId,
			url,
			label: finalLabel,
			doctorName,
			issuedDate,
			notes
		});

		await prescription.save();

		// Trigger background digitalization (fire-and-forget)
		fetch(`${AI_SERVICE_URL}/api/ai/parse`, {
			method: 'POST',
			headers: { 
				'Content-Type': 'application/json',
				'X-Internal-Secret': INTERNAL_API_KEY
			},
			body: JSON.stringify({
				url: prescription.url,
				display_name: prescription.label,
				prescription_id: prescription._id.toString()
			})
		}).catch(err => {
			console.error('Failed to trigger background prescription parsing:', err);
		});

		res.status(201).json({ message: 'Prescription added to pool', prescription });
	} catch (error) {
		console.error('Error uploading prescription:', error);
		res.status(500).json({ message: 'Internal Server Error' });
	}
};

/**
 * DELETE /api/cabinet/prescriptions/:id
 * Remove and unlink prescription.
 */
export const deletePrescription = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;

		const prescription = await Prescription.findOneAndDelete({ _id: id, userId });
		if (!prescription) {
			res.status(404).json({ message: 'Prescription not found' });
			return;
		}

		// Also remove reference from all cabinet items
		await CabinetItem.updateMany(
			{ userId, prescriptionIds: id },
			{ $pull: { prescriptionIds: id } }
		);

		res.json({ message: 'Prescription deleted and unlinked from cabinet items' });
	} catch (error) {
		console.error('Error deleting prescription:', error);
		res.status(500).json({ message: 'Internal Server Error' });
	}
};

/**
 * GET /api/cabinet/logs/:id
 * Retrieve dosage logs for a specific cabinet item.
 */
export const getDosageLogs = async (req: Request, res: Response): Promise<void> => {
	try {
		const userId = (req as any).user.id;
		const { id } = req.params;

		const logs = await DosageLog.find({ 
			userId, 
			cabinetItemId: id 
		})
		.sort({ timestamp: -1 })
		.limit(50) // Return last 50 logs
		.lean();

		res.json(logs);
	} catch (err) {
		console.error("Error getting dosage logs:", err);
		res.status(500).json({ message: 'Server error' });
	}
};

