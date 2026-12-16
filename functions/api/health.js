export function onRequestGet({ env }) {
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";

  return Response.json(
    {
      ready: Boolean(env.GEMINI_API_KEY),
      provider: "Google Gemini",
      model,
    },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
