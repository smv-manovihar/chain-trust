import Batch from '../models/batch.model.js';
import Product from '../models/product.model.js';
import { isAnchored } from './blockchain.service.js';

/**
 * Reconciliation Service
 * 
 * Handles distributed atomicity failures by syncing "pending" states 
 * with the blockchain and cleaning up orphaned storage assets.
 */

/**
 * Periodically checks for "pending" batches that might have succeeded on-chain
 * but failed to update the backend status (e.g. browser close, network drop).
 */
export const reconcilePendingBatches = async () => {
	try {
		console.log('[Reconciliation] Starting Pending Batch Sweep...');
		
		// Find batches stuck in 'pending' status for more than 1 hour
		const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
		const pendingBatches = await Batch.find({
			status: 'pending',
			// Drafts without a salt were never submitted to the blockchain
			batchSalt: { $exists: true, $ne: null },
			createdAt: { $lt: oneHourAgo }
		});

		console.log(`[Reconciliation] Found ${pendingBatches.length} pending batches to verify.`);

		// A batch that is not on-chain stays pending: the user may still submit it,
		// and an unreachable node looks the same as a missing batch.
		for (const batch of pendingBatches) {
			if (await isAnchored(batch)) {
				console.log(`[Reconciliation] Found batch ${batch.batchNumber} on-chain. Finalizing...`);
				batch.status = 'completed';
				batch.isOnBlockchain = true;
				// blockchainHash might still be missing if we didn't capture it from the event,
				// but the batch is now officially active in our system.
				await batch.save();
			}
		}
	} catch (error) {
		console.error('[Reconciliation] Batch sweep failed:', error);
	}
};

/**
 * Cleans up "pending" products that were never finalized.
 * Since products don't have an on-chain component, we purge stale pending 
 * records and their associated S3 images to prevent storage leaks.
 */
export const reconcilePendingProducts = async () => {
	try {
		console.log('[Reconciliation] Starting Pending Product Cleanup...');
		
		// Find products stuck in 'pending' status for more than 4 hours
		const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);
		const staleProducts = await Product.find({
			status: 'pending',
			createdAt: { $lt: fourHoursAgo }
		});

		console.log(`[Reconciliation] Found ${staleProducts.length} stale pending products.`);

		for (const product of staleProducts) {
			// [FIX-004] NON-DESTRUCTIVE: We no longer purge stale products.
			// They are treated as persistent drafts. We only log their presence.
			console.log(`[Reconciliation] Identified stale draft: ${product.name} (${product.id})`);
		}
	} catch (error) {
		console.error('[Reconciliation] Product audit failed:', error);
	}
};

export default {
	reconcilePendingBatches,
	reconcilePendingProducts
};
