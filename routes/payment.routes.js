import { Router } from "express";
import {
    createPaymentIntent,
    handlePayment,
    createSubscription,
    getSubscriptionStatus,
    cancelSubscription,
    resumeCanceledSubscription,
    getPremiumContent
} from "../controllers/payment.controller.js";
import {
    requireUser,
    requirePremium,
    optionalUser
} from "../middleware/auth.middleware.js";


const paymentRoutes = Router();


/* Checkout entry points — reachable signed-out, but linked to an account
   when credentials are present. */
paymentRoutes.post("/create", optionalUser, createPaymentIntent);
paymentRoutes.post("/create-session", optionalUser, handlePayment);
paymentRoutes.post("/create-subscription", createSubscription);


/* Subscription management — identity required. */
paymentRoutes.get("/subscription/status", requireUser, getSubscriptionStatus);
paymentRoutes.post("/subscription/cancel", requireUser, cancelSubscription);
paymentRoutes.post("/subscription/resume", requireUser, resumeCanceledSubscription);


/* Paid feature — identity *and* an active subscription required. */
paymentRoutes.get("/premium", requireUser, requirePremium, getPremiumContent);


export default paymentRoutes;
