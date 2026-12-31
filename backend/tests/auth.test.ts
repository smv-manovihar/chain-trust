import './helpers/env.js';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { clearDB, skipWithoutMongod, startDB, stopDB } from './helpers/db.js';
import { addUser, bucket, Client, login, mails, PASSWORD, startApp, stopApp } from './helpers/app.js';
import { parseBrowserName, sessionCookieOptions } from '../helpers/auth.helpers.js';
import transporter from '../config/nodemailer.config.js';
import User from '../models/user.model.js';
import Company from '../models/company.model.js';
import CabinetItem from '../models/cabinet.model.js';
import Prescription from '../models/prescription.model.js';
import Notification from '../models/notification.model.js';
import RefreshToken from '../models/refresh-token.model.js';

const sign = (claims: object) => jwt.sign(claims, process.env.JWT_SECRET!, { expiresIn: '15m' });
const withToken = (token: string) => {
	const client = new Client();
	client.cookies.set('accessToken', token);
	return client;
};

// Google's side of the redirect flow
let googleProfile: Record<string, unknown>;
OAuth2Client.prototype.getToken = (async () => ({ tokens: { access_token: 'google' } })) as any;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init: any) =>
	String(url).startsWith('https://www.googleapis.com/')
		? new Response(JSON.stringify(googleProfile))
		: realFetch(url, init)) as typeof fetch;

const googleLogin = async (profile: Record<string, unknown>, returnTo = '') => {
	googleProfile = { sub: 'google-1', email_verified: true, ...profile };
	const client = new Client();
	const start = await client.get(`/auth/google?returnTo=${encodeURIComponent(returnTo)}`);
	const state = new URL(start.location).searchParams.get('state');
	const { location } = await client.get(`/auth/google/callback?code=x&state=${state}`);
	return { client, location: location.replace('http://frontend.test', '') };
};

