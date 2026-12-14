# Security policy

## Supported code

Security reports are welcome for the current `main` branch. Include the commit or release you reviewed so maintainers can identify affected versions.

## Responsible disclosure

Use **Security → Advisories → Report a vulnerability** when private vulnerability reporting is available. If the option is unavailable, request a private reporting channel from the maintainer through their GitHub profile. Keep issue descriptions free of vulnerability details until a private channel is available.

Include the affected component and version, the impact, the conditions needed to reproduce the issue, and a redacted explanation. Remove credentials, personal records, session tokens, audio URLs with access parameters, and ingest keys from any attachments. Coordinate disclosure with maintainers and use a local instance and synthetic data for verification. [GitHub private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

## Operating a station securely

Use HTTPS, an exact frontend origin, scoped object-storage credentials, private RTMP configuration and a writable persistent volume accessible only to the service and authorized operators. Restrict direct origin access according to your ingress configuration. Review dashboard roles and provider metrics regularly. Treat SQLite files, backups and exports as sensitive because they can contain prayer requests, account data and operational records. Use authorized media sources and keep the runtime, operating system, FFmpeg and npm dependencies current.
