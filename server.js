const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/$/, "");
const catalog = {
  school: { name: "School Management System", amount: 50000000, currency: "GHS" },
  real_estate: { name: "Real Estate Management System", amount: 50000000, currency: "GHS" },
  hospital: { name: "Hospital Management System", amount: 50000000, currency: "GHS" },
  church: { name: "Church Management System", amount: 0, currency: "GHS" }
};

const db = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
  max: 5
}) : null;
let dbReady = false;

async function initDb() {
  if (!db) return console.warn("DATABASE_URL missing: order/payment features are disabled.");
  await db.query(
    "CREATE TABLE IF NOT EXISTS build_orders (" +
    "id UUID PRIMARY KEY, product_type TEXT NOT NULL, product_name TEXT NOT NULL, " +
    "customer_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, organization TEXT NOT NULL, " +
    "amount_pesewas BIGINT NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL, payment_provider TEXT, " +
    "paystack_reference TEXT UNIQUE, design_json JSONB, generated_html TEXT, " +
    "created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())"
  );
  dbReady = true;
  console.log("BuildAI Studio database ready.");
}

function needDb(res) {
  if (!db || !dbReady) {
    res.status(503).json({ error: "Order storage is not ready. Add a Render PostgreSQL DATABASE_URL and redeploy." });
    return false;
  }
  return true;
}

function siteUrl(req) {
  return BASE_URL || ((req.headers["x-forwarded-proto"] || req.protocol) + "://" + req.get("host"));
}

async function setPaid(reference, amount, currency) {
  const result = await db.query(
    "UPDATE build_orders SET status='paid', updated_at=NOW() " +
    "WHERE paystack_reference=$1 AND amount_pesewas=$2 AND currency=$3 " +
    "AND status NOT IN ('paid','design_submitted','generated','deployed') RETURNING id",
    [reference, String(amount), currency]
  );
  if (result.rowCount) return true;
  const existing = await db.query(
    "SELECT id FROM build_orders WHERE paystack_reference=$1 AND amount_pesewas=$2 AND currency=$3 " +
    "AND status IN ('paid','design_submitted','generated','deployed')",
    [reference, String(amount), currency]
  );
  return existing.rowCount > 0;
}

function secureEqualHex(expected, supplied) {
  if (!/^[0-9a-f]{128}$/.test(supplied || "")) return false;
  return crypto.timingSafeEqual(expected, Buffer.from(supplied, "hex"));
}

function modernSignature(raw, header, secret) {
  if (!Buffer.isBuffer(raw) || !header || !secret) return false;
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") {
      if (timestamp !== null || !/^[0-9]+$/.test(v)) return false;
      timestamp = Number(v);
    }
    if (k === "v1") {
      const j = v.indexOf(":");
      if (j >= 0) signatures.push(v.slice(j + 1));
    }
  }
  if (timestamp === null || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const expected = crypto.createHmac("sha512", secret)
    .update(String(timestamp) + ".").update(raw).digest();
  return signatures.some(s => secureEqualHex(expected, s));
}

function legacySignature(raw, header, secret) {
  if (!Buffer.isBuffer(raw) || !header || !secret) return false;
  const expected = crypto.createHmac("sha512", secret).update(raw).digest();
  return secureEqualHex(expected, header);
}

// Keep the raw webhook body intact for Paystack's HMAC signature verification.
app.post("/api/paystack/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  try {
    const modern = modernSignature(req.body, req.get("paystack-signature"), process.env.PAYSTACK_WEBHOOK_SECRET);
    const legacy = legacySignature(req.body, req.get("x-paystack-signature"), process.env.PAYSTACK_SECRET_KEY);
    if (!modern && !legacy) return res.sendStatus(401);

    const event = JSON.parse(req.body.toString("utf8"));
    if (event.event !== "charge.success") return res.sendStatus(200);
    const payment = event.data || {};
    if (!payment.reference || payment.status !== "success") return res.sendStatus(200);
    if (!needDb(res)) return;
    await setPaid(payment.reference, payment.amount, payment.currency);
    return res.sendStatus(200);
  } catch (e) {
    console.error("Webhook error:", e);
    return res.sendStatus(500);
  }
});

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => res.json({
  ok: true, databaseConfigured: Boolean(db), databaseReady: dbReady,
  paymentsConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY),
  aiConfigured: Boolean(process.env.GROQ_API_KEY)
}));

app.get("/api/catalog", (req, res) => res.json({
  products: Object.entries(catalog).map(([id, p]) => ({
    id, name: p.name, price: p.amount ? "GH₵500,000 / year" : "Free", currency: p.currency, free: !p.amount
  }))
}));

