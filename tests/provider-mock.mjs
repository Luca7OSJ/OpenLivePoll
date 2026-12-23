// Preloaded into the test server (see playwright.config.ts). It answers the server's requests to Google and GitHub.
// The authorization code carries the profile, so the mock needs no state of its own.
const realFetch = globalThis.fetch;
const decode = (value) => JSON.parse(Buffer.from(value, "base64url").toString());
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname } = new URL(request.url);
  const code = async () => new URLSearchParams(await request.text()).get("code");
  if (origin === "https://oauth2.googleapis.com" && pathname === "/token") {
    const idToken = `${encode({ alg: "RS256" })}.${await code()}.signature`;
    return Response.json({ access_token: "test-access-token", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
  }
  if (origin === "https://github.com" && pathname === "/login/oauth/access_token") {
    return Response.json({ access_token: await code(), token_type: "bearer", scope: "user:email" });
  }
  if (origin === "https://api.github.com") {
    const { emails, ...profile } = decode(request.headers.get("authorization").replace("Bearer ", ""));
    return Response.json(pathname === "/user/emails" ? emails : profile);
  }
  return realFetch(input, init);
};
