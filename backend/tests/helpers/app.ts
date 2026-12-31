import './env.js';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import { hash } from 'bcrypt';
import transporter from '../../config/nodemailer.config.js';
import { s3Client } from '../../services/s3.service.js';
import User from '../../models/user.model.js';
import authRouter from '../../routers/auth.router.js';
import userRouter from '../../routers/user.router.js';
import companyRouter from '../../routers/company.router.js';
import productRouter from '../../routers/product.router.js';
import batchRouter from '../../routers/batch.router.js';
import cabinetRouter from '../../routers/cabinet.router.js';
import mediaRouter from '../../routers/media.router.js';

export const mails: { to: string; subject: string; html: string }[] = [];
(transporter as any).sendMail = async (mail: any) => void mails.push(mail);

/** Object keys held by the fake bucket, and the type each upload was stored with. */
export const bucket = new Set<string>();
export const storedTypes = new Map<string, string>();
(s3Client as any).send = async (command: any) => {
	const { Key, Prefix, ContentType } = command.input;
	switch (command.constructor.name) {
		case 'DeleteObjectCommand':
			bucket.delete(Key);
			return {};
		case 'ListObjectsV2Command':
			return { Contents: [...bucket].filter(key => key.startsWith(Prefix)).map(key => ({ Key: key })) };
		case 'PutObjectCommand':
			bucket.add(Key);
			storedTypes.set(Key, ContentType);
			return {};
		default:
			throw new Error(`Unexpected storage call: ${command.constructor.name}`);
	}
};

const app = express();
app.set('trust proxy', 1);
app.use(express.json(), cookieParser());
app.use('/api/auth', authRouter);
app.use('/api/users', userRouter);
app.use('/api/company', companyRouter);
app.use('/api/products', productRouter);
app.use('/api/batches', batchRouter);
app.use('/api/cabinet', cabinetRouter);
app.use('/api/media', mediaRouter);

let server: Server;
export const startApp = () => new Promise<void>(resolve => {
	server = app.listen(0, '127.0.0.1', () => resolve());
});
export const stopApp = () => new Promise(resolve => {
	server.closeAllConnections();
	server.close(resolve);
});

let nextIp = 1;

/** A browser: keeps cookies between calls. Every call comes from a new address unless `ip` is set. */
export class Client {
	cookies = new Map<string, string>();

	async call(method: string, path: string, body?: unknown, options: { ip?: string; headers?: Record<string, string> } = {}) {
		const n = nextIp++;
		const isForm = body instanceof FormData;
		const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${path}`, {
			method,
			redirect: 'manual',
			headers: {
				...(body !== undefined && !isForm && { 'Content-Type': 'application/json' }),
				Cookie: [...this.cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; '),
				'X-Forwarded-For': options.ip ?? `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`,
				...options.headers,
			},
			body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
		});
		for (const line of response.headers.getSetCookie()) {
			const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!;
			if (value) this.cookies.set(name, decodeURIComponent(value));
			else this.cookies.delete(name);
		}
		const text = await response.text();
		return { status: response.status, location: response.headers.get('location') ?? '', body: text.startsWith('{') ? JSON.parse(text) : text };
	}

	get = (path: string) => this.call('GET', path);
	post = (path: string, body: unknown = {}) => this.call('POST', path, body);

	/** A second browser holding the same cookies. */
	copy() {
		const other = new Client();
		other.cookies = new Map(this.cookies);
		return other;
	}
}

export const PASSWORD = 'correct horse';
const passwordHash = await hash(PASSWORD, 4);

export const addUser = (fields: Record<string, unknown> = {}) =>
	User.create({ email: 'user@example.com', name: 'User', password: passwordHash, isEmailVerified: true, ...fields });

export const login = async (email = 'user@example.com', password = PASSWORD) => {
	const client = new Client();
	const response = await client.post('/auth/login', { email, password });
	if (response.status !== 200) throw new Error(`login failed: ${response.status} ${JSON.stringify(response.body)}`);
	return client;
};
