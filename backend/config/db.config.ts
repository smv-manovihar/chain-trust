import { requireEnv } from './config.js';

export const MONGODB_ADMIN_URI = requireEnv('MONGODB_ADMIN_URI');
