import { Router } from "express";
import paymentRoutes from "./payment.routes.js";
import devRoutes from "./dev.routes.js";


const router = Router();

router.use("/payment", paymentRoutes);

/** Development-only inspection endpoints; the router self-disables in prod. */
router.use("/dev", devRoutes);

export default router;
