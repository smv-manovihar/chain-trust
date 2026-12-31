import express, { Router } from 'express';
import {
	createBatch,
	listBatches,
	getBatch,
	getBatchQRData,
	verifyScan,
	recallBatch,
	restoreBatch,
	getBatchPDF,
	getBatchScanDetails,
	updateBatchStatus,
	updateBatch,
	deleteBatch,
} from '../controllers/batch.controller.js';
import { authenticateJWT, authenticateJWTOptional, checkRole, requireVerifiedEmail } from '../middlewares/auth.middleware.js';
import { verificationLimiter } from '../middlewares/rate-limit.middleware.js';

const router: Router = express.Router();
const checkManufacturer = checkRole(['manufacturer', 'employee']);

// Public endpoint - verify product scan (no auth required for consumers)
router.post('/verify-scan', verificationLimiter, authenticateJWTOptional, verifyScan);

// Protected endpoints - manufacturer only
router.post('/', authenticateJWT, checkManufacturer, requireVerifiedEmail, createBatch);
router.get('/', authenticateJWT, checkManufacturer, listBatches);
router.get('/:batchNumber', authenticateJWT, checkManufacturer, getBatch);
router.get('/:batchNumber/qr-data', authenticateJWT, checkManufacturer, getBatchQRData);
router.get('/:batchNumber/pdf', authenticateJWT, checkManufacturer, getBatchPDF);
router.get('/:batchNumber/scan-details', authenticateJWT, checkManufacturer, getBatchScanDetails);
router.post('/:batchNumber/recall', authenticateJWT, checkManufacturer, requireVerifiedEmail, recallBatch);
router.post('/:batchNumber/restore', authenticateJWT, checkManufacturer, requireVerifiedEmail, restoreBatch);
router.patch('/:id/status', authenticateJWT, checkManufacturer, requireVerifiedEmail, updateBatchStatus);
router.put('/:id', authenticateJWT, checkManufacturer, requireVerifiedEmail, updateBatch);
router.delete('/:id', authenticateJWT, checkManufacturer, requireVerifiedEmail, deleteBatch);

export default router;
