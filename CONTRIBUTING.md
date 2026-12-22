# Contributing

Use the [local development instructions](README.md#develop) to get started. For a bug report, include the steps, browser, expected behavior and actual behavior. Use fictional data in examples and screenshots.

- Keep domain code in its existing module. Shared request and response types live in `src/shared`.
- Generate and commit a Drizzle migration when changing the schema. Review its SQL and test it on a clean database.
- Run the type check, build and the tests relevant to your change. For live changes, exercise separate host, screen and audience sessions.
- Open a focused pull request with a short explanation of the user-visible change and verification.

Contributions are distributed under [AGPL-3.0](LICENSE). For a security issue, follow [the private reporting instructions](SECURITY.md).