app.post("/api/orders", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const productId = String(req.body.productId || "");
    const product = catalog[productId];
    const customerName = String(req.body.customerName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const phone = String(req.body.phone || "").trim();
    const organization = String(req.body.organization || "").trim();

    if (!product) return res.status(400).json({ error: "Choose a valid management system." });
    if (customerName.length < 2 || customerName.length > 120) return res.status(400).json({ error: "Enter your full name." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (phone.length < 7 || phone.length > 30) return res.status(400).json({ error: "Enter a valid phone number." });
    if (organization.length < 2 || organization.length > 160) return res.status(400).json({ error: "Enter your organisation name." });

    const id = crypto.randomUUID();
    const status = product.amount === 0 ? "paid" : "pending_payment";
    await db.query(
      "INSERT INTO build_orders (id,product_type,product_name,customer_name,email,phone,organization,amount_pesewas,currency,status,payment_provider) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [id, productId, product.name, customerName, email, phone, organization, String(product.amount), product.currency, status, product.amount ? "paystack" : "free"]
    );

    if (!product.amount) return res.json({ free: true, nextUrl: "/builder.html?order=" + encodeURIComponent(id) });
    if (!process.env.PAYSTACK_SECRET_KEY) {
      await db.query("UPDATE build_orders SET status='payment_not_configured' WHERE id=$1", [id]);
      return res.status(503).json({ error: "Paystack is not connected. Add PAYSTACK_SECRET_KEY in Render." });
    }

    const reference = "BAS-" + crypto.randomBytes(12).toString("hex").toUpperCase();
    const pay = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.PAYSTACK_SECRET_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        email, amount: product.amount, currency: product.currency, reference,
        callback_url: siteUrl(req) + "/api/paystack/callback"
      })
    });
    const data = await pay.json();
    if (!pay.ok || !data.status || !data.data || !data.data.authorization_url) {
      console.error("Paystack initialize:", data);
      return res.status(502).json({ error: data.message || "Could not start secure checkout." });
    }
    await db.query("UPDATE build_orders SET paystack_reference=$1, updated_at=NOW() WHERE id=$2", [reference, id]);
    return res.json({ free: false, checkoutUrl: data.data.authorization_url });
  } catch (e) {
    console.error("Create order:", e);
    return res.status(500).json({ error: "Could not create the order. Please try again." });
  }
});

// Customer return URL: always verify the exact reference, amount and currency with Paystack.
app.get("/api/paystack/callback", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const reference = String(req.query.reference || "");
    if (!reference) return res.redirect("/?payment=not_confirmed");
    const found = await db.query("SELECT id,amount_pesewas,currency FROM build_orders WHERE paystack_reference=$1", [reference]);
    if (!found.rowCount) return res.redirect("/?payment=not_confirmed");

    const verify = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + process.env.PAYSTACK_SECRET_KEY }
    });
    const data = await verify.json();
    const payment = data.data || {};
    const order = found.rows[0];
    const valid = verify.ok && data.status === true && payment.status === "success" &&
      String(payment.amount) === String(order.amount_pesewas) &&
      payment.currency === order.currency && payment.reference === reference;
    if (!valid) return res.redirect("/?payment=not_confirmed");

    await setPaid(reference, payment.amount, payment.currency);
    return res.redirect("/builder.html?order=" + encodeURIComponent(order.id));
  } catch (e) {
    console.error("Payment callback:", e);
    return res.redirect("/?payment=verification_error");
  }
});

app.get("/api/orders/:id", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query(
      "SELECT id,product_type,product_name,customer_name,organization,status,amount_pesewas,currency,design_json,generated_html IS NOT NULL AS has_generated_html,created_at " +
      "FROM build_orders WHERE id=$1", [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
    const o = result.rows[0];
    return res.json({
      id:o.id, productId:o.product_type, productName:o.product_name, customerName:o.customer_name,
      organization:o.organization, status:o.status, amountPesewas:o.amount_pesewas,
      currency:o.currency, design:o.design_json, hasGeneratedHTML:Boolean(o.has_generated_html), deployedUrl:o.status==='deployed' ? siteUrl(req)+'/app/'+o.id : null, createdAt:o.created_at
    });
  } catch (e) {
    console.error("Read order:", e);
    return res.status(500).json({ error: "Could not load the order." });
  }
});

