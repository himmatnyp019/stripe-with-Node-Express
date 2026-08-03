/** Anything that falls through the router. */
export const notFound = (req, res) => {

    res.status(404).json({
        success: false,
        message: `Route not found: ${req.method} ${req.originalUrl}`
    });

};


/**
 * Terminal error handler. Express 5 forwards rejected async handlers here
 * automatically, so controllers no longer need their own try/catch to avoid
 * crashing the process.
 */
// eslint-disable-next-line no-unused-vars -- Express identifies this by arity
export const errorHandler = (error, req, res, next) => {

    console.error("Unhandled error:", error);

    const status = error.status ?? error.statusCode ?? 500;

    res.status(status).json({
        success: false,
        message: process.env.NODE_ENV === "production" && status === 500
            ? "Internal server error"
            : error.message
    });

};
