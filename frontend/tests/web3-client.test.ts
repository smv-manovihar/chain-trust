import { PORT } from './env';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Web3 } from 'web3';
import abi from '../api/ChainTrust.json';
import { getWeb3, verifyOnBlockchain } from '../api/web3-client';

const SALT = 'ab'.repeat(32);
const outputs = (abi as any[]).find(entry => entry.name === 'getBatch').outputs;
const found = new Web3().eth.abi.encodeParameters(outputs, [{
  productId: 'p1', productName: 'Aspirin', brand: 'Acme', batchNumber: 'B1', batchSalt: `0x${SALT}`,
  manufactureDate: 1, expiryDate: 0, quantity: 10, manufacturer: `0x${'22'.repeat(20)}`, isRecalled: false, exists: true,
}]);
const revert = { code: -32000, message: 'VM Exception while processing transaction: revert', data: `0x01bccb93${SALT}` };

let answer: object | null;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => (body += chunk));
  req.on('end', () => {
    if (!answer) return req.socket.destroy();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(body).id, ...answer }));
  });
});

before(() => new Promise<void>(resolve => server.listen(PORT, '127.0.0.1', resolve)));
after(() => {
  server.closeAllConnections();
  server.close();
});

const check = async () => {
  const { isValid, isUnreachable = false } = await verifyOnBlockchain(SALT);
  return { isValid, isUnreachable };
};

test('a registered batch is valid', async () => {
  answer = { result: found };
  assert.deepEqual(await check(), { isValid: true, isUnreachable: false });
});

test('only the contract can say that a batch does not exist', async () => {
  answer = { error: revert };
  assert.deepEqual(await check(), { isValid: false, isUnreachable: false });
});

test('a lost connection, a wrong address and a failing node are not an answer', async () => {
  for (answer of [null, { result: '0x' }, { error: { code: -32603, message: 'Internal error' } }]) {
    assert.deepEqual(await check(), { isValid: false, isUnreachable: true });
  }
});

test('the same holds through a wallet', async () => {
  const web3 = getWeb3()!;
  const node = web3.currentProvider;
  try {
    // MetaMask wraps the node's error in its own
    web3.setProvider({ request: async () => { throw { code: -32603, message: 'Internal JSON-RPC error.', data: revert }; } } as any);
    assert.deepEqual(await check(), { isValid: false, isUnreachable: false });
    web3.setProvider({ request: async () => { throw { code: 4900, message: 'Disconnected' }; } } as any);
    assert.deepEqual(await check(), { isValid: false, isUnreachable: true });
  } finally {
    web3.setProvider(node as any);
  }
});
