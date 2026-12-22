# OpenLivePoll

OpenLivePoll runs live polls, quizzes, and moderated Q&A. React serves the host, projector, and participant views. Express serves the built client and API. PostgreSQL stores durable state, and an in-process event stream notifies clients of changes.

- Use Node.js 24 and PostgreSQL 18. Follow the [local development instructions](README.md#develop) and [contribution guide](CONTRIBUTING.md).
- Keep API models and validation in `src/shared`, browser behavior in `src/client`, and persistence and room logic in `src/server`. Keep the older survey header and browser storage fallbacks compatible with sessions or drafts created before a rename.
- For a schema change, generate and review a Drizzle migration and test it on a fresh and a representative existing database. Exercise separate host, projector, and participant sessions for changes to live behavior.
- Run the type check, build, and relevant tests before publishing a change. The GitHub CI workflow covers the browser suite, restart behavior, migrations, and the HTTPS Compose startup check.
- Follow the [maintenance runbook](deploy/MAINTENANCE.md) for GitHub and hosting operations, and [deployment and recovery](deploy/README.md) for setup and restore commands.

The ignored file `deploy/operator.local.md` is the handover for the current operator's hosting instance when available. Resolve access through the operator's approved account or key and keep environment files, private keys, backups, and access details out of Git and Docker build contexts.
