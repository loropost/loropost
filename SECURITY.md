# Security policy

LoroPost is a development preview. Security fixes land on `main`, so run its latest revision. A public installation needs HTTPS, a private database and bucket, and its own secrets. Follow the [operations guide](docs/operations.md) and enable two-step verification for the owner. Keep the bundled Compose ports on loopback. Never use live credentials in tests.

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/loropost/loropost/security/advisories/new). Do not open a public issue and do not include credentials, signed media links or personal information.

Report the affected commit, expected and observed behavior, impact and a minimal reproduction with synthetic data. Test only on your own installation. Other people's installations, including loropost.com, and the social networks behind them are out of scope for testing.

If a key was exposed, revoke it at its issuer and remove it from the service configuration immediately.
