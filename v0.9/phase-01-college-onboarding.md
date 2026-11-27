# v0.9 College onboarding

An administrator with a platform operator grant can open **Manage colleges** to list institutions and onboard a college. Creation writes the institution, its first administrator, and an onboarding audit record in a single PostgreSQL transaction. College administrators use the regular DI Test sign-in and manage accounts within their own institution. Operator access is provisioned through the database-backed setup command documented in the [README](../README.md#add-colleges-and-institutions).

## Validation

- Applied the full migration set to an empty PostgreSQL database and reapplied it successfully.
- Verified that the setup command can create the first college and operator on an empty database or grant operator access to an existing administrator.
- Exercised the production build over localhost HTTP. The operator created a college and saw it in the directory. The college administrator signed in and was denied access to the platform dashboard.
- Covered anonymous access, regular administrator permissions, concurrent duplicate submissions, duplicate email rollback, the creation audit, and tenant-scoped account listing in the integration suite.

## Current scope

The operator enters the first administrator’s initial password. Login continues to use unique email addresses across the installation. Course and enrollment workflows and consolidated institutional reports remain future v0.9 work.
