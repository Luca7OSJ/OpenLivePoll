# OpenLivePoll maintenance

## GitHub

The public [OpenLivePoll repository](https://github.com/Luca7OSJ/OpenLivePoll) uses `main` for the integrated source. Start with `git status --short --branch` and `git remote -v`. After a repository rename, update the local remote to the canonical destination.

```sh
git remote set-url origin git@github.com:Luca7OSJ/OpenLivePoll.git
git fetch origin
```

Use focused branches and pull requests for ongoing work. Check [GitHub Actions](https://github.com/Luca7OSJ/OpenLivePoll/actions) before advancing a deployment. The CI job installs locked dependencies, type-checks, applies migrations twice, builds, runs Playwright and the restart check, then starts the production Compose stack and checks HTTPS. Failed browser runs can include traces in the workflow artifacts. See [private security reporting](../SECURITY.md) for vulnerability reports.

For dependency updates, keep `package.json` and `package-lock.json` in sync. Review the dependency changes, type-check, build, and run tests that exercise the updated dependencies. Review the staged files before a public push.

## Hosting

Hosting is operated separately from GitHub Actions. A push updates the repository and starts CI. Deployments use a selected Git revision and the single-server PostgreSQL, Express, and Caddy stack. Keep one app process per database so live notifications stay consistent. Follow the [deployment and recovery guide](README.md).

Before touching a running installation, use the operator's inventory to identify the host, Compose project, environment file, and any Compose override. A public hostname and the operator's preview can have different access rules. On the machine, for example, check the project and volumes before making changes.

```sh
docker compose ls
docker volume ls
```

Use the installation's usual Compose arguments for the commands below. Keep its project identity and volume associations across app updates and branding changes. They locate the database and Caddy certificate storage. Keep the environment file and local overrides in protected storage.

### Deploy an update

1. Select the reviewed Git revision and record the current revision, image tag, and volume identifiers. Check available disk space and take a database backup.
2. Update the release checkout and set `APP_VERSION` to an image tag that identifies the revision. Set `APP_SOURCE_URL` to the source for that revision. Keep production credentials and the preview's access policy in the installation's own configuration.
3. Validate the effective Compose configuration. Use `config --quiet` for syntax and inspect only the specific values you need. Overrides can replace environment-file values.
4. Build and start the selected release. Apply runtime-only changes by recreating the affected service without rebuilding. Plan time for an initial image build on a small VM.

```sh
docker compose config --quiet
docker compose up --build --wait --wait-timeout 120
docker compose ps
curl --fail --show-error https://live.example.org/api/health
```

Check the HTTPS start page, host sign-in, and the source link from an allowed connection. After a public deployment, also verify account email and run a test presentation with separate host, projector, and participant sessions. If startup fails, inspect the app, Caddy, and PostgreSQL logs and the container health status. Check whether a previous build is still running before starting another build.

### Recover

Keep the previous image and its configuration available during an update. For an app-only rollback with a compatible database schema, restore the previous image and recreate the application service. If a migration is incompatible with the previous app, restore the matching database backup in an isolated stack and verify it before moving traffic. Keep an encrypted backup copy off the host and periodically rehearse a restore. See [backup and restore commands](README.md#backups-and-recovery).

The public repository describes the common operation. The ignored `deploy/operator.local.md` can record instance-specific access and release details for authorized agents. Store credentials in protected environment files or the operator's credential store.
