import mongoose from "mongoose";

/**
 * Every status Stripe can put a subscription into.
 *
 * The old list was missing incomplete / incomplete_expired / paused, which
 * Stripe emits routinely — a subscription whose first payment needs SCA
 * arrives as "incomplete" and used to fail enum validation.
 */
export const SUBSCRIPTION_STATUSES = [
    "inactive",
    "incomplete",
    "incomplete_expired",
    "trialing",
    "active",
    "past_due",
    "canceled",
    "unpaid",
    "paused"
];


/** Statuses that should actually unlock paid features. */
export const ENTITLED_STATUSES = [
    "active",
    "trialing"
];


const subscriptionSchema = new mongoose.Schema({

    plan: {
        type: String,
        enum: ["free", "premium"],
        default: "free"
    },

    status: {
        type: String,
        enum: SUBSCRIPTION_STATUSES,
        default: "inactive"
    },

    stripeCustomerId: {
        type: String,
        default: null
    },

    stripeSubscriptionId: {
        type: String,
        default: null
    },

    stripePriceId: {
        type: String,
        default: null
    },

    currentPeriodStart: Date,

    currentPeriodEnd: Date,

    cancelAtPeriodEnd: {
        type: Boolean,
        default: false
    },

    canceledAt: Date,

    lastInvoiceId: String,

    lastPaymentStatus: String,

    /** Consecutive failed renewal attempts, reset on a successful payment. */
    failedPaymentCount: {
        type: Number,
        default: 0
    },

    updatedAt: {
        type: Date,
        default: Date.now
    }

}, { _id: false });


const userSchema = new mongoose.Schema({

    name: {
        type: String,
        required: true
    },

    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },

    /**
     * Top-level customer id. The checkout handler used to write this field
     * but the schema never declared it, so strict mode silently dropped it.
     */
    stripeCustomerId: {
        type: String,
        default: null,
        index: true
    },

    /** Set when fraud checks revoke access; blocks further checkout attempts. */
    paymentBlocked: {
        type: Boolean,
        default: false
    },

    subscription: {
        type: subscriptionSchema,
        default: () => ({})
    }

}, {
    timestamps: true
});


/**
 * Webhooks arrive keyed by Stripe ids, not by our _id — subscription.updated
 * and subscription.deleted have no userId to look up by. These indexes are
 * what make those handlers possible.
 */
userSchema.index({ "subscription.stripeSubscriptionId": 1 });
userSchema.index({ "subscription.stripeCustomerId": 1 });


/** True when the user should have access to paid features right now. */
userSchema.methods.hasPremiumAccess = function () {

    const sub = this.subscription;

    if (!sub || sub.plan !== "premium") {
        return false;
    }

    if (!ENTITLED_STATUSES.includes(sub.status)) {
        return false;
    }

    // A canceled-at-period-end subscription stays valid until the period ends.
    if (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now()) {
        return false;
    }

    return true;

};


export default mongoose.model(
    "Manchey",
    userSchema
);
