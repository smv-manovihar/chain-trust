/** Import this first: the API address is read when the modules load. */
export const PORT = 20000 + (process.pid % 20000);
process.env.NEXT_PUBLIC_API_URL = `http://127.0.0.1:${PORT}`;
process.env.NEXT_PUBLIC_RPC_URL = `http://127.0.0.1:${PORT}`;
process.env.API_INTERNAL_URL = `http://127.0.0.1:${PORT}`;