describe('auth', { skip: skipWithoutMongod }, () => {
	before(async () => {
		await startDB();
		await startApp();
	});
	beforeEach(async () => {
		await clearDB();
		mails.length = 0;
		bucket.clear();
	});
	after(async () => {
		await stopApp();
		await stopDB();
		globalThis.fetch = realFetch;
	});

	describe('tokens', () => {
		test('only access tokens open protected routes', async () => {
			const id = String((await addUser())._id);
			assert.equal((await withToken(sign({ id, type: 'access' })).get('/auth/me')).status, 200);
			assert.equal((await withToken(sign({ id, type: 'refresh' })).get('/auth/me')).status, 401);
			assert.equal((await withToken(sign({ id })).get('/auth/me')).status, 401);
		});

		test('parallel refreshes with the same token all get a working session', async () => {
			await addUser();
			const tabs = [await login()];
			tabs.push(tabs[0].copy(), tabs[0].copy());
			const results = await Promise.all(tabs.map(tab => tab.post('/auth/refresh')));
			assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
			for (const tab of tabs) {
				assert.equal((await tab.get('/auth/me')).status, 200);
				assert.equal((await tab.post('/auth/refresh')).status, 200);
			}
		});

		test('a rotated token stops working after the grace period', async () => {
			await addUser();
			const client = await login();
			const old = client.copy();
			await client.post('/auth/refresh');
			assert.equal((await old.copy().post('/auth/refresh')).status, 200);
			await RefreshToken.updateMany({}, { previousTokenValidUntil: new Date(Date.now() - 1) });
			assert.equal((await old.post('/auth/refresh')).status, 401);
			assert.equal((await client.post('/auth/refresh')).status, 200);
		});

		test('a revoked session cannot be refreshed within the grace period', async () => {
			await addUser();
			const client = await login();
			const old = client.copy();
			await client.post('/auth/refresh');
			await client.post('/auth/logout');
			assert.equal((await old.post('/auth/refresh')).status, 401);
		});

		test('a refresh token in the query string is ignored', async () => {
			await addUser();
			const token = (await login()).cookies.get('refreshToken');
			assert.equal((await new Client().post(`/auth/refresh?refreshToken=${token}`)).status, 401);
			assert.equal((await new Client().post('/auth/refresh', { refreshToken: { $ne: null } })).status, 401);
			assert.equal((await new Client().post('/auth/refresh', { refreshToken: token })).status, 200);
		});

		test('session cookies are lax and secure in production', () => {
			process.env.NODE_ENV = 'production';
			try {
				assert.deepEqual(sessionCookieOptions(), { httpOnly: true, secure: true, sameSite: 'lax' });
			} finally {
				process.env.NODE_ENV = 'test';
			}
		});
	});

	describe('signing out', () => {
		test('logout works without a valid access token', async () => {
			await addUser();
			const client = await login();
			const other = client.copy();
			client.cookies.delete('accessToken');
			assert.equal((await client.post('/auth/logout')).status, 200);
			assert.equal(client.cookies.has('refreshToken'), false);
			assert.equal((await other.get('/auth/me')).status, 401);
			assert.equal((await other.post('/auth/refresh')).status, 401);
		});

		test('a cookie holding a query object does not end other sessions', async () => {
			await addUser();
			const victim = await login();
			const attacker = new Client();
			attacker.cookies.set('refreshToken', 'j:{"$ne":null}');
			attacker.cookies.set('accessToken', 'j:{"$ne":null}');
			await attacker.post('/auth/logout');
			assert.equal((await victim.get('/auth/me')).status, 200);
		});

		test('one device can be signed out without touching the others', async () => {
			const user = await addUser();
			const [laptop, phone] = [await login(user.email), await login(user.email)];
			const list = async () => (await laptop.get('/auth/devices')).body.devices as { id: string; isCurrent: boolean }[];

			const before = await list();
			assert.equal(before.length, 2);
			assert.equal(before.filter(device => device.isCurrent).length, 1);
			assert.equal(JSON.stringify(before).includes(phone.cookies.get('accessToken')!), false);

			const other = before.find(device => !device.isCurrent)!;
			assert.equal((await laptop.call('DELETE', `/auth/devices/${other.id}`)).status, 200);
			assert.deepEqual((await list()).map(device => device.isCurrent), [true]);
			assert.equal((await phone.get('/auth/me')).status, 401);
			assert.equal((await phone.post('/auth/refresh', {})).status, 401);
			assert.equal((await laptop.get('/auth/me')).status, 200);
		});

		test('the device of another user cannot be signed out', async () => {
			const [mine, theirs] = [await login((await addUser()).email), await login((await addUser({ email: 'other@example.com' })).email)];
			const [device] = (await theirs.get('/auth/devices')).body.devices;
			assert.equal((await mine.call('DELETE', `/auth/devices/${device.id}`)).status, 404);
			assert.equal((await theirs.get('/auth/me')).status, 200);
		});

		test('browsers are told apart although they imitate each other', () => {
			const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
			assert.equal(parseBrowserName(chrome), 'Chrome');
			assert.equal(parseBrowserName(`${chrome} Edg/140.0.0.0`), 'Edge');
			assert.equal(parseBrowserName(`${chrome} OPR/120.0.0.0`), 'Opera');
			assert.equal(parseBrowserName('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1'), 'Safari');
			assert.equal(parseBrowserName('Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0'), 'Firefox');
			assert.equal(parseBrowserName(''), null);
		});

		test('signing out of all devices ends every session at once', async () => {
			await addUser();
			const laptop = await login();
			const phone = await login();
			assert.equal((await laptop.call('DELETE', '/auth/devices')).status, 200);
			assert.equal((await phone.get('/auth/me')).status, 401);
			assert.equal((await phone.post('/auth/refresh')).status, 401);
		});
	});

	describe('Google sign-in', () => {
		test('an account nobody verified loses the password and sessions set before', async () => {
			await addUser({ email: 'victim@example.com', isEmailVerified: false, resetPasswordOtp: '123456', resetPasswordOtpExpiresAt: new Date(Date.now() + 1e6) });
			const attacker = await login('victim@example.com');

			const { client, location } = await googleLogin({ email: 'victim@example.com' });

			assert.equal(location, '/customer');
			assert.equal((await client.get('/auth/me')).body.user.isEmailVerified, true);
			assert.equal((await attacker.get('/auth/me')).status, 401);
			assert.equal((await new Client().post('/auth/login', { email: 'victim@example.com', password: PASSWORD })).status, 401);
			assert.equal((await User.findOne())!.resetPasswordOtp, null);
		});

		test('a verified account keeps its password, name and avatar', async () => {
			await addUser({ avatar: '/mine.png' });
			await googleLogin({ email: 'user@example.com', name: 'Google Name', picture: 'https://g/p=s96-c' });
			const user = (await User.findOne())!;
			assert.deepEqual([user.name, user.avatar], ['User', '/mine.png']);
			await login();
		});

		test('an unverified Google address is refused', async () => {
			await addUser();
			assert.equal((await googleLogin({ email: 'user@example.com', email_verified: false })).location, '/login?error=email_not_verified');
		});

		test('a deactivated account is refused', async () => {
			await addUser({ isActive: false });
			const { client, location } = await googleLogin({ email: 'user@example.com' });
			assert.equal(location, '/login?error=account_deactivated');
			assert.equal(client.cookies.has('accessToken'), false);
		});

		test('the callback needs the state from the same browser', async () => {
			const client = new Client();
			await client.get('/auth/google');
			assert.match((await client.get('/auth/google/callback?code=x&state=other')).location, /error=invalid_state/);
		});

		test('returnTo only accepts a path on this site', async () => {
			assert.equal((await googleLogin({ email: 'a@example.com' }, '/customer/settings')).location, '/customer/settings');
			assert.equal((await googleLogin({ email: 'a@example.com' }, '//evil.example')).location, '/customer');
		});

		test('employees land in the manufacturer portal', async () => {
			await addUser({ role: 'employee' });
			assert.equal((await googleLogin({ email: 'user@example.com' })).location, '/manufacturer');
		});
	});

	describe('passwords', () => {
		test('changing it needs 8 characters and signs out the other sessions', async () => {
			await addUser();
			const current = await login();
			const other = await login();
			const change = (newPassword: string) => current.post('/users/change-password', { currentPassword: PASSWORD, newPassword });
			assert.equal((await change('short')).status, 400);
			assert.equal((await change('long enough')).status, 200);
			assert.equal((await current.get('/auth/me')).status, 200);
			assert.equal((await current.post('/auth/refresh')).status, 200);
			assert.equal((await other.get('/auth/me')).status, 401);
			assert.equal((await other.post('/auth/refresh')).status, 401);
		});

		test('wrong passwords do not use up the password reset attempts', async () => {
			await addUser({ email: 'locked@example.com' });
			const attempt = () => new Client().post('/auth/login', { email: 'locked@example.com', password: 'wrong' });
			for (let i = 0; i < 12; i++) assert.equal((await attempt()).status, 401);
			assert.equal((await new Client().post('/auth/reset-password', { email: 'locked@example.com', otp: '000000', newPassword: 'long enough' })).status, 400);
			// Twelve guesses from elsewhere must not lock the owner out either
			await login('locked@example.com');
		});

		test('guessing one account is capped across addresses', async () => {
			const statuses = [];
			for (let i = 0; i < 11; i++) {
				statuses.push((await new Client().post('/auth/reset-password', { email: 'capped@example.com', otp: '000000', newPassword: 'long enough' })).status);
			}
			assert.deepEqual([statuses[9], statuses[10]], [400, 429]);
		});

		test('the setup-account cap cannot be dodged with another field', async () => {
			const user = await addUser({ isEmailVerified: false });
			let last = 0;
			for (let i = 0; i < 11; i++) {
				last = (await new Client().post('/auth/setup-account', { userId: String(user._id), email: `x${i}@example.com`, companyId: 'c', otp: '000000', password: 'long enough' })).status;
			}
			assert.equal(last, 429);
		});
	});

	describe('roles and profile', () => {
		test('a customer cannot become a manufacturer or edit protected fields', async () => {
			await addUser();
			const client = await login();
			assert.equal((await client.post('/auth/update-role', { role: 'manufacturer' })).status, 404);
			await client.call('PUT', '/users/update', { name: 'New', role: 'manufacturer', companyId: '64b000000000000000000000', isApprovedByAdmin: true });
			const user = (await User.findOne())!;
			assert.deepEqual([user.name, user.role, user.companyId, user.isApprovedByAdmin], ['New', 'customer', undefined, false]);
			assert.equal((await client.get('/products')).status, 403);
		});

		test('users only see themselves, without codes', async () => {
			const me = await addUser({ resetPasswordOtp: '123456' });
			const other = await addUser({ email: 'other@example.com' });
			const client = await login();
			assert.equal((await client.get(`/users/${other._id}`)).status, 403);
			const { body } = await client.get(`/users/${me._id}`);
			assert.equal(JSON.stringify(body).includes('123456'), false);
		});

		test('changing an unverified email does not join the company of that domain', async () => {
			const admin = await addUser({ email: 'admin@pharma.example' });
			await Company.create({ name: 'Pharma', domain: 'pharma.example', adminId: admin._id });
			await addUser({ email: 'm@example.com', role: 'manufacturer', isEmailVerified: false });
			const client = await login('m@example.com');
			assert.equal((await client.post('/auth/change-email', { newEmail: 'x@pharma.example' })).status, 200);
			assert.equal((await User.findOne({ email: 'x@pharma.example' }))!.companyId, undefined);
		});

		test('two manufacturers on a public mail domain can both register', async () => {
			for (const email of ['one@gmail.com', 'two@gmail.com']) {
				const { status } = await new Client().post('/auth/register', { email, password: PASSWORD, name: 'M', role: 'manufacturer' });
				assert.equal(status, 201);
			}
			assert.equal(await Company.countDocuments(), 2);
		});

		test('a mail domain belongs to the first company that verifies an address there', async () => {
			const register = (email: string) => new Client().post('/auth/register', { email, password: PASSWORD, name: 'M', role: 'manufacturer' });
			const verify = async (email: string) => {
				const otp = (await User.findOne({ email }))!.emailVerificationOtp;
				assert.equal((await new Client().post('/auth/verify-email/otp', { email, otp })).status, 200);
			};
			const domainOf = async (email: string) => (await Company.findOne({ adminId: (await User.findOne({ email }))!._id }))!.domain;

			// Never verified, so it cannot keep the real company out
			await register('fake@pharma.example');
			// The same, stored by an older version that gave out the domain at registration
			await Company.updateOne({}, { domain: 'pharma.example' });

			assert.equal((await register('real@pharma.example')).status, 201);
			await verify('real@pharma.example');
			assert.equal(await domainOf('real@pharma.example'), 'pharma.example');
			await verify('fake@pharma.example');
			assert.notEqual(await domainOf('fake@pharma.example'), 'pharma.example');

			assert.equal((await register('late@pharma.example')).status, 400);
			assert.equal(await User.countDocuments(), 2);
		});
	});

	describe('invited employees', () => {
		const invite = async (body: object = {}) => {
			const admin = await addUser({ email: 'admin@pharma.example', role: 'manufacturer' });
			await Company.create({ name: 'Pharma', domain: 'pharma.example', adminId: admin._id });
			return (await login('admin@pharma.example')).post('/company/invite', { email: 'e@pharma.example', password: 'temporary', ...body });
		};

		test('only the employee role can be handed out', async () => {
			assert.equal((await invite({ role: 'manufacturer' })).status, 400);
			assert.equal(await User.countDocuments({ email: 'e@pharma.example' }), 0);
		});

		test('they sign in to the manufacturer portal, choose a password and verify the address', async () => {
			assert.equal((await invite()).status, 200);
			const client = new Client();
			const { body } = await client.post('/auth/login', { email: 'e@pharma.example', password: 'temporary' });
			assert.deepEqual([body.redirectUrl, body.user.mustChangePassword, body.user.isEmailVerified], ['/manufacturer', true, false]);

			mails.length = 0;
			assert.equal((await client.post('/users/change-password', { currentPassword: 'temporary', newPassword: 'my own one' })).status, 200);
			assert.deepEqual(mails.map(mail => mail.to), ['e@pharma.example']);
			const otp = (await User.findOne({ email: 'e@pharma.example' }))!.emailVerificationOtp;
			assert.equal((await client.post('/auth/verify-email/otp', { email: 'e@pharma.example', otp })).status, 200);
			assert.equal((await client.get('/auth/me')).body.user.mustChangePassword, false);
		});

		test('Google sign-in drops the password the admin knows', async () => {
			await invite();
			assert.equal((await googleLogin({ email: 'e@pharma.example' })).location, '/manufacturer');
			assert.equal((await new Client().post('/auth/login', { email: 'e@pharma.example', password: 'temporary' })).status, 401);
			assert.equal((await User.findOne({ email: 'e@pharma.example' }))!.mustChangePassword, false);
		});
	});

	describe('profile', () => {
		const PROFILE = { phoneNumber: '+91 98765', address: '1 Main Road', city: 'Hyderabad', postalCode: '500001', country: 'India' };
		const company = async () => {
			const register = await new Client().post('/auth/register', {
				email: 'admin@pharma.example', password: PASSWORD, name: 'Admin', role: 'manufacturer', companyName: 'Pharma', website: 'https://pharma.example',
			});
			assert.equal(register.status, 201);
			return { client: await login('admin@pharma.example'), record: (await Company.findOne())! };
		};
		const me = async (client: Client) => (await client.get('/auth/me')).body.user;

		test('saved details come back, so the form never starts empty', async () => {
			const user = await addUser();
			const client = await login(user.email);
			assert.equal((await client.call('PUT', '/users/update', PROFILE)).status, 200);
			for (const answer of [await me(client), (await new Client().post('/auth/login', { email: user.email, password: PASSWORD })).body.user]) {
				assert.deepEqual(Object.fromEntries(Object.keys(PROFILE).map(key => [key, answer[key]])), PROFILE);
				assert.equal('companyName' in answer, false);
			}
		});

		test('the company admin can change its name and website', async () => {
			const { client } = await company();
			const before = await me(client);
			assert.deepEqual([before.companyName, before.website, before.isCompanyAdmin], ['Pharma', 'https://pharma.example', true]);

			const update = { companyName: ' New Pharma ', website: 'https://new.example/about', phoneNumber: '123' };
			assert.equal((await client.call('PUT', '/users/update', update)).status, 200);
			const after = await me(client);
			assert.deepEqual([after.companyName, after.website, after.phoneNumber], ['New Pharma', 'https://new.example/about', '123']);

			// Only what is sent changes, and the website can be removed
			assert.equal((await client.call('PUT', '/users/update', { website: '' })).status, 200);
			const cleared = await me(client);
			assert.deepEqual([cleared.companyName, cleared.website, cleared.phoneNumber], ['New Pharma', '', '123']);
		});

		test('employees and customers cannot change a company', async () => {
			const { client: admin, record } = await company();
			await addUser({ email: 'e@pharma.example', role: 'employee', companyId: record._id });
			await addUser({ email: 'c@example.com' });
			const employee = await login('e@pharma.example');
			assert.deepEqual([(await me(employee)).companyName, (await me(employee)).isCompanyAdmin], ['Pharma', false]);
			for (const client of [employee, await login('c@example.com')]) {
				const answer = await client.call('PUT', '/users/update', { companyName: 'Taken over', phoneNumber: '999' });
				assert.equal(answer.status, 403);
				assert.notEqual((await me(client)).phoneNumber, '999');
			}
			assert.equal((await employee.call('PUT', '/users/update', { phoneNumber: '555' })).status, 200);
			assert.equal((await me(admin)).companyName, 'Pharma');
		});

		test('unusable company details are refused and nothing is saved', async () => {
			const { client } = await company();
			for (const bad of [{ companyName: ' ' }, { companyName: 5 }, { companyName: 'x'.repeat(121) }, { website: 'pharma.example' }, { website: 'javascript:alert(1)' }, { website: { $ne: '' } }]) {
				const answer = await client.call('PUT', '/users/update', { phoneNumber: '999', ...bad });
				assert.equal(answer.status, 400, JSON.stringify(bad));
			}
			const user = await me(client);
			assert.deepEqual([user.companyName, user.website, user.phoneNumber], ['Pharma', 'https://pharma.example', undefined]);
		});
	});

	describe('email verification', () => {
		test('unverified accounts can read but not change data', async () => {
			await addUser({ isEmailVerified: false });
			await addUser({ email: 'm@example.com', role: 'manufacturer', isEmailVerified: false });
			const customer = await login();
			const manufacturer = await login('m@example.com');
			for (const [client, path] of [
				[customer, '/cabinet/add'], [customer, '/cabinet/prescriptions/upload'], [customer, '/media'],
				[manufacturer, '/products'], [manufacturer, '/batches'], [manufacturer, '/company/invite'],
			] as const) {
				const { status, body } = await client.post(path);
				assert.deepEqual([path, status, body.code], [path, 403, 'EMAIL_NOT_VERIFIED']);
			}
			assert.equal((await customer.get('/auth/me')).status, 200);
			assert.equal((await customer.get('/cabinet/list')).status, 200);
			assert.equal((await manufacturer.get('/products')).status, 200);
		});

		test('answers do not reveal which addresses are registered', async () => {
			await addUser({ email: 'known@example.com' });
			await addUser({ email: 'google@example.com', password: null });
			const answers = async (path: string, body: object) => {
				const results = [];
				for (const email of ['known@example.com', 'google@example.com', 'unknown@example.com']) {
					const { status, body: answer } = await new Client().post(path, { email, ...body });
					results.push(JSON.stringify([status, answer]));
				}
				return new Set(results).size;
			};
			assert.equal(await answers('/auth/login', { password: 'wrong password' }), 1);
			assert.equal(await answers('/auth/forgot-password', {}), 1);
			assert.equal(await answers('/auth/resend-verification', {}), 1);
			assert.equal(await answers('/auth/verify-email/otp', { otp: '000000' }), 1);
		});
	});

	describe('emails', () => {
		const realSend = transporter.sendMail;
		const realLog = console.log;
		const realError = console.error;
		afterEach(() => {
			transporter.sendMail = realSend;
			console.log = realLog;
			console.error = realError;
			process.env.NODE_ENV = 'test';
		});

		test('names are escaped', async () => {
			await new Client().post('/auth/register', { email: 'x@example.com', password: PASSWORD, name: '<a href="//evil">Click</a>' });
			assert.equal(mails.length, 1);
			assert.equal(mails[0].html.includes('<a href="//evil"'), false);
		});

		test('a failed email prints the code only outside production', async () => {
			let output = '';
			console.log = console.error = (...parts: unknown[]) => void (output += parts.join(' '));
			transporter.sendMail = async () => { throw new Error('no mail server'); };
			const codeWasPrinted = async (env: string) => {
				process.env.NODE_ENV = env;
				output = '';
				await User.deleteMany({});
				await new Client().post('/auth/register', { email: 'x@example.com', password: PASSWORD, name: 'X' });
				return output.includes((await User.findOne())!.emailVerificationOtp!);
			};
			assert.equal(await codeWasPrinted('production'), false);
			assert.equal(await codeWasPrinted('development'), true);
		});
	});

	test('deleting an account removes its data and only its own files', async () => {
		const me = await addUser();
		const other = await addUser({ email: 'other@example.com' });
		const mine = `customer-uploads/${me._id}/a.png`;
		const theirs = `customer-uploads/${other._id}/a.png`;
		bucket.add(mine).add(theirs).add('products/p.png');
		for (const { _id: userId } of [me, other]) {
			await CabinetItem.create({ userId, name: 'M', brand: 'B', productId: 'm', isUserAdded: true, images: ['/api/media/products/p.png'] });
			await Prescription.create({ userId, url: `/api/media/${mine}`, label: 'P' });
			await Notification.create({ user: userId, type: 'system', title: 't', message: 'm', link: '/' });
		}
		const client = await login();
		assert.equal((await client.call('DELETE', '/auth/me')).status, 200);
		assert.deepEqual([...bucket], [theirs, 'products/p.png']);
		for (const [Model, field] of [[CabinetItem, 'userId'], [Prescription, 'userId'], [Notification, 'user'], [User, '_id']] as const) {
			assert.equal(await (Model as any).countDocuments({ [field]: me._id }), 0);
			assert.equal(await (Model as any).countDocuments({ [field]: other._id }), 1);
		}
	});

	test('a company admin without companyId is deleted with the company', async () => {
		const admin = await addUser({ role: 'manufacturer' });
		const company = await Company.create({ name: 'C', domain: 'example.com', adminId: admin._id });
		await addUser({ email: 'e@example.com', role: 'employee', companyId: company._id });
		assert.equal((await (await login()).call('DELETE', '/auth/me')).status, 200);
		assert.deepEqual([await User.countDocuments(), await Company.countDocuments()], [0, 0]);
	});
});
