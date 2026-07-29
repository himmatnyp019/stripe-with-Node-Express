import { Router } from "express";
import { createPaymentIntent , handlePayment} from "../controllers/payment.controller.js";


const paymentRoutes = Router();

paymentRoutes.post("/create", createPaymentIntent);
paymentRoutes.post('/create-session', handlePayment);

export default paymentRoutes;