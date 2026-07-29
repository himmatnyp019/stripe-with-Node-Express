# Stripe Payment API (Node.js + Express)

A simple Stripe payment backend implementation using **Node.js**, **Express**, and the official **Stripe SDK**.

This project demonstrates two Stripe payment approaches:

1. **Stripe Checkout Session** — Redirect users to Stripe's hosted checkout page.
2. **Stripe Payment Intent** — Create a payment intent and handle custom payment UI flow from the frontend.

---

## 🚀 Features

* Node.js + Express backend
* ES6 Module syntax (`import/export`)
* Stripe API integration
* Stripe Checkout Session API
* Stripe Payment Intent API
* Environment variable configuration
* Clean route/controller structure

---

## 📂 Project Structure

```
backend/
│
├── controllers/
│   └── payment.controller.js
│
├── routes/
│   ├── payment.routes.js
│   └── routes.collect.js
│
├── screenshots/
│   ├── checkout-session.png
│   └── payment-intent.png
│
├── .env
├── package.json
└── server.js
```

---

# 🛠️ Installation

Clone the repository:

```bash
git clone <repository-url>
```

Go inside the project:

```bash
cd backend
```

Install dependencies:

```bash
npm install
```

---

# 🔐 Environment Setup

Create a `.env` file in the root directory:

```env
PORT=5000
STRIPE_SECRET_KEY=your_stripe_secret_key
```
![Stripe Payment Intent](./ss/s3.png)


Get your Stripe test secret key from:

```
Stripe Dashboard
→ Developers
→ API Keys
→ Test Mode
```

---

# ▶️ Start the Server

Development mode:

```bash
npm run dev
```

or

```bash
npm start
```

Server will run:

```
http://localhost:5000
```

---

# 💳 API Endpoints

## 1. Stripe Checkout Session API

Creates a Stripe hosted checkout page.

### Endpoint

```
POST
/api/payment/create-session
```

### Request Body

```json
{
    "userEmail": "customer@example.com"
}
```

### Example Response

```json
{
    "success": true,
    "url": "https://checkout.stripe.com/..."
}
```

The returned URL redirects the customer to Stripe's secure checkout page.

---

## Checkout Session Flow

```
Client
  |
  | userEmail
  ↓
Backend API
  |
  | Create Checkout Session
  ↓
Stripe Checkout
  |
  | Customer Payment
  ↓
Success / Cancel URL
```

![Stripe Checkout Session](./ss/s1.png)

---

# 💰 2. Stripe Payment Intent API

Creates a PaymentIntent for custom payment UI integration.

### Endpoint

```
POST
/api/payment/create
```

### Request Body

```json
{
    "amount": 5000
}
```

Amount is provided in the smallest currency unit.

Example:

```
5000 = $50.00 USD
```

### Example Response

```json
{
    "success": true,
    "clientSecret": "pi_xxxxxxxxx_secret_xxxxx"
}
```

The `clientSecret` is used by the frontend with Stripe.js to confirm the payment.

---

## Payment Intent Flow

```
React Frontend
       |
       | Request PaymentIntent
       ↓
Node.js Backend
       |
       | Stripe Secret Key
       ↓
Stripe API
       |
       | Return clientSecret
       ↓
Frontend Stripe Elements
       |
       ↓
Payment Confirmation
```

![Stripe Payment Intent](./ss/s2.png)

---

# 📦 Dependencies

Main packages used:

```json
{
  "express": "API server",
  "stripe": "Stripe SDK",
  "dotenv": "Environment variables",
  "cors": "Cross-origin requests"
}
```

---

# 🔒 Security Notes

* Never expose `STRIPE_SECRET_KEY` in frontend code.
* Secret keys should only exist in the backend.
* Use Stripe Test Mode while developing.
* Always validate payment amounts on the backend.


---

# 🧪 Testing

You can test payments using Stripe test cards.

Example:

```
Card Number:
4242 4242 4242 4242

Expiry:
Any future date

CVC:
Any 3 digits
```

---

# Future Improvements

* Add React frontend with Stripe Elements
* Add webhook handling
* Store payment records in MongoDB
* Add authentication
* Add subscription payments
* Add order management system

---

## Author

Developed using:

* Node.js
* Express.js
* Stripe API
* JavaScript ES Modules
