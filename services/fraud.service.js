import stripe from "../config/stripe.js";
import { isPremiumPrice, getPremiumPriceIds } from "../config/catalog.js";
import FraudFlag from "../models/FraudFlag.js";
import CardFingerprint from "../models/CardFingerprint.js";

/**
 * Fake / fraudulent payment detection.
 *
 * The threat model is not "Stripe lied to us" — signature verification covers
 * that. It is everything an attacker can still do while talking to a genuine
 * Stripe: check out against a price they created themselves, pay with a
 * test-mode key, replay an old event, farm accounts with one stolen card, or
 * complete a session that never actually captured money.
 *
 * Every rule returns a weight; the weights are summed into a verdict.
 * Nothing here charges or refunds anything — it decides whether the webhook
 * pipeline is allowed to grant premium.
 */

/** score >= REJECT withholds access outright. */
const REJECT_THRESHOLD = 100;

/** score >= REVIEW grants access but files a flag for a human. */
const REVIEW_THRESHOLD = 40;

/** Stripe retries a failing webhook for ~3 days; anything older is a replay. */
const MAX_EVENT_AGE_SECONDS = 60 * 60 * 24 * 4;

/** How many distinct accounts one card may touch before it looks like farming. */
const MAX_ACCOUNTS_PER_CARD = 3;


class Findings {

    constructor() {
        this.reasons = [];
    }

    add(code, weight, detail) {
        this.reasons.push({ code, weight, detail });
    }

    get score() {
        return this.reasons.reduce((sum, r) => sum + r.weight, 0);
    }

    get verdict() {

        if (this.score >= REJECT_THRESHOLD) {
            return "reject";
        }

        if (this.score >= REVIEW_THRESHOLD) {
            return "review";
        }

        return "pass";

    }

}


/**
 * Rules that apply to any event, regardless of what it is about.
 */
const checkEvent = (event, findings) => {

    if (!event) {
        return;
    }

    // A test-mode object must never unlock a production account. This is the
    // single cheapest attack there is: point a test key at the live webhook.
    const expectLive = process.env.NODE_ENV === "production";

    if (expectLive && event.livemode === false) {
        findings.add(
            "LIVEMODE_MISMATCH",
            100,
            "Test-mode event received on a production deployment"
        );
    }

    const ageSeconds = Math.floor(Date.now() / 1000) - (event.created ?? 0);

    if (event.created && ageSeconds > MAX_EVENT_AGE_SECONDS) {
        findings.add(
            "EVENT_TOO_OLD",
            100,
            `Event is ${Math.floor(ageSeconds / 86400)} days old — replay suspected`
        );
    }

};


/**
 * Rules about the user the payment is being applied to.
 */
const checkUser = (user, findings) => {

    if (!user) {
        findings.add(
            "UNKNOWN_USER",
            100,
            "Payment could not be matched to a user record"
        );
        return;
    }

    if (user.paymentBlocked) {
        findings.add(
            "USER_BLOCKED",
            100,
            "User was previously blocked for payment abuse"
        );
    }

};


/**
 * Pulls the charge behind a payment intent so we can read Radar's verdict and
 * the card checks. Returns null for flows with no charge yet (trials, $0).
 */
const getCharge = async (paymentIntentId) => {

    if (!paymentIntentId) {
        return null;
    }

    try {

        const intent = await stripe.paymentIntents.retrieve(
            paymentIntentId,
            { expand: ["latest_charge"] }
        );

        return intent.latest_charge ?? null;

    } catch (error) {

        console.error(
            "Fraud check: could not load payment intent",
            paymentIntentId,
            error.message
        );

        return null;

    }

};


/**
 * Radar outcome + card verification checks on the actual charge.
 */
