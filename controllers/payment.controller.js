import stripe from "../config/stripe.js";
import Manchey from "../models/manchey.js";
import { getProduct, PRODUCTS } from "../config/catalog.js";
import {
    getOrCreateCustomer,
    getActiveSubscription,
    cancelAtPeriodEnd,
    resumeSubscription
} from "../services/stripe.service.js";
import { signToken } from "../middleware/auth.middleware.js";

/**
 * Where Stripe sends the customer after checkout. Defaults to this server so
 * the bundled test console at / receives the redirect; point CLIENT_URL at
 * your real frontend in production.
 */
const CLIENT_URL =
    process.env.CLIENT_URL ?? `http://localhost:${process.env.PORT || 5000}`;


/**
 * Creates a PaymentIntent for a catalog product.
 *
 * The amount comes from the server-side catalog, never the request body. The
 * previous version read `amount` straight off req.body, so a client could pay
 * one cent for anything.
 */
export const createPaymentIntent = async (req, res) => {

    const { productKey } = req.body;

    const product = getProduct(productKey);

    if (!product) {
        return res.status(400).json({
            success: false,
            message: "Unknown product",
            availableProducts: Object.keys(PRODUCTS)
        });
    }

    const paymentIntent = await stripe.paymentIntents.create({
        amount: product.unitAmount,
        currency: product.currency,
        metadata: {
            productKey: product.key,
            userId: req.user?._id?.toString() ?? ""
        }
    });

    // Only the client secret goes back — the full intent leaked internals.
    res.status(200).json({
        success: true,
        clientSecret: paymentIntent.client_secret,
        amount: product.unitAmount,
        currency: product.currency
    });

};


/**
 * One-time Checkout Session for a catalog product.
 */
export const handlePayment = async (req, res) => {

    const { productKey = "tshirt" } = req.body;

    const product = getProduct(productKey);

    if (!product) {
        return res.status(400).json({
            success: false,
            message: "Unknown product",
            availableProducts: Object.keys(PRODUCTS)
        });
    }

    const user = req.user;

    if (user?.paymentBlocked) {
        return res.status(403).json({
            success: false,
            message: "This account cannot start new payments"
        });
    }

    const session = await stripe.checkout.sessions.create({

        mode: "payment",

        customer_email: user?.email,

        client_reference_id: user?._id?.toString(),

        /** The webhook reads this back to verify the amount actually paid. */
        metadata: { productKey: product.key },

        line_items: [{
            price_data: {
                currency: product.currency,
                product_data: {
                    name: product.name,
                    description: product.description
                },
                unit_amount: product.unitAmount
            },
            quantity: 1
        }],

        success_url: `${CLIENT_URL}/success?session_id={CHECKOUT_SESSION_ID}`,

        cancel_url: `${CLIENT_URL}/cancel`

    });

    res.json({ success: true, url: session.url });

};


/**
 * Starts a premium subscription checkout.
 */
export const createSubscription = async (req, res) => {

    const { userEmail } = req.body;

    if (!userEmail) {
        return res.status(400).json({
            success: false,
            message: "Email is required"
        });
    }

    const email = String(userEmail).toLowerCase().trim();

    let user = await Manchey.findOne({ email });

    if (!user) {
        user = await Manchey.create({
            name: email.split("@")[0],
            email
        });
    }

    if (user.paymentBlocked) {
        return res.status(403).json({
            success: false,
            message: "This account cannot start new payments"
        });
    }

    const customerId = await getOrCreateCustomer(user);

    // Guard against double-subscribing.
    const existing = await getActiveSubscription(customerId);

    if (existing) {
        return res.status(409).json({
            success: false,
            message: "This account already has an active subscription",
            status: existing.status
        });
    }

    if (!process.env.STRIPE_PREMIUM_PRICE_ID) {
        return res.status(500).json({
            success: false,
            message: "STRIPE_PREMIUM_PRICE_ID is not configured"
        });
    }

    const session = await stripe.checkout.sessions.create({

        mode: "subscription",

        customer: customerId,

        client_reference_id: user._id.toString(),

        subscription_data: {
            metadata: { userId: user._id.toString() }
        },

        metadata: { userId: user._id.toString() },

        line_items: [{
            price: process.env.STRIPE_PREMIUM_PRICE_ID,
            quantity: 1
        }],

        success_url: `${CLIENT_URL}/success?session_id={CHECKOUT_SESSION_ID}`,

        cancel_url: `${CLIENT_URL}/cancel`

    });

    res.json({
        success: true,
        url: session.url,
        /** Lets the client authenticate on protected routes after checkout. */
        token: process.env.JWT_SECRET ? signToken(user) : undefined
    });

};


/**
 * Current entitlement, read from our database — the source of truth the
 * webhooks maintain.
 */
export const getSubscriptionStatus = async (req, res) => {

    const sub = req.user.subscription ?? {};

    res.json({
        success: true,
        hasPremium: req.user.hasPremiumAccess(),
        subscription: {
            plan: sub.plan ?? "free",
            status: sub.status ?? "inactive",
            currentPeriodEnd: sub.currentPeriodEnd ?? null,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd ?? false
        }
    });

};


export const cancelSubscription = async (req, res) => {

    const subscriptionId = req.user.subscription?.stripeSubscriptionId;

    if (!subscriptionId) {
        return res.status(404).json({
            success: false,
            message: "No subscription to cancel"
        });
    }

    const updated = await cancelAtPeriodEnd(subscriptionId);

    // The customer.subscription.updated webhook persists this; responding from
    // the Stripe object avoids a read-your-own-write race in the UI.
    res.json({
        success: true,
        message: "Subscription will end at the current period end",
        cancelAtPeriodEnd: updated.cancel_at_period_end
    });

};


export const resumeCanceledSubscription = async (req, res) => {

    const subscriptionId = req.user.subscription?.stripeSubscriptionId;

    if (!subscriptionId) {
        return res.status(404).json({
            success: false,
            message: "No subscription to resume"
        });
    }

    const updated = await resumeSubscription(subscriptionId);

    res.json({
        success: true,
        cancelAtPeriodEnd: updated.cancel_at_period_end
    });

};


/** Example of a route that only paying users can reach. */
export const getPremiumContent = async (req, res) => {

    res.json({
        success: true,
        message: `Premium content unlocked for ${req.user.email}`,
        accessUntil: req.user.subscription?.currentPeriodEnd ?? null
    });

};
