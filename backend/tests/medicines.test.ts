import './helpers/env.js';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chain } from './helpers/chain.js';
import { clearDB, skipWithoutMongod, startDB, stopDB } from './helpers/db.js';
import { addUser, bucket, Client, login, startApp, stopApp, storedTypes } from './helpers/app.js';
import { deriveUnitHash } from './helpers/units.js';
import { deleteUnusedProductImages } from '../controllers/product.controller.js';
import { retryUnconfirmedRecalls } from '../services/batch-state.service.js';
import { reconcilePendingBatches } from '../services/reconciliation.service.js';
import Batch from '../models/batch.model.js';
import CabinetItem from '../models/cabinet.model.js';
import Notification from '../models/notification.model.js';
import Prescription from '../models/prescription.model.js';
import Product from '../models/product.model.js';
import Scan from '../models/scan.model.js';

const SALT = 'ab'.repeat(32);
const DAY = 24 * 60 * 60 * 1000;

const addProduct = (createdBy: unknown, fields: object = {}) =>
	Product.create({ name: 'Aspirin', productId: 'p1', brand: 'Acme', categories: ['pain'], createdBy, images: [], ...fields });

const addBatch = async (createdBy: unknown, fields: object = {}) =>
	Batch.create({
		product: (await addProduct(createdBy))._id, productName: 'Aspirin', productId: 'p1', brand: 'Acme',
		batchNumber: 'B1', batchSalt: SALT, quantity: 10, manufactureDate: new Date(),
		expiryDate: new Date(Date.now() + 100 * DAY), status: 'completed', createdBy, ...fields,
	});

const scan = (code: string, visitorId = 'v1', headers: Record<string, string> = {}, ip?: string) =>
	new Client().call('POST', '/batches/verify-scan', { salt: code, visitorId }, { headers, ip });

