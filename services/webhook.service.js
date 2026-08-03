import stripe from "../config/stripe.js";
import Manchey from "../models/manchey.js";
import WebhookEvent from "../models/WebhookEvent.js";
import { getProduct } from "../config/catalog.js";
import {
    verifySubscriptionCheckout,
    verifyOneTimeCheckout,
    blacklistDisputedCard
} from "./fraud.service.js";


/**
 * Reads the billing period off a subscription.
 *
 * Since the Basil API version (this project pins 2025-06-30.basil),
 * current_period_start / current_period_end live on each subscription item,
 * not on the subscription itself. The fallback keeps this working if the
 * pinned version is ever rolled back.
 */
const getCurrentPeriod = (subscription) => {

    const item = subscription?.items?.data?.[0];

    const start =
        item?.current_period_start ??
        subscription?.current_period_start;

    const end =
        item?.current_period_end ??
        subscription?.current_period_end;

    return {
        currentPeriodStart: start ? new Date(start * 1000) : null,
        currentPeriodEnd: end ? new Date(end * 1000) : null
    };

};


/**
 * Basil moved `invoice.subscription` to `invoice.parent.subscription_details`.
 */
const getInvoiceSubscriptionId = (invoice) => {

    const fromParent =
        invoice?.parent?.subscription_details?.subscription;

    const id = fromParent ?? invoice?.subscription;

    return typeof id === "string" ? id : id?.id ?? null;

};


/**
 * Finds the user a Stripe object belongs to.
 *
 * Renewal and cancellation events carry no userId of ours, so metadata alone
 * is not enough — we fall back to the Stripe ids we stored at signup.
 */
const findUser = async ({ userId, subscriptionId, customerId }) => {

    if (userId) {

        const byId = await Manchey.findById(userId);

        if (byId) {
            return byId;
        }

    }

    if (subscriptionId) {

        const bySub = await Manchey.findOne({
            "subscription.stripeSubscriptionId": subscriptionId
        });

        if (bySub) {
            return bySub;
        }

    }

    if (customerId) {

        const byCustomer = await Manchey.findOne({
            $or: [
                { stripeCustomerId: customerId },
                { "subscription.stripeCustomerId": customerId }
            ]
        });

        if (byCustomer) {
            return byCustomer;
        }

    }

    return null;

};


/**
 * Writes subscription state onto the user document.
 *
 * Uses dotted paths rather than replacing the whole subdocument so that a
 * renewal event does not wipe fields it has no opinion about.
 */
const applySubscription = async (user, fields) => {

    const update = {};

    for (const [key, value] of Object.entries(fields)) {

        if (value !== undefined) {
            update[`subscription.${key}`] = value;
        }

    }

    update["subscription.updatedAt"] = new Date();

    return Manchey.findByIdAndUpdate(
        user._id,
        { $set: update },
        { returnDocument: "after", runValidators: true }
    );

};


/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

const handleCheckoutCompleted = async (session, event) => {

    console.log("Processing checkout:", session.id);

    // One-time payments and subscriptions arrive on the same event type.
    if (session.mode !== "subscription") {
        return handleOneTimeCheckout(session, event);
    }

    const userId = session.client_reference_id;

    const subscriptionId = typeof session.subscription === "string"
        ? session.subscription
        : session.subscription?.id;

    if (!subscriptionId) {
        console.warn("Subscription checkout completed with no subscription id");
        return;
    }

    const subscription = await stripe.subscriptions.retrieve(
        subscriptionId,
        { expand: ["items.data.price"] }
    );

    const user = await findUser({
        userId,
        subscriptionId,
        customerId: session.customer
    });

    if (!user) {
        console.warn("Checkout completed but no matching user:", session.id);
        return;
    }

    const check = await verifySubscriptionCheckout({
        session,
        subscription,
        user,
        event
    });

    if (!check.allowed) {

        console.error(
            "Premium withheld — payment failed fraud checks for user",
            user._id.toString()
        );

        // Record the linkage anyway so the subscription is still traceable,
        // but do not grant the plan.
        await applySubscription(user, {
            status: subscription.status,
            stripeCustomerId: session.customer,
            stripeSubscriptionId: subscription.id
        });

        return;

    }

    const { currentPeriodStart, currentPeriodEnd } =
        getCurrentPeriod(subscription);

    await Manchey.findByIdAndUpdate(
        user._id,
        { $set: { stripeCustomerId: session.customer } }
    );

    await applySubscription(user, {
        plan: "premium",
        status: subscription.status,
        stripeCustomerId: session.customer,
        stripeSubscriptionId: subscription.id,
        stripePriceId: subscription.items.data[0].price.id,
        currentPeriodStart,
        currentPeriodEnd,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        failedPaymentCount: 0
    });

    console.log("Premium activated for user:", user._id.toString());

};


