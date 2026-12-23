import type { BetterAuthOptions } from "better-auth";
import type { GithubProfile } from "better-auth/social-providers";
import { z } from "zod";
import { defaultAppName } from "../shared/site";
import { config } from "./config";

const githubProfile = z.looseObject({ id: z.number(), login: z.string(), name: z.string().nullish() });
const githubEmails = z.array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }));

async function readGithub(path: string, token: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": defaultAppName },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`GitHub responded with ${response.status} for ${path}`);
  return response.json();
}

// Accounts are matched by email address, so both providers only pass on an address that they have verified.
// Without one, the visitor returns to the sign-in page with "email_not_found". Profile pictures are not used.
export const socialProviders: BetterAuthOptions["socialProviders"] = {
  ...(config.GOOGLE_CLIENT_ID && { google: {
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
    prompt: "select_account" as const,
    mapProfileToUser: (profile) => ({ image: undefined, ...(!profile.email_verified && { email: undefined }) }),
  } }),
  ...(config.GITHUB_CLIENT_ID && { github: {
    clientId: config.GITHUB_CLIENT_ID,
    clientSecret: config.GITHUB_CLIENT_SECRET,
    disableDefaultScope: true,
    scope: ["user:email"],
    getUserInfo: async ({ accessToken }) => {
      if (!accessToken) return null;
      try {
        const [user, addresses] = await Promise.all([readGithub("/user", accessToken), readGithub("/user/emails", accessToken)]);
        const profile = githubProfile.parse(user);
        const verified = githubEmails.parse(addresses).filter((entry) => entry.verified);
        const email = (verified.find((entry) => entry.primary) ?? verified[0])?.email;
        return { user: { name: profile.name || profile.login, email, emailVerified: Boolean(email) }, data: user as GithubProfile };
      } catch (error) {
        console.error("Reading the GitHub profile failed", error);
        return null;
      }
    },
  } }),
};
