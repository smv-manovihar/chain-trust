/**
 * Import this first. Variables set here win over .env, so tests never reach the
 * configured database, storage, blockchain, mail server or Google.
 */
Object.assign(process.env, {
	NODE_ENV: 'test',
	JWT_SECRET: 'test-jwt-secret',
	INTERNAL_API_KEY: 'test-internal-key',
	MONGODB_ADMIN_URI: 'mongodb://127.0.0.1:1/unused',
	FRONTEND_URL: 'http://frontend.test',
	S3_ENDPOINT: 'http://127.0.0.1:1',
	S3_ACCESS_KEY: 'test-access',
	S3_SECRET_KEY: 'test-secret',
	S3_BUCKET: 'test-bucket',
	AI_SERVICE_URL: 'http://127.0.0.1:1',
	RPC_URL: 'http://127.0.0.1:1',
	CONTRACT_ADDRESS: '0x' + '11'.repeat(20),
	EMAIL_HOST: '127.0.0.1',
	EMAIL_PORT: '1',
	EMAIL_USER: 'test',
	EMAIL_PASS: 'test',
	GOOGLE_CLIENT_ID: 'test-client',
	GOOGLE_CLIENT_SECRET: 'test-client-secret',
	GOOGLE_CALLBACK_URL: 'http://127.0.0.1/callback',
	TRUST_PROXY: '1',
});
