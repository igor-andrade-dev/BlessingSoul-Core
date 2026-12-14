# Contributing

Use [Security](SECURITY.md) for vulnerability reports. For other changes, open a GitHub issue or pull request that describes the behavior, expected outcome and relevant environment. Use synthetic data for examples.

1. Follow the [local setup](README.md#local-development).
2. Make a focused change and update the relevant documentation if behavior or configuration changes. The documentation is written in English and the listener and dashboard interfaces use Brazilian Portuguese.
3. Run `npm test`, `npm run lint` and `npm run build`. For changes to deployment packaging, also run the Pages build and the API image build described in the [README](README.md#security-and-validation).
4. Submit a pull request with the reason for the change and the checks you ran. Include sanitized screenshots when they clarify a visual change. Keep production configuration, credentials, station data and audio libraries outside the pull request.

The repository uses the existing [MIT license](LICENSE).
