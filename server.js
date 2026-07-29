import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import Stripe from "stripe";
import router from "./routes/routes.collect.js";



//load environment variables
dotenv.config();


//create express
const app = express();


//middlewares
app.use(express.json()); //api respond in json
app.use(cors()); //policy for apis

//initing stripe
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

//test api
app.get('/',(req,res) =>{
    res.send("backend running successfully.");
})

//setting real apis
app.use("/api", router);

//setting backend port (localhosts)
const PORT = process.env.PORT || 5000;

app.listen(PORT, () =>{
    console.log("backend runnnig on port 5000");
    console.log("http://localhost:5000");
})