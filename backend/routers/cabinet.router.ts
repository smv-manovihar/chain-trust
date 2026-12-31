import { type Router as RouterType, Router } from 'express';
import { authenticateJWT as authenticate, authenticateOrInternal, requireVerifiedEmail } from '../middlewares/auth.middleware.js';
import {
	getCabinetStats,
	getUpcomingDoses,
	getRecentUserScans,
	getPersonalCabinet,
	addToCabinet,
	getCabinetItem,
	updateCabinetItem,
	removeFromCabinet,
	markDoseTaken,
	undoDose,
	refreshStreakHandler,
	getDosageLogs,
	getUserPrescriptions,
	uploadPrescription,
	deletePrescription
} from '../controllers/cabinet.controller.js';

const router: RouterType = Router();

// Stats & Scans
router.get('/stats', authenticate, getCabinetStats);
router.get('/upcoming', authenticate, getUpcomingDoses);
router.get('/recent-scans', authenticate, getRecentUserScans);

// Cabinet CRUD
router.get('/list', authenticate, getPersonalCabinet);
router.post('/add', authenticate, requireVerifiedEmail, addToCabinet);
router.get('/:id', authenticate, getCabinetItem);
router.put('/:id', authenticate, requireVerifiedEmail, updateCabinetItem);
router.delete('/:id', authenticate, requireVerifiedEmail, removeFromCabinet);
router.post('/mark-taken/:id', authenticate, requireVerifiedEmail, markDoseTaken);
router.post('/undo-dose/:id', authenticate, requireVerifiedEmail, undoDose);
router.post('/refresh-streak/:id', authenticateOrInternal, requireVerifiedEmail, refreshStreakHandler);
router.get('/logs/:id', authenticate, getDosageLogs);


// Prescription Pool
router.get('/prescriptions/list', authenticate, getUserPrescriptions);
router.post('/prescriptions/upload', authenticate, requireVerifiedEmail, uploadPrescription);
router.delete('/prescriptions/:id', authenticate, requireVerifiedEmail, deletePrescription);

export default router;
