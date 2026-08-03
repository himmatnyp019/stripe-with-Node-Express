import mongoose from "mongoose";


/**
 * Tracks which accounts a given card has been used on.
 *
 * Stripe's `fingerprint` is stable for the same card across customers, so a
 * fingerprint attached to many unrelated users is the classic signature of
 * one stolen/shared card farming accounts.
 */
const cardFingerprintSchema = new mongoose.Schema({

    fingerprint: {
        type: String,
        required: true,
        unique: true
    },

    users: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Manchey"
    }],

    last4: String,

    brand: String,

    country: String,

    /** Set once a charge on this card is disputed or refunded as fraudulent. */
    disputed: {
        type: Boolean,
        default: false
    }

}, {
    timestamps: true
});


export default mongoose.model(
    "CardFingerprint",
    cardFingerprintSchema
);
