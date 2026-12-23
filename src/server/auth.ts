import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { config } from "./config";
import { db } from "./db";
import { sendMail } from "./mail";
import { account, session, user, verification } from "./schema";
import { socialProviders } from "./social-providers";
import { signInProviderNames, type SignInProvider } from "../shared/site";

const ignore = "Du hast das nicht angefordert? Dann kannst du diese E-Mail ignorieren.";

// The sign-up response stays identical for new and existing addresses. Only the mailbox owner learns about the account.
async function handleRepeatedSignUp(existing: { id: string; email: string; emailVerified: boolean }): Promise<void> {
  if (existing.emailVerified) {
    const accounts = await db.select({ provider: account.providerId }).from(account)
      .where(eq(account.userId, existing.id)).orderBy(account.createdAt);
    const ways = accounts.map(({ provider }) => provider === "credential" ? "deinem bisherigen Passwort"
      : signInProviderNames[provider as SignInProvider] ?? provider);
    await sendMail(existing.email, {
      subject: "Du hast bereits ein Konto",
      title: "Du hast bereits ein Konto",
      text: `Mit dieser E-Mail-Adresse besteht bereits ein Konto. Melde dich mit ${ways.join(" oder ") || "deinem bisherigen Passwort"} an.`,
      action: { label: "Anmelden", url: `${config.origin}/login` },
      secondary: { label: "Passwort vergessen?", url: `${config.origin}/forgot` },
      ignore,
    });
  } else {
    // The password from the repeated sign-up is not stored, so the owner sets one through the emailed link.
    await auth.api.requestPasswordReset({ body: { email: existing.email, redirectTo: "/reset" } });
  }
}

export const auth = betterAuth({
  appName: config.APP_NAME,
  baseURL: config.origin,
  secret: config.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  advanced: {
    useSecureCookies: config.secureCookies,
    ipAddress: {
      ipAddressHeaders: config.TRUST_PROXY ? ["x-forwarded-for"] : [],
      disableIpTracking: !config.TRUST_PROXY,
    },
  },
  rateLimit: { enabled: true },
  // Without "Angemeldet bleiben", the session ends with the browser and after one day at the latest.
  session: { expiresIn: 30 * 24 * 60 * 60 },
  socialProviders,
  account: {
    // An address that was never confirmed may have been registered by someone else, so it is not linked to a provider.
    accountLinking: { enabled: true, requireLocalEmailVerified: true },
    updateAccountOnSignIn: false,
  },
  databaseHooks: {
    account: { create: {
      // The app only needs the identity, so provider tokens are not stored.
      before: async (created) => ({ data: {
        ...created, accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null,
      } }),
    } },
  },
  onAPIError: { errorURL: `${config.origin}/login?via=unknown` },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 10,
    revokeSessionsOnPasswordReset: true,
    onExistingUserSignUp: ({ user }) => handleRepeatedSignUp(user),
    sendResetPassword: ({ user, url }) => sendMail(user.email, user.emailVerified ? {
      subject: "Passwort zurücksetzen",
      title: "Neues Passwort festlegen",
      text: "Über den Button kannst du ein neues Passwort für dein Konto festlegen.",
      action: { label: "Passwort festlegen", url },
      hint: "Der Link gilt eine Stunde.",
      ignore: "Du hast das nicht angefordert? Dann kannst du diese E-Mail ignorieren. Dein Passwort bleibt unverändert.",
    } : {
      subject: "Konto bestätigen und Passwort festlegen",
      title: "Fast geschafft",
      text: "Für diese E-Mail-Adresse gibt es ein Konto, das noch nicht bestätigt ist. Lege ein Passwort fest, um es zu bestätigen.",
      action: { label: "Passwort festlegen", url },
      hint: "Der Link gilt eine Stunde.",
      ignore,
    }),
    // Reset links are only sent by email, so using one also proves access to the mailbox.
    onPasswordReset: async ({ user: owner }) => {
      if (!owner.emailVerified) await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.id));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    expiresIn: 24 * 60 * 60,
    autoSignInAfterVerification: false,
    sendVerificationEmail: ({ user, url }) => sendMail(user.email, {
      subject: "E-Mail-Adresse bestätigen",
      title: "Willkommen!",
      text: "Bestätige deine E-Mail-Adresse. Danach kannst du dich anmelden und deine erste Präsentation erstellen.",
      action: { label: "E-Mail-Adresse bestätigen", url },
      hint: "Der Link gilt 24 Stunden.",
      ignore,
    }),
  },
  user: {
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: ({ user, url }) => sendMail(user.email, {
        subject: "Konto löschen",
        title: "Konto endgültig löschen?",
        text: "Wenn du die Löschung bestätigst, werden dein Konto und alle deine Präsentationen dauerhaft gelöscht.",
        action: { label: "Konto löschen", url },
        ignore: "Du möchtest dein Konto behalten? Dann ignoriere diese E-Mail.",
      }),
    },
  },
});
