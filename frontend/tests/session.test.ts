import { PORT } from './env';
import { after, afterEach, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { NextRequest } from 'next/server';
import { getCurrentUser, login } from '../api/auth.api';
import client from '../api/client';
import { proxy } from '../proxy';

type Answer = { status: number; body?: object };
const answers: Record<string, Answer> = {};
const calls: string[] = [];
const server = http.createServer((req, res) => {
  calls.push(req.url!);
  const { status, body } = answers[req.url!] ?? { status: 404 };
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body ?? {}));
});

const jwt = (claims: object) => `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 900, ...claims })).toString('base64url')}.x`;

const visit = (path: string, cookies: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://site.test${path}`, {
    headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') },
  }));

const target = (response: Response) => response.headers.get('location')?.replace('http://site.test', '') ?? null;

describe('sessions', () => {
  before(() => new Promise<void>(resolve => server.listen(PORT, '127.0.0.1', resolve)));
  afterEach(() => {
    for (const url of Object.keys(answers)) delete answers[url];
    calls.length = 0;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test('a wrong password shows its own message and does not try a refresh', async () => {
    answers['/api/auth/login'] = { status: 401, body: { message: 'Invalid email or password.', code: 'X' } };
    await assert.rejects(login('a@b.c', 'wrong'), { message: 'Invalid email or password.', status: 401, code: 'X' });
    assert.deepEqual(calls, ['/api/auth/login']);
  });

  test('when the refresh fails too, the original error is reported', async () => {
    answers['/api/cabinet/list'] = { status: 401, body: { message: 'Access token expired', code: 'TOKEN_EXPIRED' } };
    answers['/api/auth/refresh'] = { status: 500, body: { message: 'Server error' } };
    await assert.rejects(client.get('/cabinet/list'), { message: 'Access token expired', status: 401, code: 'TOKEN_EXPIRED' });
  });

  test('only a 401 means signed out', async () => {
    answers['/api/auth/me'] = { status: 401 };
    assert.equal(await getCurrentUser(), null);
    answers['/api/auth/me'] = { status: 503, body: { message: 'Down' } };
    await assert.rejects(getCurrentUser(), { message: 'Down' });
  });

  test('visitors are sent to login, and each role to its own portal', async () => {
    assert.equal(target(await visit('/customer/cabinet')), '/login');
    assert.equal(target(await visit('/manufacturer')), '/login');
    assert.equal(target(await visit('/manufacturer', { accessToken: jwt({ role: 'customer' }) })), '/customer');
    assert.equal(target(await visit('/customer', { accessToken: jwt({ role: 'employee' }) })), '/manufacturer');
    assert.equal(target(await visit('/manufacturer', { accessToken: jwt({ role: 'employee' }) })), null);
  });

  test('the role is checked after a refresh and the new cookies are kept', async () => {
    answers['/api/auth/refresh'] = { status: 200, body: { accessToken: jwt({ role: 'customer' }), refreshToken: 'next' } };
    const response = await visit('/manufacturer', { refreshToken: 'old' });
    assert.equal(target(response), '/customer');
    assert.equal(response.cookies.get('refreshToken')?.value, 'next');
    assert.equal(response.cookies.get('refreshToken')?.sameSite, 'lax');
  });

  test('cookies are dropped only when the API rejects the session', async () => {
    answers['/api/auth/refresh'] = { status: 401 };
    const rejected = await visit('/customer', { refreshToken: 'old' });
    assert.equal(target(rejected), '/login');
    assert.equal(rejected.cookies.get('refreshToken')?.value, '');

    answers['/api/auth/refresh'] = { status: 503 };
    const down = await visit('/customer', { refreshToken: 'old' });
    assert.equal(target(down), null);
    assert.equal(down.cookies.get('refreshToken'), undefined);
  });
});
