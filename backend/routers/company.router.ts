import { type Router as RouterType, Router } from 'express';
import { inviteEmployee } from '../controllers/company.controller.js';
import { authenticateJWT, checkRole, requireVerifiedEmail } from '../middlewares/auth.middleware.js';

const router: RouterType = Router();
const checkManufacturer = checkRole(['manufacturer']);

router.use(authenticateJWT, requireVerifiedEmail);

router.post('/invite', checkManufacturer, inviteEmployee);

export default router;
