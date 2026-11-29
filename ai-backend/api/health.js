export default function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: { code: "METHOD_NOT_ALLOWED", message: "Используйте GET." } });
  }

  return res.status(200).json({
    status: "ok",
    service: "negotiation-ai-backend",
    aiConfigured: Boolean(process.env.AI_PROVIDER_URL && process.env.AI_PROVIDER_API_KEY),
    timestamp: new Date().toISOString()
  });
}