describe('medicines', { skip: skipWithoutMongod }, () => {
	let manufacturer: any;
	let customer: any;
	before(async () => {
		await startDB();
		await startApp();
	});
	beforeEach(async () => {
		await clearDB();
		bucket.clear();
		chain.down = false;
		chain.batches.clear();
		manufacturer = await addUser({ email: 'm@example.com', role: 'manufacturer' });
		customer = await addUser();
	});
	after(async () => {
		await stopApp();
		await stopDB();
	});

	describe('verify-scan', () => {
		test('a completed batch is valid, with or without the hash part', async () => {
			await addBatch(manufacturer._id);
			for (const code of [`${SALT}:3:${deriveUnitHash(SALT, 3)}`, `${SALT}:3`]) {
				const { status, body } = await scan(code);
				assert.deepEqual([status, body.isValid, body.product.unitNumber], [200, true, 4]);
			}
		});

		test('a rejected code says why', async () => {
			await addBatch(manufacturer._id);
			for (const [code, reason] of [
				[`${'cd'.repeat(32)}:0`, 'BATCH_UNKNOWN'],
				[`${SALT}:3:${deriveUnitHash(SALT, 4)}`, 'HASH_MISMATCH'],
				[`${SALT}:10`, 'UNIT_OUT_OF_RANGE'],
				[SALT, 'INVALID_CODE'],
			]) {
				const { status, body } = await scan(code);
				assert.deepEqual([status, body.code], [404, reason]);
			}
		});

		test('recalled and expired batches are not valid', async () => {
			const batch = await addBatch(manufacturer._id, { expiryDate: new Date(Date.now() - 2 * DAY) });
			let { body } = await scan(`${SALT}:0`);
			assert.deepEqual([body.isValid, body.isExpired], [false, true]);
			await Batch.updateOne({ _id: batch._id }, { expiryDate: new Date(Date.now() + DAY), isRecalled: true });
			({ body } = await scan(`${SALT}:0`));
			assert.deepEqual([body.isValid, body.isRecalled], [false, true]);
		});

		test('a pending batch only counts once the chain confirms it', async () => {
			const batch = await addBatch(manufacturer._id, { status: 'pending' });
			assert.equal((await scan(`${SALT}:0`)).body.code, 'ENROLLMENT_INCOMPLETE');
			chain.down = true;
			assert.equal((await scan(`${SALT}:0`)).status, 503);
			chain.down = false;
			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10 });
			assert.equal((await scan(`${SALT}:0`)).body.isValid, true);
			assert.equal((await Batch.findById(batch._id))!.status, 'completed');
		});

		test('the client cannot choose its address or location', async () => {
			await addBatch(manufacturer._id);
			await scan(`${SALT}:0`, 'v1', { 'X-Client-IP': '8.8.8.8', 'X-Forwarded-For': '8.8.8.8, 10.9.9.9' });
			const saved = (await Scan.findOne())!;
			assert.equal(saved.ip, '10.9.9.9');
			assert.equal(saved.latitude, undefined);
		});

		test('a suspicious unit alerts the manufacturer once a day', async () => {
			await addBatch(manufacturer._id);
			for (let i = 0; i < 8; i++) await scan(`${SALT}:0`, `v${i}`);
			assert.equal(await Notification.countDocuments({ type: 'suspicious_scan' }), 1);
		});
	});

	describe('enrollment', () => {
		const body = (product: any, status: string) => ({
			productRef: product._id, batchNumber: 'B1', quantity: 10, manufactureDate: new Date(), batchSalt: SALT, status,
		});

		test('completed is refused until the chain holds the same batch', async () => {
			const product = await addProduct(manufacturer._id);
			const client = await login('m@example.com');
			assert.equal((await client.post('/batches', body(product, 'completed'))).status, 409);
			const draft = (await client.post('/batches', body(product, 'pending'))).body.batch;
			const finalize = () => client.call('PUT', `/batches/${draft._id}`, { status: 'completed' });
			const patch = () => client.call('PATCH', `/batches/${draft._id}/status`, { status: 'completed' });

			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 5 });
			assert.deepEqual([(await finalize()).status, (await patch()).status], [409, 409]);
			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10 });
			const done = await finalize();
			assert.deepEqual([done.status, done.body.batch.status, done.body.batch.isOnBlockchain], [200, 'completed', true]);
		});

		test('a completed batch accepts its own dates and refuses other ones', async () => {
			const batch = await addBatch(manufacturer._id);
			const client = await login('m@example.com');
			const update = (body: object) => client.call('PUT', `/batches/${batch._id}`, body);
			const same = { manufactureDate: batch.manufactureDate, expiryDate: batch.expiryDate, quantity: '10', product: batch.product };
			assert.equal((await update({ ...same, description: 'new' })).status, 200);
			assert.equal((await Batch.findById(batch._id))!.description, 'new');
			assert.equal((await update({ expiryDate: new Date(batch.expiryDate.getTime() + DAY) })).status, 400);
			assert.equal((await update({ quantity: 11 })).status, 400);
		});

		test('reconciliation keeps drafts and completes anchored batches', async () => {
			const old = { status: 'pending', createdAt: new Date(Date.now() - 3 * DAY) };
			const anchored = await addBatch(manufacturer._id, old);
			const product = anchored.product;
			const draft = await Batch.create({ product, productName: 'A', productId: 'p1', brand: 'Acme', createdBy: manufacturer._id, ...old });
			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10 });
			await reconcilePendingBatches();
			assert.equal((await Batch.findById(anchored._id))!.status, 'completed');
			assert.equal((await Batch.findById(draft._id))!.status, 'pending');
		});
	});

	describe('My Medicines', () => {
		const verified = { name: 'Aspirin', brand: 'Acme', productId: 'p1', batchNumber: 'B1', salt: `${SALT}:0` };

		test('a saved medicine is linked to its batch and hears about a recall', async () => {
			const batch = await addBatch(manufacturer._id);
			const client = await login();
			assert.equal((await client.post('/cabinet/add', verified)).status, 201);
			assert.equal(String((await CabinetItem.findOne())!.batchId), String(batch._id));

			// Saved by an older version, without the link
			const older = await addUser({ email: 'older@example.com' });
			await CabinetItem.create({ ...verified, userId: older._id, isUserAdded: false });

			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10, isRecalled: true });
			await (await login('m@example.com')).post('/batches/B1/recall');
			assert.equal(await Notification.countDocuments({ type: 'batch_recall' }), 2);
		});

		test('an unconfirmed recall is not announced, and is picked up later exactly once', async () => {
			await addBatch(manufacturer._id);
			await (await login()).post('/cabinet/add', verified);
			const client = await login('m@example.com');
			const recall = () => client.post('/batches/B1/recall', { transactionHash: '0x1' });
			const state = async () => [(await Batch.findOne())!.isRecalled, await Notification.countDocuments({ type: 'batch_recall' })];

			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10 });
			assert.equal((await recall()).status, 409);
			chain.down = true;
			assert.equal((await recall()).status, 503);
			await retryUnconfirmedRecalls();
			assert.deepEqual(await state(), [false, 0]);

			chain.down = false;
			chain.batches.set(SALT, { batchNumber: 'B1', quantity: 10, isRecalled: true });
			await Promise.all([retryUnconfirmedRecalls(), retryUnconfirmedRecalls()]);
			await retryUnconfirmedRecalls();
			assert.deepEqual(await state(), [true, 1]);
			assert.equal((await Batch.findOne())!.recallCheckPending, false);
		});

		test('removing a medicine only deletes files the user uploaded', async () => {
			const own = `customer-uploads/${customer._id}/a.png`;
			const foreign = `customer-uploads/${manufacturer._id}/a.png`;
			bucket.add(own).add(foreign).add('products/p.png');
			const item = await CabinetItem.create({
				...verified, userId: customer._id, isUserAdded: false,
				images: [own, foreign, 'products/p.png'].map(key => `/api/media/${key}`),
			});
			assert.equal((await (await login()).call('DELETE', `/cabinet/${item._id}`)).status, 200);
			assert.deepEqual([...bucket], [foreign, 'products/p.png']);
		});

		test('removing a prescription does not delete a file of someone else', async () => {
			bucket.add('products/p.png');
			const prescription = await Prescription.create({ userId: customer._id, url: '/api/media/products/p.png', label: 'x' });
			await (await login()).call('DELETE', `/cabinet/prescriptions/${prescription._id}`);
			assert.deepEqual([...bucket], ['products/p.png']);
		});

		test('images and prescription files must be own uploads', async () => {
			const client = await login();
			const foreign = `/api/media/customer-uploads/${manufacturer._id}/a.png`;
			assert.equal((await client.post('/cabinet/add', { name: 'M', brand: 'B', isUserAdded: true, images: [foreign] })).status, 400);
			assert.equal((await client.post('/cabinet/prescriptions/upload', { url: foreign, label: 'x' })).status, 400);
		});

		test('prescriptions of another user cannot be linked', async () => {
			const theirs = await Prescription.create({ userId: manufacturer._id, url: 'u', label: 'private', content: 'secret' });
			const mine = await Prescription.create({ userId: customer._id, url: 'u', label: 'mine' });
			const client = await login();
			const ids = [theirs, mine].map(p => String(p._id));
			const { body } = await client.post('/cabinet/add', { name: 'M', brand: 'B', isUserAdded: true, prescriptionIds: ids });
			assert.deepEqual(body.item.prescriptionIds, [String(mine._id)]);
			await client.call('PUT', `/cabinet/${body.item._id}`, { prescriptionIds: ids });
			assert.deepEqual((await client.get(`/cabinet/${body.item._id}`)).body.item.prescriptionIds.map((p: any) => p.label), ['mine']);
		});

		test('a streak can only be refreshed by its owner or an internal call', async () => {
			const item = await CabinetItem.create({ ...verified, userId: manufacturer._id, isUserAdded: false, currentStreak: 7 });
			const path = `/cabinet/refresh-streak/${item._id}`;
			const streak = async () => (await CabinetItem.findById(item._id))!.currentStreak;
			await (await login()).post(path);
			assert.equal(await streak(), 7);
			assert.equal((await new Client().call('POST', path, {}, { headers: { 'X-Internal-Secret': 'wrong' } })).status, 401);
			await new Client().call('POST', path, {}, { headers: { 'X-Internal-Secret': 'test-internal-key' } });
			assert.equal(await streak(), 0);
		});

		test('search input is matched literally', async () => {
			await CabinetItem.create({ ...verified, userId: customer._id, isUserAdded: true });
			const client = await login();
			assert.equal((await client.get('/cabinet/list?search=.*')).body.cabinet.length, 0);
			assert.equal((await client.get('/cabinet/list?search=aspi')).body.cabinet.length, 1);
		});
	});

	test('product images still used elsewhere are kept', async () => {
		const url = '/api/media/products/shared.png';
		bucket.add('products/shared.png').add('products/own.png').add('customer-uploads/x/a.png');
		const first = await addProduct(manufacturer._id, { images: [url] });
		await addProduct(customer._id, { images: [url] });
		await deleteUnusedProductImages([url, '/api/media/products/own.png', '/api/media/customer-uploads/x/a.png'], first._id);
		assert.deepEqual([...bucket], ['products/shared.png', 'customer-uploads/x/a.png']);
	});

	test('the same dose reminder is stored once', async () => {
		const reminder = {
			user: customer._id, type: 'dose_reminder', title: 't', message: 'm', link: '/',
			metadata: { cabinetItemId: customer._id, scheduledDate: '2026-01-01', scheduledTime: '08:00' },
		};
		await Notification.create(reminder);
		await assert.rejects(Notification.create(reminder), { code: 11000 });
		assert.equal((await Notification.findOne())!.metadata!.scheduledDate, '2026-01-01');
		// Notifications without a dose are not limited
		await Notification.create({ ...reminder, metadata: {} });
		await Notification.create({ ...reminder, metadata: {} });
	});

	test('uploads are stored with a type taken from the extension', async () => {
		const client = await login();
		const form = new FormData();
		form.append('images', new Blob(['<script>'], { type: 'text/html' }), 'x.png');
		const { status, body } = await client.post('/media', form);
		assert.equal(status, 200);
		assert.match(body.urls[0], new RegExp(`^/api/media/customer-uploads/${customer._id}/[0-9a-f]+\\.png$`));
		assert.equal(storedTypes.get(body.urls[0].replace('/api/media/', '')), 'image/png');
	});
});
