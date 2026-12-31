import { z } from "zod";
import { bearer, graph, identifier, ProviderError, query, request } from "./http";

const config = z.object({
  quota_total: z.int().nonnegative(),
  quota_duration: z.int().positive().max(172800),
});
const response = z.object({
  data: z.tuple([
    z.object({
      quota_usage: z.int().nonnegative(),
      config: config.optional(),
      rate_limit_settings: config.optional(),
    }),
  ]),
});

// Meta documents "config" in the field table and "rate_limit_settings"
// in the sample request. Never treat missing data as unused capacity.
export async function instagramCapacity(remoteId: string, token: string, at: Date) {
  const endpoint = graph("instagram", identifier.parse(remoteId) + "/content_publishing_limit");
  const observed = Date.now();
  async function read(duration: number, field: string) {
    // Limit the historical component to the part that overlaps this booking.
    const start = Math.max(at.getTime(), observed) - duration * 1000;
    const since = Math.floor((start >= observed ? observed - duration * 1000 : start) / 1000);
    const result = await request(
      response,
      query(endpoint, { fields: "quota_usage," + field, since: String(since) }),
      { headers: bearer(token) },
    );
    const data = result.data[0],
      settings = data.config ?? data.rate_limit_settings;
    if (!settings) throw new ProviderError("invalid_response");
    return {
      max: settings.quota_total,
      duration: settings.quota_duration,
      observed,
      since: since * 1000,
      usage: start >= observed ? 0 : data.quota_usage,
      field,
    };
  }
  let value;
  try {
    value = await read(86400, "config");
  } catch (error) {
    if (
      !(error instanceof ProviderError) ||
      !["provider_rejected", "invalid_response"].includes(error.kind)
    )
      throw error;
    value = await read(86400, "rate_limit_settings");
  }
  if (value.duration !== 86400) {
    const next = await read(value.duration, value.field);
    if (value.duration !== next.duration) throw new ProviderError("invalid_response");
    return next;
  }
  return value;
}