const checkCharge = (charge, findings) => {

    if (!charge) {
        return;
    }

    const outcome = charge.outcome ?? {};

    if (outcome.type === "blocked") {
        findings.add(
            "RADAR_BLOCKED",
            100,
            "Stripe Radar blocked this charge"
        );
    }

    if (outcome.risk_level === "highest") {
        findings.add(
            "RADAR_RISK_HIGHEST",
            60,
            `Radar risk score ${outcome.risk_score ?? "n/a"}`
        );
    } else if (outcome.risk_level === "elevated") {
        findings.add(
            "RADAR_RISK_ELEVATED",
            30,
            `Radar risk score ${outcome.risk_score ?? "n/a"}`
        );
    }

    if (charge.refunded) {
        findings.add(
            "CHARGE_REFUNDED",
            100,
            "Charge has already been refunded"
        );
    }

    if (charge.disputed) {
        findings.add(
            "CHARGE_DISPUTED",
            100,
            "Charge is under dispute"
        );
    }

    const card = charge.payment_method_details?.card;

    if (!card) {
        return;
    }

    const checks = card.checks ?? {};

    if (checks.cvc_check === "fail") {
        findings.add(
            "CVC_CHECK_FAILED",
            40,
            "CVC verification failed"
        );
    }

    if (checks.address_postal_code_check === "fail") {
        findings.add(
            "POSTAL_CHECK_FAILED",
            25,
            "Postal code verification failed"
        );
    }

    // Prepaid cards are disproportionately used for throwaway fraud. Not
    // damning on its own — deliberately weighted below the review threshold.
    if (card.funding === "prepaid") {
        findings.add(
            "PREPAID_CARD",
            15,
            "Paid with a prepaid card"
        );
    }

};


/**
 * Records the card against the user and flags cards spread across accounts.
 */
const checkCardReuse = async (charge, user, findings) => {

    const card = charge?.payment_method_details?.card;

    const fingerprint = card?.fingerprint;

    if (!fingerprint || !user) {
        return;
    }

    const record = await CardFingerprint.findOneAndUpdate(

        { fingerprint },

        {
            $addToSet: { users: user._id },
            $set: {
                last4: card.last4,
                brand: card.brand,
                country: card.country
            }
        },

        { upsert: true, returnDocument: "after" }

    );

    if (record.disputed) {
        findings.add(
            "CARD_PREVIOUSLY_DISPUTED",
            100,
            `Card ending ${card.last4} has a prior dispute`
        );
    }

    if (record.users.length > MAX_ACCOUNTS_PER_CARD) {
        findings.add(
            "CARD_SHARED_ACROSS_ACCOUNTS",
            60,
            `Card ending ${card.last4} used on ${record.users.length} accounts`
        );
    }

};


/**
 * The core "did they actually pay what we asked" check for a checkout session.
 */
const checkSessionIntegrity = (session, findings) => {

    // Subscriptions with a trial legitimately complete with nothing captured.
    const isFree = (session.amount_total ?? 0) === 0;

    if (session.payment_status !== "paid" && !isFree) {
        findings.add(
            "PAYMENT_NOT_COMPLETED",
            100,
            `payment_status is "${session.payment_status}", not "paid"`
        );
    }

    if (session.status === "expired") {
        findings.add(
            "SESSION_EXPIRED",
            100,
            "Checkout session expired"
        );
    }

};


/**
 * Confirms the subscription is for a price we actually sell.
 *
 * Without this, an attacker creates their own Price in your account (or
 * reuses a cheap one) and checks out with it — Stripe reports a perfectly
 * genuine paid subscription, and naive code grants premium for pennies.
 */
const checkSubscriptionPrice = (subscription, findings) => {

    const items = subscription?.items?.data ?? [];

    if (items.length === 0) {
        findings.add(
            "NO_SUBSCRIPTION_ITEMS",
            100,
            "Subscription has no line items"
        );
        return;
    }

    const priceId = items[0].price?.id;

    if (getPremiumPriceIds().length === 0) {
        console.warn(
            "Fraud check: no premium price ids configured — price check skipped"
        );
        return;
    }

    if (!isPremiumPrice(priceId)) {
        findings.add(
            "PRICE_NOT_IN_CATALOG",
            100,
            `Price ${priceId} is not a configured premium price`
        );
    }

};


/**
 * Persists the outcome so there is an audit trail for every payment decision,
 * not just the rejected ones.
 */
