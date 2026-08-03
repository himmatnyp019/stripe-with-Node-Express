import stripe from "../config/stripe.js";
import Manchey from "../models/manchey.js";

/**
 * Stripe API helpers shared by the controllers.
 *
 * This file existed but was empty; the controllers were each talking to the
 * Stripe SDK directly, which is why customer creation and price selection had
 * drifted apart between the one-time and subscription flows.
 */


/**
 * Returns the Stripe customer for a user, creating one on first use.
 *
 * Reusing the customer is what makes billing history, saved cards and the
 * customer portal work — creating a fresh customer per checkout loses all of it.
 */
export const getOrCreateCustomer = async (user) => {

    if (user.stripeCustomerId) {

        try {

            const existing = await stripe.customers.retrieve(
                user.stripeCustomerId
            );

            if (!existing.deleted) {
                return existing.id;
            }

        } catch (error) {
            console.warn(
                "Stored customer id no longer valid, recreating:",
                error.message
            );
        }

    }

    const customer = await stripe.customers.create({
        email: user.email,
        name: user.name,
        metadata: { userId: user._id.toString() }
    });

    await Manchey.findByIdAndUpdate(
        user._id,
        { $set: { stripeCustomerId: customer.id, "subscription.stripeCustomerId": customer.id } }
    );

    return customer.id;

};


/**
 * Finds the user's live subscription at Stripe, if any.
 *
 * Checked before starting a new checkout so a user cannot end up paying for
 * two concurrent subscriptions by clicking subscribe twice.
 */
export const getActiveSubscription = async (customerId) => {

    if (!customerId) {
        return null;
    }

    const subscriptions = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 10
    });

    return subscriptions.data.find((sub) =>
        ["active", "trialing", "past_due"].includes(sub.status)
    ) ?? null;

};


/** Schedules a cancellation at the end of the paid period. */
export const cancelAtPeriodEnd = async (subscriptionId) =>
    stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: true
    });


/** Undoes a scheduled cancellation. */
export const resumeSubscription = async (subscriptionId) =>
    stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: false
    });
