import { Request, Response } from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import Batch, { IBatch, EnrollmentStatus } from '../models/batch.model.js';
import Product from '../models/product.model.js';
import Scan from '../models/scan.model.js';
import * as pdfService from '../services/pdf.service.js';
import geoip from 'geoip-lite';
import { calculateSuspiciousness } from '../utils/suspicious.util.js';
import { resolveItem } from '../utils/identifier.util.js';
import { syncRecallState } from '../services/batch-state.service.js';
import { isAnchored, matchesOnChain, readOnChainBatch, type OnChainBatch } from '../services/blockchain.service.js';
import { sendNotification } from '../services/notification.service.js';
import { escapeRegex } from '../utils/regex.util.js';
import { isExpired } from '../utils/expiry.util.js';

const BATCH_NUMBER_REGEX = /^[a-zA-Z0-9\-_.]+$/;
const NOT_ANCHORED_MESSAGE = 'This batch could not be confirmed on the blockchain. It stays pending until it is.';
const isValidQuantity = (quantity: unknown) =>
	Number.isInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= 10000000;

/** Compares a JSON value with a stored one; dates by their time, everything else as text. */
const isSameValue = (sent: unknown, stored: unknown): boolean =>
	stored instanceof Date
		? new Date(sent as string).getTime() === stored.getTime()
		: String(sent ?? '') === String(stored ?? '');

/**
 * Derive a unit-level salt from a batch salt and unit index.
 * Formula: SHA-256(batchSalt + "-" + unitIndex)
 */
function deriveUnitSalt(batchSalt: string, unitIndex: number): string {
	return crypto
		.createHash('sha256')
		.update(`${batchSalt}-${unitIndex}`)
		.digest('hex');
}

/**
 * Find the batch that contains a given unit salt.
 * QR encodes salt in format "batchSalt:unitIndex"
 */
async function findBatchByUnitSalt(salt: string): Promise<{ batch: any; unitIndex: number } | { code: string }> {
	// Support 3-part format: batchSalt:unitIndex:unitHash
	const parts = salt.split(':');
	if (parts.length < 2) return { code: 'INVALID_CODE' };

	const batchSalt = parts[0];
	const unitIndex = parseInt(parts[1], 10);
	const providedHash = parts[2]; // Optional in old format, required in new

	if (isNaN(unitIndex)) return { code: 'INVALID_CODE' };

	const batch = await Batch.findOne({ batchSalt });
	// Says nothing about the product: the blockchain may still hold the batch
	if (!batch) return { code: 'BATCH_UNKNOWN' };

	// Verify the unit index is within range
	if (batch.quantity !== undefined && (unitIndex < 0 || unitIndex >= batch.quantity)) return { code: 'UNIT_OUT_OF_RANGE' };

	// Cryptographic Integrity Check: Verify the hash if provided
	// If the providedHash exists, it MUST match the derived salt.
	// This prevents tampering with the unitIndex.
	if (providedHash) {
		const expectedHash = deriveUnitSalt(batchSalt, unitIndex);
		if (providedHash !== expectedHash) {
			console.warn(`[Security] QR Integrity check failed for batch ${batchSalt} unit ${unitIndex}`);
			return { code: 'HASH_MISMATCH' };
		}
	}

	return { batch, unitIndex };
}

