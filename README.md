# BuildAI Studio

BuildAI Studio is an AI-powered storefront and design studio for ordering management-system prototypes.

## Customer journey

1. The customer chooses School, Real Estate, Hospital, or the free Church plan.
2. The customer enters their name, organisation, email, and phone number.
3. Paid plans are sent to Paystack's hosted checkout.
4. The server verifies the payment reference, amount, and currency.
5. A verified customer can choose colours, layout style, and management modules.
6. The AI generates a front-end prototype that can be previewed and exported.

## Render configuration

This app requires a Render PostgreSQL database for saved orders and generated prototypes.

Add these environment variables to the BuildAI Studio Web Service:

- \`DATABASE_URL\`: the database's **Internal Database URL** from Render Postgres.
- \`PAYSTACK_SECRET_KEY\`: Paystack test secret key while testing; use the live secret key only after successful tests and merchant approval.
- \`PAYSTACK_WEBHOOK_SECRET\`: the Paystack webhook signing secret (starts with \`whsec_\`) from Paystack Dashboard → Developers → API configuration.
- \`GROQ_API_KEY\`: Groq API key.
- \`AI_BASE_URL\`: \`https://api.groq.com/openai/v1\` (optional; this is the default).
- \`AI_MODEL\`: \`openai/gpt-oss-120b\` (optional; this is the default).
- \`PUBLIC_BASE_URL\`: \`https://buildai-studio.onrender.com\` (optional; set this if you use a custom domain).

Use Render's Internal Database URL when the database and web service are in the same Render region. Do not commit database URLs or API keys to GitHub.

## Paystack webhook

Set the webhook URL in Paystack Dashboard to:

\`https://buildai-studio.onrender.com/api/paystack/webhook\`

Subscribe to the \`charge.success\` event. Test-mode and live-mode webhooks are configured separately.

## Local development

- Node.js 18 or newer
- \`npm install\`
- Set the environment variables above
- \`npm start\`

## Important product scope

The generated system is currently a front-end prototype with sample data. It can be previewed and exported as HTML. Separate customer hosting, production database schemas, secure user accounts and role permissions, real integrations, and automatic publishing to a unique customer URL are not yet implemented.

## Payment safety

BuildAI Studio never collects card numbers, CVVs, or mobile-money PINs. Paystack hosts the secure payment page. The server checks transaction status, amount, and currency before unlocking the design studio.
