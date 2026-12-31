import { Web3 } from 'web3';
import { RPC_URL, CONTRACT_ADDRESS } from '../config/blockchain.config.js';
import ChainTrustABI from '../contracts/ChainTrust.json' with { type: 'json' };

let web3: Web3;
let contract: any;

/**
 * Initialize Web3 and the Contract instance
 */
const initWeb3 = () => {
	if (!web3) {
		web3 = new Web3(RPC_URL);
	}
	if (!contract) {
		contract = new web3.eth.Contract(ChainTrustABI as any, CONTRACT_ADDRESS);
	}
	return { web3, contract };
};

/**
 * Ensures a string is formatted as a 32-byte hex for the contract.
 */
const formatBytes32 = (hex: string): string => {
	const cleanHex = hex.startsWith('0x') ? hex : `0x${hex}`;
	// Web3.js 4.x utility for padding
	return web3.utils.padRight(cleanHex, 64);
};

export interface OnChainBatch {
	productId: string;
	productName: string;
	brand: string;
	batchNumber: string;
	batchSalt: string;
	manufactureDate: string;
	expiryDate: string;
	quantity: string;
	manufacturer: string;
	isRecalled: boolean;
	exists: boolean;
}

/** Reads a batch from the blockchain: null when it is not there, throws when the node cannot answer. */
export const readOnChainBatch = async (batchSalt: string): Promise<OnChainBatch | null> => {
	const { contract } = initWeb3();
	const saltBytes32 = formatBytes32(batchSalt);
	
	let batchData: any;
	try {
		batchData = await contract.methods.getBatch(saltBytes32).call();
	} catch (error: any) {
		// The contract reverts for an unknown salt; anything else is a node problem
		if (error?.name === 'ContractExecutionError') return null;
		throw error;
	}
	
	if (!batchData || !batchData.exists) {
		return null;
	}

	return {
		productId: batchData.productId,
		productName: batchData.productName,
		brand: batchData.brand,
		batchNumber: batchData.batchNumber,
		batchSalt: batchData.batchSalt,
		manufactureDate: batchData.manufactureDate.toString(),
		expiryDate: batchData.expiryDate.toString(),
		quantity: batchData.quantity.toString(),
		manufacturer: batchData.manufacturer,
		isRecalled: !!batchData.isRecalled,
		exists: !!batchData.exists,
	};
};

/** Same, but treats an unreachable node like a missing batch. */
export const getOnChainBatch = async (batchSalt: string): Promise<OnChainBatch | null> => {
	try {
		return await readOnChainBatch(batchSalt);
	} catch (error) {
		console.error('[Blockchain Service] Error fetching batch:', error);
		return null;
	}
};

/** True when the chain holds this batch with the same batch number and quantity. */
export const matchesOnChain = (
	batch: { batchSalt?: string; batchNumber?: string; quantity?: number },
	onChain: OnChainBatch | null,
): boolean =>
	!!onChain?.exists &&
	/^[0-9a-f]{64}$/i.test(batch.batchSalt ?? '') &&
	onChain.batchNumber === batch.batchNumber &&
	Number(onChain.quantity) === Number(batch.quantity);

export const isAnchored = async (
	batch: { batchSalt?: string; batchNumber?: string; quantity?: number },
): Promise<boolean> =>
	!!batch.batchSalt && matchesOnChain(batch, await getOnChainBatch(batch.batchSalt));