/**
 * One-time product checkout (the T-shirt flow).
 *
 * The old code had no handler for this at all — a completed one-time session
 * fell into the subscription branch and threw.
 */
const handleOneTimeCheckout = async (session, event) => {

    const productKey = session.metadata?.productKey;

    const user = await findUser({
        userId: session.client_reference_id,
        customerId: session.customer
    });

    const check = await verifyOneTimeCheckout({
        session,
        user,
        expected: getProduct(productKey),
        event
    });

    if (!check.allowed) {
        console.error("One-time payment rejected by fraud checks:", session.id);
        return;
    }

    console.log(
        "One-time payment verified:",
        session.id,
        productKey ?? "(no product key)"
    );

};


const handleSubscriptionCreated = async (subscription, event) => {

    console.log("Subscription created:", subscription.status);

    const user = await findUser({
        userId: subscription.metadata?.userId,
        subscriptionId: subscription.id,
        customerId: subscription.customer
    });

    if (!user) {
        console.warn("No user for subscription:", subscription.id);
        return;
    }

    const check = await verifySubscriptionCheckout({
        subscription,
        user,
        event
    });

    const { currentPeriodStart, currentPeriodEnd } =
        getCurrentPeriod(subscription);

    await applySubscription(user, {
        plan: check.allowed ? "premium" : "free",
        status: subscription.status,
        stripeCustomerId: subscription.customer,
        stripeSubscriptionId: subscription.id,
        stripePriceId: subscription.items.data[0].price.id,
        currentPeriodStart,
        currentPeriodEnd,
        cancelAtPeriodEnd: subscription.cancel_at_period_end
    });

    console.log("User subscription updated successfully");

};


/**
 * Renewals, plan changes, pauses and scheduled cancellations all land here.
 */
const handleSubscriptionUpdated = async (subscription) => {

    const user = await findUser({
        userId: subscription.metadata?.userId,
        subscriptionId: subscription.id,
        customerId: subscription.customer
    });

    if (!user) {
        console.warn("No user for updated subscription:", subscription.id);
        return;
    }

    const { currentPeriodStart, currentPeriodEnd } =
        getCurrentPeriod(subscription);

    // Losing a good standing status drops the plan back to free immediately;
    // cancel_at_period_end alone does not, since access runs to the period end.
    const entitled = ["active", "trialing"].includes(subscription.status);

    await applySubscription(user, {
        plan: entitled ? "premium" : "free",
        status: subscription.status,
        stripePriceId: subscription.items.data[0]?.price?.id,
        currentPeriodStart,
        currentPeriodEnd,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        canceledAt: subscription.canceled_at
            ? new Date(subscription.canceled_at * 1000)
            : null
    });

    console.log(
        "Subscription updated:",
        subscription.id,
        "->",
        subscription.status,
        subscription.cancel_at_period_end ? "(cancels at period end)" : ""
    );

};


const handleSubscriptionDeleted = async (subscription) => {

    const user = await findUser({
        userId: subscription.metadata?.userId,
        subscriptionId: subscription.id,
        customerId: subscription.customer
    });

    if (!user) {
        console.warn("No user for deleted subscription:", subscription.id);
        return;
    }

    await applySubscription(user, {
        plan: "free",
        status: "canceled",
        cancelAtPeriodEnd: false,
        canceledAt: new Date(),
        stripePriceId: null
    });

    console.log("Subscription canceled for user:", user._id.toString());

};


/**
 * Successful renewal payment — extends the access window.
 */
const handleInvoicePaid = async (invoice) => {

    const subscriptionId = getInvoiceSubscriptionId(invoice);

    if (!subscriptionId) {
        console.log("Invoice paid (non-subscription):", invoice.id);
        return;
    }

    const user = await findUser({
        subscriptionId,
        customerId: invoice.customer
    });

    if (!user) {
        console.warn("No user for paid invoice:", invoice.id);
        return;
    }

    const subscription = await stripe.subscriptions.retrieve(subscriptionId);

    const { currentPeriodStart, currentPeriodEnd } =
        getCurrentPeriod(subscription);

    await applySubscription(user, {
        plan: ["active", "trialing"].includes(subscription.status)
            ? "premium"
            : "free",
        status: subscription.status,
        currentPeriodStart,
        currentPeriodEnd,
        lastInvoiceId: invoice.id,
        lastPaymentStatus: "paid",
        failedPaymentCount: 0
    });

    console.log("Renewal recorded for user:", user._id.toString());

};


