/**
 * Server-side price catalog.
 *
 * Nothing that determines what a customer is charged may come from the
 * request body. createPaymentIntent used to take `amount` straight from
 * the client, so anyone could pay 1 cent for a 400-unit product. Clients
 * now send a product *key*; the server resolves the money.
 */

/** One-time products, keyed by the id the client is allowed to send. */
export const PRODUCTS = {

    tshirt: {
        key: "tshirt",
        name: "T-Shirt",
        description: "Blue T-Shirt with chest print",
        currency: "inr",
        /** Minor units (paise/cents), exactly as Stripe expects. */
        unitAmount: 40000
    }

};


/**
 * Price ids that are allowed to grant premium. A checkout completed against
 * any other price is treated as suspicious — that is the shape of the
 * "attacker creates their own $0.50 price and checks out with it" attack.
 *
 * Resolved on each call rather than at import time: module evaluation can
 * happen before dotenv.config() runs, which would silently freeze this to an
 * empty list and disable the price check.
 */
export const getPremiumPriceIds = () =>
    [process.env.STRIPE_PREMIUM_PRICE_ID].filter(Boolean);


export const getProduct = (key) => PRODUCTS[key] ?? null;


export const isPremiumPrice = (priceId) =>
    getPremiumPriceIds().includes(priceId);
