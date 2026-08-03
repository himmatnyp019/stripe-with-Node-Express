import { Router } from "express";
import { stripeWebhook } from "../controllers/webhook.controller.js";


const webhookRoutes = Router();


/**
 * The handler is passed directly rather than wrapped. The old wrapper called
 * an async function without awaiting it, so any rejection became an unhandled
 * promise rejection instead of a 500 Stripe could retry against.
 */
webhookRoutes.post("/", stripeWebhook);


export default webhookRoutes;