// POST /api/batches — Create a new batch from a catalogue product
export const createBatch = async (req: Request, res: Response) => {
	try {
		const {
			productRef, // ObjectId of the Product catalogue item
			batchNumber,
			quantity,
			manufactureDate,
			expiryDate,
			description,
			batchSalt,
			blockchainHash,
			status = 'completed',
		} = req.body;

		const userId = (req as any).user?.id;
		const isPending = status === 'pending';

		// Relaxed validation for pending drafts (FIX-001)
		if (isPending) {
			if (!productRef) {
				return res.status(400).json({ message: 'Product reference is required to start a draft.' });
			}
		} else {
			// Strict validation for completed enrollments
			if (!productRef || !batchNumber || !quantity || !manufactureDate || !batchSalt) {
				return res.status(400).json({ message: 'Missing required fields (productRef, batchNumber, quantity, manufactureDate, batchSalt)' });
			}

			if (!BATCH_NUMBER_REGEX.test(batchNumber)) {
				return res.status(400).json({ message: 'Batch number contains invalid characters.' });
			}

			if (!isValidQuantity(quantity)) {
				return res.status(400).json({ message: 'Quantity must be between 1 and 10,000,000' });
			}
		}

		// Look up the product from the manufacturer's catalogue
		const product = await Product.findById(productRef);
		if (!product) {
			return res.status(404).json({ message: 'Product not found in your catalogue.' });
		}
		if (product.createdBy.toString() !== userId) {
			return res.status(403).json({ message: 'This product does not belong to your catalogue.' });
		}

		// Check for duplicate batch number (only if provided)
		if (batchNumber) {
			const existingBatch = await Batch.findOne({ batchNumber, createdBy: userId });
			if (existingBatch) {
				return res.status(400).json({ message: 'Batch number already exists for your account.' });
			}
		}

		if (status === 'completed' && !(await isAnchored({ batchSalt, batchNumber, quantity }))) {
			return res.status(409).json({ message: NOT_ANCHORED_MESSAGE });
		}

		const newBatch = new Batch({
			batchNumber,
			product: product._id,
			// Cache product fields for fast access
			productName: product.name,
			productId: product.productId,
			categories: product.categories,
			brand: product.brand,
			images: product.images,
			customerVisibleImages: product.customerVisibleImages || [],
			// Batch-specific
			quantity,
			manufactureDate,
			expiryDate,
			description,
			batchSalt: batchSalt || undefined,
			blockchainHash: blockchainHash || '',
			isOnBlockchain: status === 'completed',
			isRecalled: false,
			createdBy: userId,
			status: (status as EnrollmentStatus) || 'pending',
			wizardState: req.body.wizardState || {},
		});

		await newBatch.save();

		res.status(201).json({
			message: 'Batch created successfully',
			batch: newBatch,
		});
	} catch (error: any) {
		console.error('Create batch error:', error);
		if (error.code === 11000) {
			return res.status(400).json({ message: 'Batch number or salt already exists.' });
		}
		res.status(500).json({ message: 'Internal server error' });
	}
};

// PUT /api/batches/:id — Full update of a batch (supports draft persistence FIX-004)
export const updateBatch = async (req: Request, res: Response) => {
	try {
		const { id } = req.params;
		const userId = (req as any).user?.id;
		const updates = req.body;

		// Security: Only the creator can update
		const batch = await Batch.findOne({ _id: id, createdBy: userId });
		if (!batch) {
			return res.status(404).json({ message: 'Batch not found.' });
		}

		// Validation if finalizing
		if (updates.status === 'completed') {
			const required = ['batchNumber', 'quantity', 'manufactureDate', 'batchSalt'];
			const missing = required.filter(field => !updates[field] && !batch[field as keyof IBatch]);
			if (missing.length > 0) {
				return res.status(400).json({ message: `Cannot finalize: missing fields (${missing.join(', ')})` });
			}
		}

		if (updates.quantity !== undefined && !isValidQuantity(updates.quantity)) {
			return res.status(400).json({ message: 'Quantity must be between 1 and 10,000,000' });
		}
		const finalizing = updates.status === 'completed' && batch.status !== 'completed';

		// Immutability Check: Core batch details cannot be changed once finalized
		if (batch.status === 'completed') {
			const immutableFields = ['batchNumber', 'quantity', 'manufactureDate', 'expiryDate', 'batchSalt', 'product', 'status'];
			const attemptedImmutables = immutableFields.filter(field => updates[field] !== undefined && !isSameValue(updates[field], (batch as any)[field]));
			if (attemptedImmutables.length > 0) {
				return res.status(400).json({ 
					message: `Cannot update immutable fields (${attemptedImmutables.join(', ')}) on a completed batch.` 
				});
			}
		}

		// Apply updates
		const allowedUpdates = [
			'batchNumber', 'quantity', 'manufactureDate', 'expiryDate', 
			'description', 'batchSalt', 'status', 'wizardState', 'blockchainHash'
		];

		allowedUpdates.forEach(key => {
			if (updates[key] !== undefined) {
				(batch as any)[key] = updates[key];
			}
		});

		if (finalizing) {
			if (!(await isAnchored(batch))) {
				return res.status(409).json({ message: NOT_ANCHORED_MESSAGE });
			}
			batch.isOnBlockchain = true;
		}

		await batch.save();

		res.json({ message: 'Batch updated successfully', batch });
	} catch (error: any) {
		console.error('Update batch error:', error);
		if (error.code === 11000) {
			return res.status(400).json({ message: 'Batch number or salt already exists.' });
		}
		res.status(500).json({ message: 'Internal server error' });
	}
};

