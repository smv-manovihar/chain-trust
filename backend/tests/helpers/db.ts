import './env.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/** Database tests run a private mongod on a temporary folder. Set MONGOD_BIN if it is not found. */
const findMongod = (): string | null => {
	const exe = process.platform === 'win32' ? 'mongod.exe' : 'mongod';
	const installed = 'C:/Program Files/MongoDB/Server';
	const candidates = [
		process.env.MONGOD_BIN,
		...(process.env.PATH ?? '').split(path.delimiter).map(dir => path.join(dir, exe)),
		...(existsSync(installed) ? readdirSync(installed).map(v => path.join(installed, v, 'bin', exe)) : []),
	];
	return candidates.find(file => file && existsSync(file)) ?? null;
};

export const mongod = findMongod();
export const skipWithoutMongod = mongod ? false : 'mongod not found; set MONGOD_BIN to run this test';

const freePort = () => new Promise<number>(resolve => {
	const probe = net.createServer().listen(0, '127.0.0.1', () => {
		const { port } = probe.address() as AddressInfo;
		probe.close(() => resolve(port));
	});
});

let child: ChildProcess | undefined;
let folder: string | undefined;

export const startDB = async () => {
	folder = mkdtempSync(path.join(os.tmpdir(), 'chaintrust-test-'));
	const port = await freePort();
	child = spawn(mongod!, ['--dbpath', folder, '--port', String(port), '--bind_ip', '127.0.0.1'], { stdio: 'ignore' });
	await mongoose.connect(`mongodb://127.0.0.1:${port}/chaintrust-test`, { serverSelectionTimeoutMS: 30000 });
	await Promise.all(Object.values(mongoose.models).map(model => model.init()));
};

export const clearDB = () =>
	Promise.all(Object.values(mongoose.connection.collections).map(collection => collection.deleteMany({})));

export const stopDB = async () => {
	await mongoose.disconnect();
	if (child) {
		const exited = new Promise(resolve => child!.once('exit', resolve));
		child.kill();
		await exited;
	}
	if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
