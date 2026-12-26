# Deploy OpenLivePoll on a single server

For an existing installation, see the [GitHub and hosting maintenance runbook](MAINTENANCE.md).

Run the production stack on a server with Docker and the Compose plugin. Point a dedicated hostname such as `live.example.org` to that server and make TCP ports 80 and 443 reachable. Only Caddy publishes ports. It obtains the HTTPS certificate and forwards live event streams without compressing them. Link to the hostname from your website.

From the repository root, prepare the production settings.

```sh
cd deploy
umask 077
cp .env.example .env
chmod 600 .env
openssl rand -hex 32
openssl rand -hex 32
```

Set `APP_DOMAIN` to the hostname without a scheme, port or path. Use the two generated values for `POSTGRES_PASSWORD` and `BETTER_AUTH_SECRET`. Set `APP_VERSION` to the release tag or Git revision and `APP_SOURCE_URL` to the corresponding public source. Set `APP_LEGAL_URL` to the deployment's privacy and operator information.

The app can serve that information itself. Put a self-contained `index.html` in `deploy/legal/`, which Git ignores, and set `APP_LEGAL_URL` to `https://<APP_DOMAIN>/legal/`. Changes to the file apply without a rebuild.

Set `APP_CONTACT_EMAIL` to publish a clickable contact address in the public footer. Use an address that can receive mail. This setting is independent of the SMTP sender for account messages.

Set `GA_MEASUREMENT_ID` to a Google Analytics 4 measurement ID such as `G-XXXXXXXXXX` to measure page views. Leave it empty to run without analytics. Google Analytics loads only after a visitor agrees in the consent banner, and visitors can change their choice from the footer. Describe Google Analytics in the page behind `APP_LEGAL_URL` first. Turn off enhanced measurement in the GA4 web stream, because its automatic events can include full link addresses.

To offer sign-in with Google or GitHub, create an OAuth client with each provider and set its client ID and secret. The sign-in page shows a provider once both of its values are set.

- **Google:** create a web application client in the [Google Auth Platform](https://console.cloud.google.com/auth/clients) with the redirect URI `https://<APP_DOMAIN>/api/auth/callback/google`. Set the audience to external and publish the app, because in testing mode only listed test users can sign in. The app requests the `openid`, `email` and `profile` scopes. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- **GitHub:** create an [OAuth app](https://github.com/settings/developers) with the callback URL `https://<APP_DOMAIN>/api/auth/callback/github`. The app requests the `user:email` scope. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

A provider signs in to an existing account with the same address if that address was confirmed in the app. Only addresses verified by the provider are accepted. Describe the providers in the page behind `APP_LEGAL_URL` first.

Fill in your SMTP relay and verified sender address. Use port 587 and `SMTP_SECURE=false` for STARTTLS, or port 465 and `SMTP_SECURE=true` for implicit TLS. The application uses this relay for account verification, password reset and account deletion. Quote values containing dollar signs with single quotes in `.env`.

```sh
docker compose config --quiet
docker compose up --build --wait --wait-timeout 120
docker compose ps
curl --fail --show-error https://live.example.org/api/health
```

Use your configured hostname for the health check. A successful response contains `{"ok":true}`. If startup fails, review `docker compose logs --tail 100 postgres app caddy`. The app applies checked-in migrations before serving requests. Run one app process per database and keep traffic to Express behind Caddy. The app uses that single trusted proxy to determine the client IP.

Before sharing the link, register with an address you control, verify the account and test a password reset against the configured relay. Start a session and check that a guest on a separate device can join, vote and see updates on the projector. The health check covers application and database availability. The email check uses the live relay.

For an update, back up the database, use the new release revision, update `APP_VERSION` and `APP_SOURCE_URL`, then repeat the startup and host checks. Keep the existing Compose project and its volumes so the new app sees the same database and certificates.

## Backups and recovery

Schedule the following database dump daily using the server's timer or scheduler. Use a private, timestamped destination, encrypt the dump before storing a copy off-server, and enforce a 30-day backup retention policy. Record the deployed Git revision and keep the deployment secrets in a separate protected store.

```sh
umask 077
docker compose exec -T postgres pg_dump -U live -d live -Fc > live-backup.dump
```

Rehearse the restore on a fresh isolated stack before launch and after schema changes. Use a separate machine or Compose project and an empty volume. Start only its PostgreSQL service.

```sh
docker compose -p openlivepoll-restore up --wait postgres
docker compose -p openlivepoll-restore exec -T postgres pg_restore -U live -d live --single-transaction --exit-on-error < live-backup.dump
```

On the isolated instance, point `APP_DOMAIN` to a test hostname, configure a test SMTP relay, and start the restored stack with the same project name. Confirm that a test host can sign in and open their restored deck. If removing a release requires rolling back an incompatible migration, restore a matching backup in a separate instance and verify it before moving traffic.

## Launch checklist

1. Confirm the final name and DNS. Enable private security reports and required CI on the GitHub repository. Link the running version's source from the footer.
2. Run a real classroom pilot and the three-room load check on the intended server with a separate test database. Confirm sign-in, projector updates, reconnects and mobile participation. Keep production credentials and course data out of CI.
3. Set up an external HTTPS health check for `/api/health`, review the app and Caddy logs during the first events, and monitor disk usage and backup completion.
4. Publish the release tag and the public URL once the pilot and backup restore pass.

## Data handling

A host account stores the name and email address supplied by its owner. With Google or GitHub sign-in, the name and address come from the provider and the account also stores the provider's user ID. Access tokens and profile pictures are not stored. Participants get a random, HTTP-only browser identifier. A separate hash derived for each room prevents the database identifier from linking that browser across rooms. The cookie limits duplicate submissions within one browser. The hosted app does not collect participant email addresses. Participants may enter a nickname for a quiz, and hosts can require a name for a session. Names are stored with the session, shown to the host and on quiz leaderboards, and removed together with the answers. Describe this in your privacy notice before using it. Analytics are off by default. With `GA_MEASUREMENT_ID` set and a visitor's consent, Google Analytics receives views of the start, account and host pages as route patterns, without room codes, IDs or access tokens. Participant, moderation, shared result and projector pages are not measured. A deployment operator can configure rate limits, proxy logs, SMTP and infrastructure according to their environment.

Host-paced room codes expire when a host ends the session or after 12 hours. A self-paced survey and its link stay open until the host closes it. The app removes the session and its dependent responses, questions, votes and participant records 30 days after it ends. Hosts may delete their own decks, which also removes their associated sessions. Account deletion requires email confirmation. Backups have their own retention schedule.
