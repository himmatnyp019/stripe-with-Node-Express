import Stripe from "stripe";
import dotenv from "dotenv";

dotenv.config();

if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is missing from the environment");
}

/**
 * Warns rather than throws so a test key in development is fine, but a test
 * key on a production deployment is impossible to miss in the logs.
 */
if (
    process.env.NODE_ENV === "production" &&
    process.env.STRIPE_SECRET_KEY.startsWith("sk_test_")
) {
    console.error(
        "WARNING: running in production with a Stripe TEST key. " +
        "Payments will not be real."
    );
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
    apiVersion: "2025-06-30.basil"
});

export default stripe;