/**
 * Failed renewal. Stripe keeps retrying per your dunning settings, so access
 * is not pulled on the first failure — the status transition to past_due /
 * unpaid / canceled is what actually revokes it.
 */
const handleInvoiceFailed = async (invoice) => {

    const subscriptionId = getInvoiceSubscriptionId(invoice);

    if (!subscriptionId) {
        return;
    }

    const user = await findUser({
        subscriptionId,
        customerId: invoice.customer
    });

    if (!user) {
        console.warn("No user for failed invoice:", invoice.id);
        return;
    }

    const failures = (user.subscription?.failedPaymentCount ?? 0) + 1;

    await applySubscription(user, {
        status: "past_due",
        lastInvoiceId: invoice.id,
        lastPaymentStatus: "failed",
        failedPaymentCount: failures
    });

    console.warn(
        "Payment failed for user:",
        user._id.toString(),
        `(attempt ${failures})`
    );

};


/**
 * A dispute is the strongest possible signal that a payment was fraudulent.
 * Access goes immediately, the card is blacklisted, and the account is
 * blocked from starting a new checkout.
 */
const handleDisputeCreated = async (dispute) => {

    const chargeId = typeof dispute.charge === "string"
        ? dispute.charge
        : dispute.charge?.id;

    const charge = chargeId
        ? await stripe.charges.retrieve(chargeId)
        : null;

    await blacklistDisputedCard(charge);

    const user = await findUser({
        customerId: charge?.customer ?? dispute.customer
    });

    if (!user) {
        console.warn("Dispute with no matching user:", dispute.id);
        return;
    }

    await Manchey.findByIdAndUpdate(
        user._id,
        { $set: { paymentBlocked: true } }
    );

    await applySubscription(user, {
        plan: "free",
        status: "unpaid",
        lastPaymentStatus: "disputed"
    });

    console.error(
        "Access revoked after dispute for user:",
        user._id.toString()
    );

};


const handleChargeRefunded = async (charge) => {

    const user = await findUser({ customerId: charge.customer });

    if (!user) {
        return;
    }

    // Partial refunds leave the subscription intact.
    if (charge.amount_refunded < charge.amount) {
        console.log("Partial refund, access retained:", charge.id);
        return;
    }

    await applySubscription(user, {
        plan: "free",
        status: "canceled",
        lastPaymentStatus: "refunded"
    });

    console.log("Access revoked after full refund:", user._id.toString());

};


/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

const HANDLERS = {

    "checkout.session.completed": handleCheckoutCompleted,

    "customer.subscription.created": handleSubscriptionCreated,

    "customer.subscription.updated": handleSubscriptionUpdated,

    "customer.subscription.deleted": handleSubscriptionDeleted,

    "invoice.paid": handleInvoicePaid,

    "invoice.payment_succeeded": handleInvoicePaid,

    "invoice.payment_failed": handleInvoiceFailed,

    "charge.dispute.created": handleDisputeCreated,

    "charge.refunded": handleChargeRefunded

};


export const processWebhook = async (event) => {

    console.log("Webhook Event:", event.type);

    /**
     * Claim the event atomically. Upserting rather than create+find means two
     * concurrent deliveries of the same event cannot both get through.
     */
    const record = await WebhookEvent.findOneAndUpdate(

        { eventId: event.id },

        {
            $setOnInsert: { eventId: event.id, type: event.type },
            $inc: { attempts: 1 }
        },

        { upsert: true, returnDocument: "after" }

    );

    if (record.processed) {
        console.log("Duplicate Event:", event.id);
        return;
    }

    const handler = HANDLERS[event.type];

    if (!handler) {

        console.log("Unhandled Event:", event.type);

        // Nothing to do, but mark it done so retries stop.
        await WebhookEvent.updateOne(
            { eventId: event.id },
            { $set: { processed: true, processedAt: new Date() } }
        );

        return;

    }

    try {

        await handler(event.data.object, event);

        await WebhookEvent.updateOne(
            { eventId: event.id },
            {
                $set: { processed: true, processedAt: new Date() },
                $unset: { lastError: "" }
            }
        );

    } catch (error) {

        /**
         * Leave processed:false so Stripe's retry is allowed through the
         * duplicate check and the event gets another chance.
         */
        await WebhookEvent.updateOne(
            { eventId: event.id },
            { $set: { lastError: error.message } }
        );

        throw error;

    }

};
