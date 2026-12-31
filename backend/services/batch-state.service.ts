import NodeCache from 'node-cache';
import Batch, { IBatch } from '../models/batch.model.js';
import CabinetItem from '../models/cabinet.model.js';
import { readOnChainBatch, type OnChainBatch } from './blockchain.service.js';
import { sendBulkNotifications } from './notification.service.js';
import { escapeRegex } from '../utils/regex.util.js';

// [FIX-007] Initialize Blockchain Cache: 5-minute TTL (300 seconds)
const blockchainCache = new NodeCache({ stdTTL: 300, checkperiod: 60 });

// Saved verified medicines of a batch, including ones saved without a batchId
const cabinetItemsForBatch = (batch: IBatch) => ({
	isUserAdded: false,
	$or: [
		{ batchId: batch._id },
		...(batch.batchSalt ? [{ salt: { $regex: `^${escapeRegex(batch.batchSalt)}:` } }] : []),
	],
});

/** Tells everyone who saved this batch that it was recalled or restored. */
const notifyRecallState = async (batch: IBatch, isRecalled: boolean) => {
	try {
		const items = await CabinetItem.find(cabinetItemsForBatch(batch));
		await sendBulkNotifications(items.map(item => ({
			user: item.userId.toString(),
			type: isRecalled ? 'batch_recall' as const : 'batch_restored' as const,
			title: isRecalled ? 'Safety Recall Alert' : 'Medicine Safety Update',
			message: isRecalled
				? `The product "${item.name}" (Batch: ${item.batchNumber}) has been recalled by the manufacturer for safety reasons. Please discontinue use immediately and contact your pharmacy.`
				: `The product "${item.name}" (Batch: ${item.batchNumber}) has been restored. The manufacturer has resolved the previous safety concerns.`,
			link: `/customer/cabinet/${item._id}`,
			metadata: {
				batchId: batch._id,
				productId: batch.product,
				cabinetItemId: item._id,
				medicineName: item.name,
				batchNumber: item.batchNumber,
			},
		})));
	} catch (error) {
		console.error('Error creating recall state notifications:', error);
	}
};

/**
 * Copies the recall flag from the blockchain to the database. Whichever request or job
 * first sees a change also notifies the customers, so an alert is neither lost nor doubled.
 * Throws when the blockchain cannot be read.
 */
export const syncRecallState = async (
	batch: IBatch,
	{ fresh = false, txHash }: { fresh?: boolean; txHash?: string } = {},
): Promise<OnChainBatch | null> => {
	const cacheKey = `bc_${batch.batchSalt}`;
	let onChain = fresh ? undefined : blockchainCache.get<OnChainBatch>(cacheKey);
	if (!onChain) {
		onChain = (await readOnChainBatch(batch.batchSalt)) ?? undefined;
		if (!onChain) return null;
		blockchainCache.set(cacheKey, onChain);
	}

	const { isRecalled } = onChain;
	const changed = await Batch.findOneAndUpdate({ _id: batch._id, isRecalled: { $ne: isRecalled } }, { isRecalled });
	batch.isRecalled = isRecalled;
	if (txHash && batch.blockchainHash !== txHash) {
		batch.blockchainHash = txHash;
		await Batch.updateOne({ _id: batch._id }, { blockchainHash: txHash });
	}
	if (changed) {
		console.log(`[Blockchain Sync] Batch ${batch.batchNumber} is now ${isRecalled ? 'recalled' : 'active'}.`);
		await notifyRecallState(batch, isRecalled);
	}
	return onChain;
};

/** Repeats recall and restore checks that the endpoint could not confirm. */
export const retryUnconfirmedRecalls = async () => {
	for (const batch of await Batch.find({ recallCheckPending: true })) {
		try {
			await syncRecallState(batch, { fresh: true });
			await Batch.updateOne({ _id: batch._id }, { recallCheckPending: false });
		} catch (error) {
			console.error(`[Reconciliation] Recall state of batch ${batch.batchNumber} is still unknown:`, error);
		}
	}
};
