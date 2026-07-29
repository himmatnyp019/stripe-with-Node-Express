import Stripe from "stripe";
import dotenv from "dotenv";

dotenv.config();

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export const createPaymentIntent = async (req, res) => {
    try {
        const { amount } = req.body;

        if (!amount || typeof amount !== "number" || amount <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid payment amount.",
            });
        }

        const paymentIntent = await stripe.paymentIntents.create({
            amount,
            currency: "usd",
        });

        res.status(200).json({
            success: true,
            clientSecret: paymentIntent.client_secret,
             paymentIntent,
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};

export const handlePayment = async (req, res) => {

    try {
        const { userEmail } = req.body;
        if (!userEmail) return res.status(400).send({ message: 'Please enter the email' });
        const amount = 400;

        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            line_items: [
                {
                    price_data: {
                        currency: 'inr',
                        product_data: {
                            name: 'T-Shirt',
                            description: `Blue T-Shirt with chest print`,
                        },
                        unit_amount: amount * 100,
                    },
                    quantity: 1,
                }
            ],
            customer_email: `${userEmail}`,
            success_url: `https://example.com/success`,
            cancel_url: `https://example.com/error`,
        });

        // res.redirect(303, session.url);
        res.send({ success:true, url: session.url });
    }
    catch (err) {
        console.error("Error creating session:", err);
        res.status(500).send({ message: 'Something went wrong', err });
    }
}