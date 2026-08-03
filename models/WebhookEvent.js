import mongoose from "mongoose";


const webhookEventSchema = new mongoose.Schema({

    eventId: {
        type: String,
        required: true,
        unique: true
    },

    type: {
        type: String,
        required: true
    },

    /**
     * False until the handler completes. A failed event stays false so the
     * Stripe retry is allowed through the duplicate check instead of being
     * swallowed — the old code marked events processed before running them,
     * so anything that threw was lost permanently.
     */
    processed: {
        type: Boolean,
        default: false
    },

    attempts: {
        type: Number,
        default: 0
    },

    lastError: String,

    processedAt: Date

}, {
    timestamps: true
});


/** Stripe only retries for ~3 days; keep 30 and let Mongo reclaim the rest. */
webhookEventSchema.index(
    { createdAt: 1 },
    { expireAfterSeconds: 60 * 60 * 24 * 30 }
);


export default mongoose.model(
    "WebhookEvent",
    webhookEventSchema
);