app.post("/api/orders/:id/build", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query("SELECT * FROM build_orders WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
    const order = result.rows[0];
    const wasDeployed = order.status === "deployed";
    if (!["paid","design_submitted","generated","deployed"].includes(order.status)) {
      return res.status(402).json({ error: "Payment must be confirmed before the AI builder can start." });
    }
    if (!process.env.GROQ_API_KEY) return res.status(503).json({ error: "Add GROQ_API_KEY in Render to enable AI generation." });

    const d = req.body || {};
    const systemName = String(d.systemName || order.organization).trim().slice(0,120);
    const primaryColor = /^#[0-9a-fA-F]{6}$/.test(d.primaryColor) ? d.primaryColor : "#6B1A2A";
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(d.accentColor) ? d.accentColor : "#C9A84C";
    const style = String(d.style || "Rich and bold professional").slice(0,80);
    const notes = String(d.notes || "").slice(0,3000);
    const features = Array.isArray(d.features) ? d.features.map(x => String(x).slice(0,80)).slice(0,30) : [];
    const design = { systemName, primaryColor, accentColor, style, features, notes };
    await db.query(
      "UPDATE build_orders SET design_json=$1::jsonb,status=$2,updated_at=NOW() WHERE id=$3",
      [JSON.stringify(design), wasDeployed ? "deployed" : "design_submitted", order.id]
    );

    const prompt = [
      "Create a polished, responsive management system web application prototype.",
      "Institution type: " + order.product_type.replace("_"," "),
      "System name: " + systemName,
      "Organisation: " + order.organization,
      "Visual style: " + style,
      "Main colour: " + primaryColor,
      "Accent colour: " + accentColor,
      "Required features: " + features.join(", "),
      "Additional requirements: " + notes,
      "Build a professional dashboard with sidebar, top navigation, KPI cards, searchable tables, useful forms, reports and mobile-friendly navigation.",
      "Use realistic sample records and working front-end controls. Make it visually polished and appropriate for the institution type.",
      "Use one self-contained HTML document with CSS and JavaScript included. Do not require a build step.",
      "Do not claim that a real database, authentication, payments, SMS or external integrations are connected.",
      "Return only a complete HTML document without Markdown code fences."
    ].join("\n\n");

    const base = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/,"");
    const model = process.env.AI_MODEL || "openai/gpt-oss-120b";
    const ai = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, temperature:0.25, max_tokens:7000,
        messages:[
          {role:"system",content:"You are BuildAI Studio, a senior product designer and app prototype generator. Return one complete, attractive, responsive HTML application and nothing else."},
          {role:"user",content:prompt}
        ]
      })
    });
    const aiData = await ai.json();
    if (!ai.ok) {
      console.error("AI generation:",aiData);
      return res.status(502).json({ error: aiData.error && aiData.error.message ? aiData.error.message : "AI generation failed." });
    }
    let html = aiData.choices && aiData.choices[0] && aiData.choices[0].message ? aiData.choices[0].message.content || "" : "";
    html = html.replace(/^\x60{3}html\s*/i,"").replace(/^\x60{3}\s*/i,"").replace(/\s*\x60{3}$/,"").trim();
    if (!/<html[\s>]/i.test(html) || html.length < 500) return res.status(502).json({ error:"AI returned an incomplete application. Try again." });

    await db.query(
      "UPDATE build_orders SET generated_html=$1,status=$2,updated_at=NOW() WHERE id=$3",
      [html, wasDeployed ? "deployed" : "generated", order.id]
    );
    return res.json({ ok:true, systemName, html });
  } catch (e) {
    console.error("Build system:",e);
    return res.status(500).json({ error:"Could not generate the management system. Please try again." });
  }
});


// One-click deployment for a generated prototype.
app.post("/api/orders/:id/deploy", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query("SELECT id,status,generated_html FROM build_orders WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
    const order = result.rows[0];
    if (!["generated","deployed"].includes(order.status) || !order.generated_html) {
      return res.status(409).json({ error: "Create your management system first, then deploy it." });
    }
    await db.query("UPDATE build_orders SET status='deployed',updated_at=NOW() WHERE id=$1", [order.id]);
    return res.json({ ok:true, status:"deployed", url:siteUrl(req)+"/app/"+order.id });
  } catch (e) {
    console.error("Deploy prototype:",e);
    return res.status(500).json({ error:"Could not deploy this prototype. Please try again." });
  }
});

app.get("/app/:id", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query("SELECT id FROM build_orders WHERE id=$1 AND status='deployed' AND generated_html IS NOT NULL", [req.params.id]);
    if (!result.rowCount) return res.status(404).send("This management system has not been deployed.");
    const contentUrl = "/api/deployed/" + encodeURIComponent(result.rows[0].id) + "/content";
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'unsafe-inline'; frame-src 'self'; object-src 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Deployed Management System</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe title="Deployed management system" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" src="' + contentUrl + '"></iframe></body></html>');
  } catch (e) {
    console.error("Open deployment:",e);
    return res.status(500).send("Could not open this deployment.");
  }
});

app.get("/api/deployed/:id/content", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query("SELECT generated_html FROM build_orders WHERE id=$1 AND status='deployed' AND generated_html IS NOT NULL", [req.params.id]);
    if (!result.rowCount) return res.status(404).send("Deployment not found.");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    return res.send(result.rows[0].generated_html);
  } catch (e) {
    console.error("Read deployed content:",e);
    return res.status(500).send("Could not load this deployment.");
  }
});

app.get("/api/orders/:id/export", async (req, res) => {
  try {
    if (!needDb(res)) return;
    const result = await db.query("SELECT product_name,generated_html FROM build_orders WHERE id=$1 AND status='generated'", [req.params.id]);
    if (!result.rowCount || !result.rows[0].generated_html) return res.status(404).send("No generated application found.");
    const name = result.rows[0].product_name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "management-system";
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("Content-Disposition",'attachment; filename="' + name + '.html"');
    return res.send(result.rows[0].generated_html);
  } catch (e) {
    console.error("Export:",e);
    return res.status(500).send("Could not export this application.");
  }
});

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));

initDb().catch(e=>{dbReady=false;console.error("Database initialization failed:",e.message);})
  .finally(()=>app.listen(PORT,()=>console.log("BuildAI Studio running on port "+PORT)));
