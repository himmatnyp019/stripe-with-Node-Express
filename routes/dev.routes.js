import { Router } from "express";
import Manchey from "../models/manchey.js";
import WebhookEvent from "../models/WebhookEvent.js";
import FraudFlag from "../models/FraudFlag.js";
import CardFingerprint from "../models/CardFingerprint.js";

/**
 * Inspection endpoints for the local test console.
 *
 * These expose raw billing state, so the whole router refuses to serve
 * anything outside development.
 */
const devRoutes = Router();


devRoutes.use((req, res, next) => {

    if (process.env.NODE_ENV === "production") {
        return res.status(404).json({
            success: false,
            message: "Not found"
        });
    }

    next();

});


/** Recent webhook deliveries, newest first — shows retries and failures. */
devRoutes.get("/webhook-events", async (req, res) => {

    const events = await WebhookEvent
        .find()
        .sort({ createdAt: -1 })
        .limit(25)
        .lean();

    res.json({ success: true, events });

});


/** Every non-passing fraud verdict, with the rules that fired. */
devRoutes.get("/fraud-flags", async (req, res) => {

    const flags = await FraudFlag
        .find()
        .sort({ createdAt: -1 })
        .limit(25)
        .lean();

    res.json({ success: true, flags });

});


/** Cards seen, and how many accounts each has touched. */
devRoutes.get("/cards", async (req, res) => {

    const cards = await CardFingerprint
        .find()
        .sort({ updatedAt: -1 })
        .limit(25)
        .lean();

    res.json({
        success: true,
        cards: cards.map((c) => ({
            brand: c.brand,
            last4: c.last4,
            country: c.country,
            accountCount: c.users?.length ?? 0,
            disputed: c.disputed
        }))
    });

});


/** Full user document, for confirming what the webhooks actually wrote. */
devRoutes.get("/user", async (req, res) => {

    const email = String(req.query.email ?? "").toLowerCase().trim();

    if (!email) {
        return res.status(400).json({
            success: false,
            message: "email query parameter is required"
        });
    }

    const user = await Manchey.findOne({ email }).lean();

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "No user with that email"
        });
    }

    res.json({ success: true, user });

});


export default devRoutes;
