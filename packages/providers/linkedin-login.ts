import { z } from "zod";
import { ensure } from "../core/security";
import { bearer, credentials, form, ProviderError, query, request, tokenResponse } from "./http";
import { linkedinHeaders, linkedinUrl } from "./linkedin";
import { photoField, profileHandle } from "./profile";

// Pages need an app with the Community Management API. LinkedIn grants that app a different
// identity permission from the self-serve Sign In and Share products.
export const linkedinPages = () => process.env.LINKEDIN_PAGES === "true";
export const linkedinScopes = () =>
  linkedinPages()
    ? ["r_basicprofile", "w_member_social", "w_organization_social", "rw_organization_admin"]
    : ["openid", "profile", "w_member_social"];

const personId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
async function member(token: string) {
  if (linkedinPages()) {
    const me = await request(
      z.object({
        id: personId,
        localizedFirstName: z.string().default(""),
        localizedLastName: z.string().default(""),
      }),
      "https://api.linkedin.com/v2/me",
      { headers: bearer(token) },
    );
    return { id: me.id, name: (me.localizedFirstName + " " + me.localizedLastName).trim() };
  }
  const me = await request(
    z.object({ sub: personId, name: z.string().default(""), picture: photoField }),
    "https://api.linkedin.com/v2/userinfo",
    { headers: bearer(token) },
  );
  return { id: me.sub, name: me.name.trim(), photo: me.picture };
}
const role = z.object({
  role: z.string(),
  state: z.string(),
  organization: z.string().optional(),
  organizationTarget: z.string().optional(),
});
async function pages(token: string) {
  const options = { headers: { ...bearer(token), ...linkedinHeaders() } };
  const roles = await request(
    z.object({ elements: z.array(role) }),
    query(linkedinUrl("organizationAcls"), {
      q: "roleAssignee",
      role: "ADMINISTRATOR",
      state: "APPROVED",
      count: "50",
    }),
    options,
  );
  const ids = new Set<string>();
  for (const row of roles.elements) {
    const id = /^urn:li:organization:(\d{1,20})$/.exec(
      row.organization ?? row.organizationTarget ?? "",
    );
    if (id && row.role === "ADMINISTRATOR" && row.state === "APPROVED") ids.add(id[1]);
  }
  const found = await Promise.all(
    [...ids].map(async (id) => {
      try {
        const page = await organization(id, token);
        return [{ id: "organization-" + id, name: page.name, handle: page.handle }];
      } catch (error) {
        // One closed or restricted Page must not hide the others.
        if (
          error instanceof ProviderError &&
          ["permission_denied", "provider_rejected"].includes(error.kind)
        )
          return [];
        throw error;
      }
    }),
  );
  return found.flat();
}
export async function organization(id: string, token: string) {
  const page = await request(
    z.object({ localizedName: z.string().min(1), vanityName: z.string().nullish() }),
    linkedinUrl(
      "organizations/" +
        z
          .string()
          .regex(/^\d{1,20}$/)
          .parse(id),
    ),
    { headers: { ...bearer(token), ...linkedinHeaders() } },
  );
  return { name: page.localizedName, handle: profileHandle(page.vanityName) };
}
export async function redeemLinkedIn(fields: Record<string, string>, scopes: string[]) {
  const auth = credentials(
    await request(tokenResponse, "https://www.linkedin.com/oauth/v2/accessToken", form(fields)),
    scopes,
  );
  ensure(auth.scopes.includes("w_member_social"), "permission_denied", 403);
  const person = await member(auth.token);
  const profile = {
    id: "person-" + person.id,
    name: person.name || "LinkedIn",
    photo: person.photo,
    auth,
  };
  if (!linkedinPages() || !auth.scopes.includes("w_organization_social")) return [profile];
  // The personal profile remains available if LinkedIn cannot list the member's Pages.
  const managed = await pages(auth.token).catch((error: unknown) => {
    if (error instanceof ProviderError && error.kind === "permission_denied") return [];
    throw error;
  });
  return [...managed.map((page) => ({ ...page, auth })), profile];
}
