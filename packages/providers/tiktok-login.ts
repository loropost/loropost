import { z } from "zod";
import { AppError } from "../core/security";
import {
  bearer,
  credentials,
  form,
  identifier,
  ProviderError,
  query,
  request,
  tiktok,
  tokenResponse,
} from "./http";
import { photoField } from "./profile";

type Problem =
  | "sandbox"
  | "client"
  | "grant"
  | "request"
  | "scope"
  | "exchange"
  | "profile"
  | "profile_data"
  | "identity"
  | "exchange_data"
  | "network"
  | "limit"
  | "cancelled";

export class TikTokLoginError extends Error {
  constructor(readonly problem: Problem) {
    super("tiktok_" + problem);
  }
}

// Only application-defined categories may cross the redirect boundary. TikTok
// responses can contain private profile information or authorization material.
export function connectionIssue(error: unknown) {
  if (error instanceof TikTokLoginError) return "tiktok_" + error.problem;
  if (error instanceof AppError && error.code === "invalid_state") return "expired";
  return "1";
}

function failedStep(step: "exchange" | "profile", error: unknown): never {
  if (error instanceof ProviderError) {
    if (error.oauthIssue) throw new TikTokLoginError(error.oauthIssue);
    if (error.kind === "network_error") throw new TikTokLoginError("network");
    if (error.kind === "rate_limited") throw new TikTokLoginError("limit");
    if (error.kind === "invalid_response")
      throw new TikTokLoginError(step === "exchange" ? "exchange_data" : "profile_data");
  }
  throw new TikTokLoginError(step);
}

export async function redeemTikTok(fields: Record<string, string>, scopes: string[]) {
  const response = await request(
    tokenResponse.extend({ open_id: z.string().optional() }),
    tiktok("oauth/token"),
    form(fields),
  ).catch((error: unknown) => failedStep("exchange", error));
  const auth = credentials(response, scopes);
  if (
    !auth.scopesVerified ||
    !auth.scopes.includes("user.info.basic") ||
    !auth.scopes.includes(scopes.at(-1)!)
  )
    throw new TikTokLoginError("scope");
  const profile = await request(
    z.object({
      data: z.object({
        user: z.object({
          open_id: z.string(),
          display_name: z.string().trim().min(1),
          avatar_url: photoField,
          avatar_url_100: photoField,
        }),
      }),
    }),
    query(tiktok("user/info"), { fields: "open_id,display_name,avatar_url,avatar_url_100" }),
    { headers: bearer(auth.token) },
  ).catch((error: unknown) => failedStep("profile", error));
  const user = profile.data.user;
  if (
    !identifier.safeParse(user.open_id).success ||
    (response.open_id !== undefined && response.open_id !== user.open_id)
  )
    throw new TikTokLoginError("identity");
  return [
    {
      id: user.open_id,
      name: user.display_name,
      photo: user.avatar_url,
      smallPhoto: user.avatar_url_100,
      auth,
    },
  ];
}
