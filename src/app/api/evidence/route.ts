import { connection } from "next/server";
import { getCachedCoinGeckoEvidence } from "../../../lib/server/coingecko";

export async function GET() {
  await connection();
  const result = await getCachedCoinGeckoEvidence({
    proApiKey: process.env.COINGECKO_API_KEY,
    demoApiKey: process.env.COINGECKO_DEMO_API_KEY,
  });
  return Response.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
