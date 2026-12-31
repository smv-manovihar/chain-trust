import './env.js';
import http from 'node:http';
import { Web3 } from 'web3';
import abi from '../../contracts/ChainTrust.json' with { type: 'json' };

/** Batches the fake node knows, keyed by salt without 0x. Set `down` to refuse calls. */
export const chain = {
	down: false,
	batches: new Map<string, { batchNumber: string; quantity: number; isRecalled?: boolean }>(),
};

const web3 = new Web3();
const outputs = (abi as any[]).find(entry => entry.name === 'getBatch').outputs;

const server = http.createServer((req, res) => {
	let body = '';
	req.on('data', chunk => (body += chunk));
	req.on('end', () => {
		if (chain.down) {
			req.socket.destroy();
			return;
		}
		const { id, method, params } = JSON.parse(body);
		const reply = (answer: object) => {
			res.setHeader('Content-Type', 'application/json');
			res.end(JSON.stringify({ jsonrpc: '2.0', id, ...answer }));
		};
		if (method !== 'eth_call') return reply({ result: '0x1' });

		const salt = (params[0].data ?? params[0].input).slice(-64);
		const batch = chain.batches.get(salt);
		// Like Ganache answering the contract's BatchNotFound revert
		if (!batch) {
			return reply({ error: { code: -32000, message: 'VM Exception while processing transaction: revert', data: `0x01bccb93${salt}` } });
		}
		reply({
			result: web3.eth.abi.encodeParameters(outputs, [{
				productId: 'p1', productName: 'Aspirin', brand: 'Acme', batchNumber: batch.batchNumber,
				batchSalt: `0x${salt}`, manufactureDate: 1, expiryDate: 0, quantity: batch.quantity,
				manufacturer: '0x' + '22'.repeat(20), isRecalled: !!batch.isRecalled, exists: true,
			}]),
		});
	});
});

// The service reads RPC_URL when it is imported, so the port has to be known without waiting
const port = 20000 + (process.pid % 20000);
process.env.RPC_URL = `http://127.0.0.1:${port}`;
server.listen(port, '127.0.0.1').unref();
