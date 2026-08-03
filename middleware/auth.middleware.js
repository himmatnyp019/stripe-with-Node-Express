import jwt from "jsonwebtoken";
import Manchey from "../models/manchey.js";

/**
 * Identity and entitlement gates.
 *
 * Before this, every endpoint took the caller's email out of the request body
 * and trusted it — anyone could act as anyone. Routes that matter now resolve
 * identity from a signed token instead.
 */

const isProduction = () => process.env.NODE_ENV === "production";


/** Issues the token the client sends back on protected routes. */
export const signToken = (user) =>
    jwt.sign(
        { sub: user._id.toString(), email: user.email },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN ?? "7d" }
    );


/**
 * Resolves req.user, or 401s.
 *
 * In development, with no JWT_SECRET configured, an `x-user-email` header is
 * accepted so the existing email-based flow keeps working. That fallback is
 * hard-disabled in production — a spoofable header must never gate paid
 * features on a live deployment.
 */
const resolveUser = async (req) => {

    const header = req.headers.authorization ?? "";

    const token = header.startsWith("Bearer ")
        ? header.slice(7)
        : null;

    if (token && process.env.JWT_SECRET) {

        const payload = jwt.verify(token, process.env.JWT_SECRET);

        return Manchey.findById(payload.sub);

    }

    if (!isProduction() && req.headers["x-user-email"]) {

        console.warn(
            "[auth] Falling back to x-user-email — development only. " +
            "Set JWT_SECRET to enable real authentication."
        );

        return Manchey.findOne({
            email: String(req.headers["x-user-email"]).toLowerCase()
        });

    }

    return null;

};


export const requireUser = async (req, res, next) => {

    try {

        const user = await resolveUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required"
            });
        }

        req.user = user;

        next();

    } catch (error) {

        return res.status(401).json({
            success: false,
            message: "Invalid or expired token"
        });

    }

};


/**
 * Populates req.user when credentials are present but never rejects.
 *
 * Used on the checkout entry points, which must stay reachable by signed-out
 * visitors while still linking the payment to an account when we know one.
 */
export const optionalUser = async (req, res, next) => {

    try {
        req.user = await resolveUser(req);
    } catch (error) {
        req.user = null;
    }

    next();

};


/**
 * Gates a route behind an active paid subscription.
 *
 * Entitlement is read from our own database, which the webhook pipeline keeps
 * in sync — never from anything the client sends.
 */
export const requirePremium = (req, res, next) => {

    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Authentication required"
        });
    }

    if (!req.user.hasPremiumAccess()) {

        return res.status(403).json({
            success: false,
            message: "Premium subscription required",
            subscription: {
                plan: req.user.subscription?.plan ?? "free",
                status: req.user.subscription?.status ?? "inactive",
                currentPeriodEnd: req.user.subscription?.currentPeriodEnd ?? null
            }
        });

    }

    next();

};
