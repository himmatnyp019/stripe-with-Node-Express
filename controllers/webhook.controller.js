import stripe from "../config/stripe.js";
import { processWebhook } from "../services/webhook.service.js";


export const stripeWebhook = async (req, res) => {

    const signature = req.headers["stripe-signature"];

    if (!process.env.STRIPE_WEBHOOK_SECRET) {

        console.error("STRIPE_WEBHOOK_SECRET is not set — refusing webhook");

        return res.status(500).send("Webhook secret not configured");

    }

    let event;

    try {

        /**
         * req.body must still be the raw Buffer here; server.js mounts
         * express.raw() on this path before the JSON parser. Verification is
         * what proves the payload actually came from Stripe.
         */
        event = stripe.webhooks.constructEvent(
            req.body,
            signature,
            process.env.STRIPE_WEBHOOK_SECRET
        );

    } catch (error) {

        console.error("Webhook signature failed:", error.message);

        return res.status(400).send(`Webhook Error: ${error.message}`);

    }

    try {

        await processWebhook(event);

        res.status(200).json({ received: true });

    } catch (error) {

        console.error("Webhook processing failed:", event.type, error);

        /**
         * 500 tells Stripe to retry. The event was left unprocessed in the
         * WebhookEvent collection, so the retry is allowed through the
         * duplicate check rather than being skipped.
         */
        res.status(500).json({ error: error.message });

    }

};
