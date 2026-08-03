import mongoose from "mongoose";


const fraudFlagSchema = new mongoose.Schema({

    /** Stripe event that triggered the check, for tracing back. */
    eventId: {
        type: String,
        index: true
    },

    eventType: String,

    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Manchey",
        index: true
    },

    email: String,

    stripeCustomerId: String,

    stripeSessionId: String,

    stripeSubscriptionId: String,

    stripePaymentIntentId: String,

    /** Sum of the weights of every triggered rule. */
    score: {
        type: Number,
        required: true
    },

    verdict: {
        type: String,
        enum: ["pass", "review", "reject"],
        required: true,
        index: true
    },

    /** One entry per rule that fired. */
    reasons: [{
        _id: false,
        code: String,
        weight: Number,
        detail: String
    }],

    /** Whether access was actually withheld/revoked as a result. */
    accessWithheld: {
        type: Boolean,
        default: false
    },

    reviewed: {
        type: Boolean,
        default: false
    }

}, {
    timestamps: true
});


export default mongoose.model(
    "FraudFlag",
    fraudFlagSchema
);