// GET /api/batches — List all batches for the authenticated user
export const listBatches = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const page = parseInt(req.query.page as string) || 1;
		const limit = parseInt(req.query.limit as string) || 25;
		const skip = (page - 1) * limit;

		const { search, categories } = req.query;
		const matchQuery: any = { createdBy: mongoose.Types.ObjectId.createFromHexString(userId) };

		if (search) {
			matchQuery.$or = [
				{ batchNumber: { $regex: escapeRegex(search), $options: 'i' } },
				{ productName: { $regex: escapeRegex(search), $options: 'i' } },
				{ productId: { $regex: escapeRegex(search), $options: 'i' } },
			];
		}

		if (categories) {
			const catList = Array.isArray(categories) ? categories : (categories as string).split(',');
			matchQuery.categories = { $in: catList };
		}

		const total = await Batch.countDocuments(matchQuery);

		const batches = await Batch.aggregate([
			{ $match: matchQuery },
			{ $sort: { createdAt: -1 } },
			{
				$lookup: {
					from: 'scans',
					let: { batchId: '$_id' },
					pipeline: [
						{ $match: { $expr: { $eq: ['$batch', '$$batchId'] } } },
						{ $count: 'count' }
					],
					as: 'scanCountData'
				}
			},
			{
				$addFields: {
					totalScans: { $ifNull: [{ $arrayElemAt: ['$scanCountData.count', 0] }, 0] }
				}
			},
			{
				$project: {
					scanCountData: 0
				}
			},
			{ $skip: skip },
			{ $limit: limit }
		]);

		res.json({ batches, total });
	} catch (error) {
		console.error('List batches error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// PATCH /api/batches/:id/status — Finalize a pending batch or mark as failed
export const updateBatchStatus = async (req: Request, res: Response) => {
	try {
		const { id } = req.params;
		const { status, blockchainHash } = req.body;
		const userId = (req as any).user?.id;

		if (!['completed', 'failed'].includes(status)) {
			return res.status(400).json({ message: 'Invalid status update. Use "completed" or "failed".' });
		}

		const batch = await Batch.findOne({ _id: id, createdBy: userId });
		if (!batch) {
			return res.status(404).json({ message: 'Batch not found.' });
		}

		if (batch.status !== 'pending') {
			return res.status(400).json({ message: 'Only pending batches can be updated.' });
		}

		if (status === 'completed') {
			if (!(await isAnchored(batch))) {
				return res.status(409).json({ message: NOT_ANCHORED_MESSAGE });
			}
			batch.isOnBlockchain = true;
			if (blockchainHash) batch.blockchainHash = blockchainHash;
		}
		batch.status = status;

		await batch.save();

		res.json({
			message: `Batch marked as ${status}`,
			batch
		});
	} catch (error) {
		console.error('Update batch status error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// GET /api/batches/:batchNumber — Get a single batch
export const getBatch = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;

		const batch = await resolveItem(Batch, batchNumber, { createdBy: userId }, 'product');

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		// Perform blockchain synchronization in the background to avoid blocking the detail view
		syncRecallState(batch).catch(err => console.error('[Background Sync] Error:', err));

		res.json({ batch });
	} catch (error) {
		console.error('Get batch error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// GET /api/batches/:batchNumber/qr-data — Get QR data for all units in a batch
export const getBatchQRData = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;

		const batch = await resolveItem(Batch, batchNumber, { createdBy: userId }, 'product');

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		const page = Math.max(1, parseInt(req.query.page as string) || 1);
		const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string) || 50));
		const startIdx = (page - 1) * limit;
		const endIdx = Math.min(startIdx + limit, (batch as any).quantity);

		// Fetch scan counts for the current range of units
		const scanCounts = await Scan.aggregate([
			{ $match: { batch: (batch as any)._id, unitIndex: { $gte: startIdx, $lt: endIdx } } },
			{ $group: { _id: '$unitIndex', count: { $sum: 1 } } }
		]);

		const countsMap = new Map(scanCounts.map(item => [item._id, item.count]));

		const units = [];
		for (let i = startIdx; i < endIdx; i++) {
			// The secure QR format includes: batchSalt : unitIndex : cryptographicHash
			const unitHash = deriveUnitSalt(batch.batchSalt, i);
			const qrSalt = `${batch.batchSalt}:${i}:${unitHash}`;
			
			const scanCount = countsMap.get(i) || 0;
			units.push({
				unitIndex: i,
				salt: qrSalt,
				scanCount,
			});
		}

		res.json({
			batchId: batch._id,
			batchNumber: batch.batchNumber,
			productName: batch.productName,
			productId: batch.productId,
			totalUnits: batch.quantity,
			page,
			limit,
			totalPages: Math.ceil(batch.quantity / limit),
			units,
		});
	} catch (error) {
		console.error('Get batch QR data error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// POST /api/batches/verify-scan — Public endpoint: verify a product and track scan count
export const verifyScan = async (req: Request, res: Response) => {
	try {
		const { salt, visitorId } = req.body;
		// Client-supplied IP headers and coordinates would let a cloner fake its location
		const ip = req.ip || req.socket.remoteAddress || 'unknown';
		
		// 1. Initial Logging
		console.log(`\x1b[36m[Verification]\x1b[0m Incoming Scan | Salt: ${salt?.substring(0, 8)}... | IP: ${ip} | Visitor: ${visitorId || 'legacy'}`);

		if (!salt || typeof salt !== 'string') {
			return res.status(400).json({ message: 'Salt value is required' });
		}

		const result = await findBatchByUnitSalt(salt);
		if ('code' in result) {
			console.log(`\x1b[31m[Verification]\x1b[0m 404 - Product/Salt Not Found | Salt: ${salt.substring(0, 8)}... | IP: ${ip}`);
			return res.status(404).json({
				message: 'Product not found',
				code: result.code,
				isValid: false,
			});
		}

		const { batch, unitIndex } = result;
		if (batch.status !== 'completed') {
			// The browser may have closed between the transaction and finalizing
			let onChain: OnChainBatch | null = null;
			if (batch.batchSalt) {
				try {
					onChain = await readOnChainBatch(batch.batchSalt);
				} catch (chainError) {
					// Not a verdict on the product: the client falls back to its own chain read
					console.error('[Verification] Blockchain node unreachable:', chainError);
					return res.status(503).json({ message: 'Verification is temporarily unavailable. Please try again.' });
				}
			}
			if (!matchesOnChain(batch, onChain)) {
				return res.status(404).json({ message: 'Batch enrollment is not complete', code: 'ENROLLMENT_INCOMPLETE', isValid: false });
			}
			batch.status = 'completed';
			batch.isOnBlockchain = true;
			await batch.save();
		}
		// Populate product to check access levels
		await batch.populate('product');
		const product = batch.product as any;

		const userAgent = req.headers['user-agent'] || '';
		const user = (req as any).user;
		const userId = user ? user._id : undefined;

		let latitude: number | undefined;
		let longitude: number | undefined;
		let city, country;

		// Reliability FIX-005: Use local, synchronous lookup first to prevent external API blocking
		if (ip && ip !== 'unknown' && ip !== '::1' && ip !== '127.0.0.1') {
			const pGeo = geoip.lookup(ip);
			if (pGeo) {
				city = pGeo.city;
				country = pGeo.country;
				latitude = pGeo.ll?.[0];
				longitude = pGeo.ll?.[1];
			}
		} else if (ip === '::1' || ip === '127.0.0.1') {
			city = 'Local Development';
			country = 'Internal Network';
		}

		// Calculate Suspiciousness using the history of scans
		const suspiciousResult = await calculateSuspiciousness(batch._id, unitIndex, ip, latitude, longitude);

		if (suspiciousResult.isSuspicious) {
			console.log(`\x1b[33m[Verification]\x1b[0m Flagged Suspicious | Reason: ${suspiciousResult.reason} | Batch: ${batch.batchNumber} | Unit: #${unitIndex+1}`);
		}

		// Attempt to record a unique scan
		let newCount = await Scan.countDocuments({ batch: batch._id, unitIndex });
		try {
			// Require frontend to send visitorId (UUID). Fallback if old client.
			const queryVisitorId = visitorId || `legacy-${ip}`;

			const existingScan = await Scan.findOne({
				batch: batch._id,
				unitIndex,
				visitorId: queryVisitorId,
			});

			if (!existingScan) {
				// Record new unique scan
				const newScan = await Scan.create({
					batch: batch._id,
					manufacturer: batch.createdBy, // Essential for fast analytics
					unitIndex,
					visitorId: queryVisitorId,
					user: userId,
					ip,
					userAgent,
					latitude,
					longitude,
					city,
					country,
					isSuspicious: suspiciousResult.isSuspicious,
					suspiciousReason: suspiciousResult.reason || undefined,
				});

				// We no longer update the batch model for scan counts per user instruction.
				// The Scan collection is the solo source of truth.
				newCount += 1;

				// Repeat scans do not alert again, and one unit alerts at most once a day
				if (suspiciousResult.isSuspicious) {
					try {
						await sendNotification({
							user: batch.createdBy.toString(),
							type: 'suspicious_scan',
							title: 'Suspicious Scan Detected',
							message: `A suspicious scan was flagged for ${batch.productName} (Batch: ${batch.batchNumber}). Reason: ${suspiciousResult.reason}`,
							link: `/manufacturer/batches/${batch._id}`,
							metadata: {
								batchId: batch._id,
								productId: batch.product,
								unitKey: `${batch._id}:${unitIndex}`,
								ip,
								medicineName: batch.productName,
								batchNumber: batch.batchNumber,
								reason: suspiciousResult.reason
							},
							throttle: { window: 'daily', key: 'unitKey' }
						});
					} catch (notifError) {
						console.error('Error creating suspicious scan notification:', notifError);
					}
				}

				console.log(`\x1b[32m[Verification]\x1b[0m New Unique Scan Saved | ID: ${newScan._id} | Location: ${city || 'Unknown'}, ${country || 'Unknown'} | Risk: ${newScan.isSuspicious ? 'HIGH' : 'Safe'}`);

				// Check for scan milestones (100, 500, 1000, etc.)
				const totalScans = await Scan.countDocuments({ batch: batch._id });
				const milestones = [100, 500, 1000, 5000, 10000];
				
				if (milestones.includes(totalScans)) {
					try {
						await sendNotification({
							user: batch.createdBy.toString(),
							type: 'scan_milestone',
							title: 'Scan Milestone Reached',
							message: `Batch ${batch.batchNumber} has reached ${totalScans} total scans!`,
							link: `/manufacturer/batches/${batch._id}`,
							metadata: {
								batchId: batch._id,
								productId: batch.product,
								medicineName: batch.productName,
								batchNumber: batch.batchNumber,
								scanCount: totalScans
							}
						});
					} catch (milestoneError) {
						console.error('Error creating milestone notification:', milestoneError);
					}
				}
			} else {
				console.log(`\x1b[2m[Verification]\x1b[0m Repeat Scan (Visitor: ${queryVisitorId.substring(0,8)}...) | Location: ${city || 'Unknown'}`);
			}
		} catch (scanError) {
			console.error('Unique scan tracking error:', scanError);
		}

		// Filter images for customer visibility based on Product settings
		let filteredImages = [];
		const accessLevel = product?.imageAccessLevel || 'public';

		if (accessLevel === 'public' || accessLevel === 'verified_only') {
			const customerVisibleIndices = batch.customerVisibleImages || [];
			filteredImages = customerVisibleIndices.length > 0 
				? customerVisibleIndices.map((idx: number) => batch.images[idx]).filter((img: string) => !!img)
				: batch.images;
		} else {
			// internal_only: hide images from consumer verification view
			filteredImages = [];
		}

		// Trigger background blockchain synchronization without awaiting it
		syncRecallState(batch).catch(err => console.error('[Background Sync] Error:', err));

		const expired = isExpired(batch.expiryDate);

		res.json({
			isValid: !batch.isRecalled && !expired,
			isExpired: expired,
			product: {
				// Masked: productId, categories, totalUnits NOT sent to customer
				productName: batch.productName,
				brand: batch.brand,
				batchNumber: batch.batchNumber,
				manufactureDate: batch.manufactureDate,
				expiryDate: batch.expiryDate,
				images: filteredImages,
				unitIndex,
				unitNumber: unitIndex + 1,
				description: batch.description || product?.description || '',
				composition: product?.composition || '',
			},
			scanCount: newCount,
			isRecalled: batch.isRecalled,
			blockchainHash: batch.blockchainHash,
			isSuspicious: suspiciousResult.isSuspicious,
			suspiciousReason: suspiciousResult.reason,
		});
	} catch (error) {
		console.error('Verify scan error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

/**
 * Confirms a recall or restore on the blockchain before claiming it. The transaction
 * is already mined when the browser calls this, so an unconfirmed one is checked again
 * by the reconciliation job, which then notifies the customers.
 */
const confirmRecallState = async (batch: IBatch, isRecalled: boolean, txHash: string | undefined, res: Response) => {
	const later = 'Customers will be notified once the server can confirm it.';
	const state = isRecalled ? 'recalled' : 'restored';
	let onChain: OnChainBatch | null;
	try {
		onChain = await syncRecallState(batch, { fresh: true, txHash });
	} catch (error) {
		console.error('[Blockchain Sync] Could not confirm recall state:', error);
		await Batch.updateOne({ _id: batch._id }, { recallCheckPending: true });
		return res.status(503).json({ message: `The server could not reach the blockchain to confirm this. ${later}`, code: 'CHAIN_UNREACHABLE' });
	}
	if (onChain?.isRecalled !== isRecalled) {
		await Batch.updateOne({ _id: batch._id }, { recallCheckPending: true });
		return res.status(409).json({ message: `The blockchain does not show this batch as ${state} yet. ${later}`, code: 'NOT_CONFIRMED' });
	}
	return res.json({ message: `Batch ${state} successfully`, batch });
};

// POST /api/batches/:batchNumber/recall — Recall a batch
export const recallBatch = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;
		const { transactionHash } = req.body; // Capture the latest hash from blockchain

		let batch: IBatch | null;
		if (mongoose.isValidObjectId(batchNumber)) {
			batch = await Batch.findOne({
				$or: [{ _id: batchNumber }, { batchNumber }],
				createdBy: userId,
			});
		} else {
			batch = await Batch.findOne({ batchNumber, createdBy: userId });
		}

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		// Only the creator can recall
		if (batch.createdBy.toString() !== (req as any).user?.id) {
			return res.status(403).json({ message: 'Not authorized to recall this batch' });
		}

		return await confirmRecallState(batch, true, transactionHash, res);
	} catch (error) {
		console.error('Recall batch error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// POST /api/batches/:batchNumber/restore — Restore a recalled batch
export const restoreBatch = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;
		const { transactionHash } = req.body; // Capture the latest hash from blockchain

		let batch: IBatch | null;
		if (mongoose.isValidObjectId(batchNumber)) {
			batch = await Batch.findOne({
				$or: [{ _id: batchNumber }, { batchNumber }],
				createdBy: userId,
			});
		} else {
			batch = await Batch.findOne({ batchNumber, createdBy: userId });
		}

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		// Only the creator can restore
		if (batch.createdBy.toString() !== (req as any).user?.id) {
			return res.status(403).json({ message: 'Not authorized to restore this batch' });
		}

		return await confirmRecallState(batch, false, transactionHash, res);
	} catch (error) {
		console.error('Restore batch error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// GET /api/batches/:batchNumber/pdf — Generate and download a PDF label sheet
export const getBatchPDF = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;

		let batch;
		if (mongoose.isValidObjectId(batchNumber)) {
			batch = await Batch.findOne({
				$or: [{ _id: batchNumber }, { batchNumber }],
				createdBy: userId,
			}).populate('product');
		} else {
			batch = await Batch.findOne({ batchNumber, createdBy: userId }).populate('product');
		}

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		// Ensure we have current QR settings from the product with sensible defaults
		const productSettings = ((batch as any).product as any)?.qrSettings || {};
		const settings = {
			qrSize: productSettings.qrSize || 20,
			showProductName: productSettings.showProductName !== false,
			showUnitIndex: productSettings.showUnitIndex !== false,
			showBatchNumber: productSettings.showBatchNumber !== false,
			columns: productSettings.columns || 4, // pdfService will cap this safely
			labelPadding: productSettings.labelPadding || 5
		};

		const parts = Math.max(1, Math.ceil(batch.quantity / pdfService.MAX_LABELS_PER_PDF));
		const part = parseInt(req.query.part as string) || 1;
		if (part < 1 || part > parts) {
			return res.status(400).json({ message: `part must be between 1 and ${parts}` });
		}
		const suffix = parts > 1 ? `-part-${part}-of-${parts}` : '';

		// Set response headers for PDF download
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', `attachment; filename=batch-${batch.batchNumber}-labels${suffix}.pdf`);

		// Generate and stream directly to response
		await pdfService.generateBatchPDF(batch, settings, res, part);
	} catch (error) {
		console.error('Generate PDF error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};


// GET /api/batches/:batchNumber/scan-details — Get detailed scan records for a specific batch
export const getBatchScanDetails = async (req: Request, res: Response) => {
	try {
		const userId = (req as any).user?.id;
		const batchNumber = req.params.batchNumber as string;

		// Verify batch ownership
		let batch: IBatch | null;
		if (mongoose.isValidObjectId(batchNumber)) {
			batch = await Batch.findOne({
				$or: [{ _id: batchNumber }, { batchNumber }],
				createdBy: userId,
			});
		} else {
			batch = await Batch.findOne({ batchNumber, createdBy: userId });
		}

		if (!batch) {
			return res.status(404).json({ message: 'Batch not found' });
		}

		const batchId = batch._id;

		// Get scan records
		const scans = await Scan.find({ batch: batchId })
			.sort({ createdAt: -1 })
			.limit(100); // Limit to top 100 recent scans for deep dive

		const totalScans = await Scan.countDocuments({ batch: batchId });

		res.json({ scans, batch: {
			batchNumber: batch.batchNumber,
			productName: batch.productName,
			totalScans
		} });
	} catch (error) {
		console.error('Error fetching batch scan details:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};

// DELETE /api/batches/:id — Delete a batch (especially for cancelling drafts)
export const deleteBatch = async (req: Request, res: Response) => {
	try {
		const { id } = req.params;
		const userId = (req as any).user?.id;

		const batch = await Batch.findOne({ _id: id, createdBy: userId });
		if (!batch) {
			return res.status(404).json({ message: 'Batch not found.' });
		}

		// Security check: only the creator can delete
		if (batch.createdBy.toString() !== userId) {
			return res.status(403).json({ message: 'Not authorized to delete this batch.' });
		}

		// Only allow deleting pending drafts
		if (batch.status !== 'pending') {
			return res.status(400).json({ 
				message: 'Only pending draft batches can be cancelled. Completed batches must be recalled via blockchain if necessary.' 
			});
		}

		await Batch.findByIdAndDelete(id);

		res.json({ message: 'Batch draft cancelled successfully.' });
	} catch (error) {
		console.error('Delete batch error:', error);
		res.status(500).json({ message: 'Internal server error' });
	}
};
