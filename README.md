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

## Offline AI (local model)

BuildAI Studio can generate management-system prototypes without a cloud AI key by using a local model through [llama.cpp](https://github.com/ggml-org/llama.cpp). The default lightweight model is Qwen2.5-Coder-0.5B-Instruct in Q4_K_M GGUF format.

### One-time setup (internet required)

On Debian/Ubuntu Linux, clone this repository, install the Node dependencies, then download/build the local model:

\`\`\`bash
npm install
npm run offline:install
\`\`\`

The setup script downloads the model once (about 491 MB) and builds the llama.cpp server. The downloaded model is stored outside this Git repository in your user data directory.

### Start BuildAI Studio offline

\`\`\`bash
npm run offline:start
\`\`\`

Open **http://localhost:3000**. The launcher starts the local model server on 127.0.0.1:9931 and BuildAI Studio in offline mode. Once the model and application dependencies are installed, generation does not require an internet connection.

### Important limits

- The public Render website cannot use a model installed on your Chromebook. For offline generation, run this repository locally and open the localhost address above.
- The first installation needs internet access. After dependencies and the model have been downloaded, generation runs locally without Groq, an API key, PostgreSQL or internet access.
- The browser caches the main BuildAI Studio pages as an installable app shell. The local Node server and local model server must still be running for project creation and AI generation.
- The small local model is designed for low-memory computers. It can produce simpler prototypes and may be less capable than the online model.
- In offline mode, BuildAI Studio deliberately bypasses PostgreSQL and saves projects, generated HTML, workspace passwords, records and history to a private JSON data file under `~/.local/share/buildai-studio/offline-store.json` (or `$XDG_DATA_HOME/buildai-studio`). Data remains available after the app restarts.
- Offline Deploy publishes a password-protected workspace on the local computer. It is available only while the local server is running and is not a public website.
- Publishing a workspace to a public online URL still requires a working PostgreSQL database and an internet connection.
- Keep the model files out of GitHub; the installer stores them outside the repository.

## Generated workspace editing and history

Generated management systems include editable record tables. Each row is instructed to show an **Edit** action that opens a pre-filled form so the user can update the record's information.

Published workspaces expose a protected History API at `GET /api/workspaces/:id/history`. The server records workspace sign-ins and record creation, edits, and deletions, including timestamps and before/after values for changes. The generated app is instructed to show these events in a History dashboard and refresh the list after changes.

The `workspace_records` and `workspace_activity` tables are persisted in PostgreSQL when `DATABASE_URL` is configured and the database is available. Without a working database, the local fallback uses in-memory storage; those records and history are lost when the process restarts.

## Important product scope

The generated application is an AI-created management-system prototype. Its record APIs, shared workspace password and activity audit trail are available in published workspaces. Role labels in generated screens are not a substitute for separately enforced individual user accounts and permissions. Real integrations (such as SMS, email, payment providers and external business services) must be configured separately.

## Payment safety

BuildAI Studio never collects card numbers, CVVs, or mobile-money PINs. Paystack hosts the secure payment page. The server checks transaction status, amount, and currency before unlocking the design studio.