const record = async (findings, context) => {

    const verdict = findings.verdict;

    const flag = {
        ...context,
        score: findings.score,
        verdict,
        reasons: findings.reasons,
        accessWithheld: verdict === "reject"
    };

    // "pass" with nothing to say is noise; don't store it.
    if (verdict !== "pass") {

        await FraudFlag.create(flag);

        console.warn(
            `Fraud check ${verdict.toUpperCase()} (score ${findings.score}):`,
            findings.reasons.map((r) => r.code).join(", ")
        );

    }

    return {
        verdict,
        score: findings.score,
        reasons: findings.reasons,
        allowed: verdict !== "reject"
    };

};


/**
 * Verifies a completed subscription checkout before premium is granted.
 *
 * @returns {Promise<{allowed: boolean, verdict: string, score: number, reasons: object[]}>}
 */
export const verifySubscriptionCheckout = async ({
    session,
    subscription,
    user,
    event
}) => {

    const findings = new Findings();

    checkEvent(event, findings);
    checkUser(user, findings);
    checkSubscriptionPrice(subscription, findings);

    if (session) {
        checkSessionIntegrity(session, findings);
    }

    const invoiceId = subscription?.latest_invoice;

    let charge = null;

    if (invoiceId) {

        try {

            const invoice = typeof invoiceId === "string"
                ? await stripe.invoices.retrieve(invoiceId)
                : invoiceId;

            charge = await getCharge(
                invoice.payment_intent ??
                invoice.payments?.data?.[0]?.payment?.payment_intent
            );

        } catch (error) {
            console.error(
                "Fraud check: could not load invoice",
                error.message
            );
        }

    }

    checkCharge(charge, findings);
    await checkCardReuse(charge, user, findings);

    return record(findings, {
        eventId: event?.id,
        eventType: event?.type,
        user: user?._id,
        email: user?.email,
        stripeCustomerId: subscription?.customer ?? session?.customer,
        stripeSessionId: session?.id,
        stripeSubscriptionId: subscription?.id
    });

};


/**
 * Verifies a one-time payment checkout against the server-side catalog.
 *
 * `expected` comes from config/catalog.js, never from the request — this is
 * what closes the "client posts amount: 1" hole in createPaymentIntent.
 */
export const verifyOneTimeCheckout = async ({
    session,
    user,
    expected,
    event
}) => {

    const findings = new Findings();

    checkEvent(event, findings);
    checkSessionIntegrity(session, findings);

    if (user) {
        checkUser(user, findings);
    }

    if (expected) {

        if (session.amount_total !== expected.unitAmount) {
            findings.add(
                "AMOUNT_MISMATCH",
                100,
                `Paid ${session.amount_total}, expected ${expected.unitAmount}`
            );
        }

        if (session.currency?.toLowerCase() !== expected.currency.toLowerCase()) {
            findings.add(
                "CURRENCY_MISMATCH",
                100,
                `Paid in ${session.currency}, expected ${expected.currency}`
            );
        }

    } else {
        findings.add(
            "UNKNOWN_PRODUCT",
            100,
            "Session has no resolvable catalog product"
        );
    }

    const charge = await getCharge(session.payment_intent);

    checkCharge(charge, findings);
    await checkCardReuse(charge, user, findings);

    return record(findings, {
        eventId: event?.id,
        eventType: event?.type,
        user: user?._id,
        email: user?.email ?? session.customer_email,
        stripeCustomerId: session.customer,
        stripeSessionId: session.id,
        stripePaymentIntentId: typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id
    });

};


/**
 * Marks a card as disputed so every future payment from it is rejected on
 * sight. Called from the charge.dispute.created handler.
 */
export const blacklistDisputedCard = async (charge) => {

    const fingerprint =
        charge?.payment_method_details?.card?.fingerprint;

    if (!fingerprint) {
        return;
    }

    await CardFingerprint.updateOne(
        { fingerprint },
        { $set: { disputed: true } },
        { upsert: true }
    );

    console.warn(
        "Card blacklisted after dispute:",
        charge.payment_method_details.card.last4
    );

};
