# Socialbook — Data Baseline

**Date:** 2026-11-30  
**Starting development baseline:** a84cbb6  
**Selected strategy:** Reseed local application data

## 1. Existing local data

| Database | Document count |
|---|---:|
| users | 0 |
| reviews | 0 |
| social | 0 |
| booklists | 1 |
| notifications | 0 |

The local application databases contain only one booklist document. Legacy migration scripts are therefore not planned for local development, subject to confirmation that the record is disposable.

## 2. Reseeding strategy

- Preserve backups of existing application data.
- Preserve the existing Keycloak realm, clients, accounts and roles.
- Introduce stable book identifiers.
- Use the Keycloak JWT subject (sub) as the authoritative user identifier.
- Create deterministic synthetic fixtures after implementing the revised schemas.
- Do not reset existing databases until the reseeding implementation is ready.

## 3. Backups

MongoDB backup: mongodb.archive.gz

Keycloak backup: keycloak-data.tar.gz

Backup date: 2026-11-30.

Both archives passed integrity checks. The Keycloak archive contains the embedded H2 database. Keycloak was restarted after the backup.

Backups are stored privately outside the Git repository.

Full restoration testing has not been performed.

## 4. Synthetic accounts

| Username | Role | Preferred genre |
|---|---|---|
| alice | user | Science fiction |
| bob | user | Fantasy |
| carol | user | Mystery |
| admin | admin | None |

These accounts will be used consistently throughout development, integration testing and demonstrations.

## 5. Synthetic catalog

| Book | Genre |
|---|---|
| Dune | Science fiction |
| Foundation | Science fiction |
| The Hobbit | Fantasy |
| The Name of the Wind | Fantasy |
| Murder on the Orient Express | Mystery |
| The Hound of the Baskervilles | Mystery |

Initial following relationships:

- Alice follows Bob.
- Bob follows Carol.
- Carol follows nobody.

Initial reviews:

- Alice rates Dune 5/5.
- Bob rates The Hobbit 5/5.
- Carol rates Murder on the Orient Express 5/5.

The seed process must use stable identifiers and avoid creating duplicate records when repeated.

## 6. Target data ownership

| Service | Authoritative data |
|---|---|
| Users | Profiles and preferences |
| Reviews | Catalog, reviews and comments |
| Social | Following relationships and activities |
| Booklists | Shelves, reading history, custom lists and list items |
| Notifications | User notifications |
| Keycloak | Identity, credentials, roles and sessions |

Each application service will access only its own database.

The duplicate friends collection in the Booklists database will be retired during implementation.

## 7. Deployed environment

The remote cluster's application data has not been inspected because SSH access is currently unavailable.

The local reseeding decision does not authorize deletion of remote records. Remote data must be inspected, backed up and classified before migration or reseeding.

## 8. Outstanding tasks

- Confirm team agreement on the reseeding strategy.
- Implement revised database schemas and indexes.
- Implement repeatable seed scripts.
- Provision synthetic Keycloak accounts.
- Verify database ownership and access restrictions.
- Inspect remote application data once cluster access is restored.
