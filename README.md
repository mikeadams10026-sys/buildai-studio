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

## Generated workspace editing and history

Generated management systems include editable record tables. Each row is instructed to show an **Edit** action that opens a pre-filled form so the user can update the record's information.

Published workspaces expose a protected History API at `GET /api/workspaces/:id/history`. The server records workspace sign-ins and record creation, edits, and deletions, including timestamps and before/after values for changes. The generated app is instructed to show these events in a History dashboard and refresh the list after changes.

The `workspace_records` and `workspace_activity` tables are persisted in PostgreSQL when `DATABASE_URL` is configured and the database is available. Without a working database, the local fallback uses in-memory storage; those records and history are lost when the process restarts.

## Important product scope

The generated application is an AI-created management-system prototype. Its record APIs, shared workspace password and activity audit trail are available in published workspaces. Role labels in generated screens are not a substitute for separately enforced individual user accounts and permissions. Real integrations (such as SMS, email, payment providers and external business services) must be configured separately.

## Payment safety

BuildAI Studio never collects card numbers, CVVs, or mobile-money PINs. Paystack hosts the secure payment page. The server checks transaction status, amount, and currency before unlocking the design studio.
