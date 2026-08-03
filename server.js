import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import router from "./routes/routes.collect.js";
import webhookRoutes from "./routes/webhook.routes.js";
import connectDB from "./config/database.js";
import { notFound, errorHandler } from "./middleware/error.middleware.js";

dotenv.config();

const app = express();

await connectDB();


app.use(cors());

app.use((req, res, next) => {
    console.log(req.method, req.originalUrl);
    next();
});


/**
 * Mounted before express.json(). Signature verification hashes the exact bytes
 * Stripe sent, so this route must receive the raw body — a parsed one fails
 * verification every time.
 */
app.use(
    "/api/payment/webhook",
    express.raw({ type: "application/json" }),
    webhookRoutes
);


app.use(express.json());


app.get("/api/health", (req, res) => {
    res.json({ success: true, message: "backend running successfully." });
});

app.use("/api", router);


/** Test console at http://localhost:PORT/ */
app.use(express.static("public"));

/**
 * Stripe redirects back to these paths after checkout. They serve the same
 * single page, which reads the path and shows the outcome.
 */
app.get(["/success", "/cancel"], (req, res) => {
    res.sendFile("index.html", { root: "public" });
});


app.use(notFound);
app.use(errorHandler);


const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`backend running on port ${PORT}`);
    console.log(`http://localhost:${PORT}`);
});
