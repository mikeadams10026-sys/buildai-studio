
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

// Generate an application from the user's description.
app.post("/api/generate", async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Please describe the application you want to build."
      });
    }

    if (prompt.length > 12000) {
      return res.status(400).json({
        error: "Your description is too long. Please shorten it."
      });
    }

    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        error: "AI is not connected yet. Add GROQ_API_KEY in Render."
      });
    }

    const baseUrl = (
      process.env.AI_BASE_URL ||
      "https://api.groq.com/openai/v1"
    ).replace(/\/$/, "");

    const model =
      process.env.AI_MODEL || "openai/gpt-oss-120b";

    const response = await fetch(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 12000,
          messages: [
            {
              role: "system",
              content: `
You are BuildAI Studio, an expert AI application builder.

Your job is to turn the user's description into a polished,
responsive web application prototype.

Return ONLY a complete HTML document.
Include all CSS inside <style> and all JavaScript inside <script>.
Do not use Markdown code fences.

Requirements:
- Create professional modern designs.
- Support desktop, tablet and mobile screens.
- Add functional navigation and interactive controls.
- Use realistic demonstration data.
- Include useful dashboards, forms, tables and search where relevant.
- Make buttons perform meaningful actions in the prototype.
- Do not claim that a real database, authentication system,
  payment system or external service is connected when it is not.
- Make the application match the user's requested features.
              `
            },
            {
              role: "user",
              content: prompt
            }
          ]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("AI provider error:", data);

      return res.status(response.status).json({
        error:
          data.error?.message ||
          "The AI service could not generate your application."
      });
    }

    let html = data.choices?.[0]?.message?.content || "";

    html = html
      .replace(/^```html\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    if (!html.toLowerCase().includes("<html")) {
      return res.status(502).json({
        error: "The AI returned an incomplete application. Please try again."
      });
    }

    res.json({ html });

  } catch (error) {
    console.error("Generation error:", error);

    res.status(500).json({
      error: "Something went wrong while building your application."
    });
  }
});

// Serve the main website.
app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

app.listen(PORT, () => {
  console.log(`BuildAI Studio is running on port ${PORT}`);
});
