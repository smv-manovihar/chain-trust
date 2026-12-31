/**
 * Decisions behind the /verify page, kept free of React and browser APIs.
 */
export interface UnitCode {
  batchSalt: string;
  unitIndex: number;
  unitHash?: string;
}

/** QR payload is "batchSalt:unitIndex:unitHash". Returns null when it cannot be a unit code. */
export function parseUnitCode(code: string): UnitCode | null {
  const [batchSalt, index = "0", unitHash] = code.split(":");
  if (!/^(0x)?[0-9a-f]{64}$/i.test(batchSalt) || !/^\d+$/.test(index || "0")) return null;
  return { batchSalt, unitIndex: Number(index || "0"), unitHash };
}

export const isUnitInBatch = (unitIndex: number, quantity: number): boolean =>
  unitIndex >= 0 && unitIndex < quantity;

export type BackendFailure = "invalid" | "batch_unknown" | "rate_limited" | "unreachable";

const REJECTED = ["INVALID_CODE", "UNIT_OUT_OF_RANGE", "HASH_MISMATCH", "ENROLLMENT_INCOMPLETE"];

/**
 * The blockchain decides whether a batch exists, so the backend only rejects a
 * code by naming what is wrong with the unit. Everything else means it could
 * not check.
 */
export function classifyBackendError(error: { status?: number; code?: string }): BackendFailure {
  if (error.code && REJECTED.includes(error.code)) return "invalid";
  if (error.code === "BATCH_UNKNOWN") return "batch_unknown";
  return error.status === 429 ? "rate_limited" : "unreachable";
}

// Selector of the contract's BatchNotFound(bytes32) error
const BATCH_NOT_FOUND = "01bccb93";

/**
 * True when the contract itself answered that the batch does not exist. Wallets
 * and nodes nest the revert data differently, so look for it anywhere. Timeouts,
 * lost connections and a wrong network or address never carry it.
 */
export function isBatchNotFoundError(error: unknown, depth = 0): boolean {
  if (typeof error === "string") return error.includes(`0x${BATCH_NOT_FOUND}`);
  if (!error || typeof error !== "object" || depth > 6) return false;
  return Object.getOwnPropertyNames(error).some((key) =>
    isBatchNotFoundError((error as Record<string, unknown>)[key], depth + 1),
  );
}

/** A medicine stays usable through its expiry date. */
export const isExpired = (expiryMs: number | undefined, now = Date.now()): boolean =>
  !!expiryMs && now >= expiryMs + 24 * 60 * 60 * 1000;
