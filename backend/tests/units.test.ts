import './helpers/env.js';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { matchesOnChain, type OnChainBatch } from '../services/blockchain.service.js';
import { generateBatchPDF, MAX_LABELS_PER_PDF } from '../services/pdf.service.js';
import { isExpired } from '../utils/expiry.util.js';
import { getTriggerDate, isOccurrenceOnDay } from '../utils/medicine.util.js';
import { escapeRegex } from '../utils/regex.util.js';
import { safeReturnPath } from '../utils/return-path.util.js';
import { ownUploadKey } from '../utils/upload-key.util.js';

const solc = createRequire(import.meta.url)('solc');
const ROOT = new URL('../../', import.meta.url);

test('a reminder set up earlier fires at its time today', () => {
	const now = new Date('2026-03-10T08:00:00Z');
	const created = new Date('2026-01-31T08:05:00Z');
	assert.equal(getTriggerDate(created, 0, now).toISOString(), '2026-03-10T08:05:00.000Z');
	assert.equal(getTriggerDate(created, 10, now).toISOString(), '2026-03-10T07:55:00.000Z');
});

test('reminder frequency rules', () => {
	const time = new Date('2026-03-02T08:00:00Z'); // a Monday
	const due = (rule: object, day: string) => isOccurrenceOnDay({ time, ...rule }, new Date(`${day}T08:00:00Z`));
	assert.equal(due({ frequencyType: 'daily' }, '2026-03-05'), true);
	assert.equal(due({ frequencyType: 'weekly', daysOfWeek: [1] }, '2026-03-09'), true);
	assert.equal(due({ frequencyType: 'weekly', daysOfWeek: [1] }, '2026-03-10'), false);
	assert.equal(due({ frequencyType: 'interval_days', interval: 3 }, '2026-03-05'), true);
	assert.equal(due({ frequencyType: 'interval_days', interval: 3 }, '2026-03-06'), false);
});

test('a medicine is usable through its expiry date', () => {
	const expiry = new Date('2026-03-10T00:00:00Z');
	assert.equal(isExpired(expiry, new Date('2026-03-10T20:00:00Z')), false);
	assert.equal(isExpired(expiry, new Date('2026-03-11T00:00:00Z')), true);
	assert.equal(isExpired(null), false);
});

test('regex input is escaped', () => {
	assert.equal(new RegExp(escapeRegex('a.(b)*')).test('a.(b)*'), true);
	assert.equal(new RegExp(escapeRegex('.*')).test('anything'), false);
});

test('return paths stay on this site', () => {
	assert.equal(safeReturnPath('/customer?tab=x'), '/customer?tab=x');
	for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', '', undefined, ['/a']]) {
		assert.equal(safeReturnPath(bad), null);
	}
});

test('only files directly in the own folder count as own uploads', () => {
	assert.equal(ownUploadKey('/api/media/customer-uploads/u1/a.png', 'u1'), 'customer-uploads/u1/a.png');
	for (const bad of [
		'/api/media/customer-uploads/u2/a.png', '/api/media/products/a.png', 'customer-uploads/u1/../u2/a.png',
		'customer-uploads/u1/', 'customer-uploads/u10/a.png', 'https://x/customer-uploads/u1/a.png', null,
	]) {
		assert.equal(ownUploadKey(bad, 'u1'), null);
	}
	assert.equal(ownUploadKey('customer-uploads/undefined/a.png', undefined), null);
});

test('an on-chain batch must match in salt format, number and quantity', () => {
	const batch = { batchSalt: 'ab'.repeat(32), batchNumber: 'B1', quantity: 10 };
	const onChain = { exists: true, batchNumber: 'B1', quantity: '10' } as OnChainBatch;
	assert.equal(matchesOnChain(batch, onChain), true);
	assert.equal(matchesOnChain(batch, null), false);
	assert.equal(matchesOnChain({ ...batch, quantity: 11 }, onChain), false);
	assert.equal(matchesOnChain({ ...batch, batchNumber: 'B2' }, onChain), false);
	assert.equal(matchesOnChain({ ...batch, batchSalt: 'ab' }, onChain), false);
});

test('label sheets come in bounded parts', async () => {
	const pages = async (quantity: number, part: number) => {
		const stream = new PassThrough();
		let size = 0;
		stream.on('data', chunk => (size += chunk.length));
		await generateBatchPDF(
			{ batchNumber: 'B1', batchSalt: 'ab'.repeat(32), productName: 'Aspirin', quantity },
			{ qrSize: 20, columns: 4, labelPadding: 5, showProductName: false, showUnitIndex: false, showBatchNumber: false } as any,
			stream, part,
		);
		return size;
	};
	const twoLabels = await pages(2, 1);
	assert.ok(Math.abs((await pages(MAX_LABELS_PER_PDF + 2, 2)) - twoLabels) < twoLabels / 4);
});

test('both ABI copies match the contract source', () => {
	const input = {
		language: 'Solidity',
		sources: { 'C.sol': { content: readFileSync(new URL('backend/contracts/ChainTrust.sol', ROOT), 'utf8') } },
		settings: { outputSelection: { '*': { '*': ['abi'] } } },
	};
	const compiled = JSON.parse(solc.compile(JSON.stringify(input))).contracts['C.sol'].ChainTrust.abi;
	const sorted = (value: any): any =>
		Array.isArray(value) ? value.map(sorted)
			: value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]))
				: value;
	const canonical = (abi: any[]) => abi.map(entry => JSON.stringify(sorted(entry))).sort();
	for (const copy of ['backend/contracts/ChainTrust.json', 'frontend/api/ChainTrust.json']) {
		assert.deepEqual(canonical(JSON.parse(readFileSync(new URL(copy, ROOT), 'utf8'))), canonical(compiled));
	}
});

describe('startup', () => {
	for (const name of ['JWT_SECRET', 'INTERNAL_API_KEY', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'MONGODB_ADMIN_URI']) {
		test(`fails and names a missing ${name}`, () => {
			const { status, stderr } = spawnSync(
				process.execPath,
				['--import', 'tsx', '-e', "import './config/db.config.js'"],
				{ cwd: new URL('backend/', ROOT), env: { ...process.env, [name]: '' }, encoding: 'utf8' },
			);
			assert.notEqual(status, 0);
			assert.match(stderr, new RegExp(`Missing required environment variable: ${name}`));
		});
	}
});
