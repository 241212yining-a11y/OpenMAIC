# OpenMAIC Edu — Vercel preview deployment

This guide prepares an isolated **preview** deployment from `openmaic-edu`. It is not a production-school deployment. Keep the Vercel Production Branch on `main`; deploy `openmaic-edu` as a Preview Deployment so this work never changes the upstream/default production line.

## Deployment decision

Vercel can host the Next.js application, and Neon is a suitable managed PostgreSQL candidate. However, the current application is not yet a verified fully stateless Vercel deployment:

- Vercel Functions have a read-only filesystem, with only temporary `/tmp` scratch space. Do not rely on local files surviving invocations or deployments.
- OpenMAIC's configuration documents a persistent `data/` directory for instance state/materials. Set a stable `OPENMAIC_SECRET_KEY`; this protects encrypted provider settings across deployments, but does not make local uploads persistent.
- Edu paper-analysis images currently use `EDU_PAPER_IMAGES_DIR` (default `./data/edu-paper-images`) and therefore need a durable shared object-storage adapter before that workflow is enabled on Vercel.
- The existing OpenMAIC asset store supports S3-compatible storage through `ASSET_S3_BUCKET` and the AWS SDK credential chain. Configure and verify a durable bucket before relying on uploaded assets in a multi-instance/serverless preview.
- PBL sandbox preview uses a separate gateway/service and is not included in this first Vercel Edu acceptance scope.

**Initial preview scope:** verify sign-in, school/class/course administration, course publication, student learning sessions, quizzes, classroom analytics, and knowledge-graph views with small test fixtures. Keep paper-image vendor grading and PBL sandbox preview disabled until their external storage/runtime dependencies are configured and verified.

## Repository and build settings

- Repository: `241212yining-a11y/OpenMAIC`
- Branch to deploy: `openmaic-edu`
- Vercel Production Branch: keep `main`; use a Preview Deployment for `openmaic-edu`.
- Root Directory: repository root.
- Framework: Next.js.
- Node.js: 22.x (the repository engine requirement is Node.js `>=22.19.0`).
- Package manager: pnpm `10.28.0` (pinned by `packageManager`).
- Install command: `pnpm install --frozen-lockfile`.
- Build command: `pnpm build`.
- Output directory: leave the Next.js default; do not override it.
- Runtime: Node.js, not Edge, for database-backed Edu route handlers.

Do not add a custom `vercel.json` until there is a measured need for function-duration overrides. First verify the normal Next.js build and route behavior on the preview deployment.

## PostgreSQL (Neon candidate)

Create a **dedicated test project/database**. Never point this preview at a production school database.

Use two connection strings:
- Runtime `DATABASE_URL`: Neon pooled connection string (the hostname normally contains `-pooler`) for Vercel function traffic.
- Migration connection: Neon direct connection string for schema changes and administrative SQL.

The current application uses the `pg` package and a Node.js `pg.Pool`; do not switch it to an Edge runtime. Keep the pool small and use the provider's pooled endpoint for serverless traffic. Do not paste database URLs or passwords into chat or commit them.

### Apply Edu migrations

The branch currently contains migrations `001` through `023`. Apply every file in numeric order to the dedicated test database, with stop-on-error enabled. Use the direct connection for migrations:

```bash
for f in db/migrations/*.sql; do
  psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f "$f" || exit 1
done
```

This command is run from a trusted local shell with PostgreSQL client tools installed. Do not run it against a production database. Confirm all 23 migrations completed before bootstrapping accounts.

## Preview environment variables

Set secrets in Vercel Project → Settings → Environment Variables, **Preview only** unless a later reviewed step explicitly requires otherwise.

Required for the initial Edu preview:
- `DATABASE_URL`: Neon pooled PostgreSQL connection string.
- `OPENMAIC_SECRET_KEY`: stable random secret (at least 32 random bytes); keep the same value across redeployments.
- `EDU_AUTH_PEPPER`: independent random secret of at least 32 characters; keep stable because it is used in managed-account password derivation.
- `EDU_MANAGED_AUTH_ENABLED=true`: enables the school-managed login route.

Only add provider/model credentials when the corresponding feature is deliberately included in the test. Keep every secret server-side; never use a `NEXT_PUBLIC_` prefix for secrets.

### Durable file storage gate

Before enabling uploaded teaching materials and paper-image workflows, configure a durable S3-compatible bucket and verify the app's asset path on Vercel:
- `ASSET_S3_BUCKET`
- AWS SDK credentials/region, or the provider's supported S3-compatible endpoint configuration.
- `AWS_S3_FORCE_PATH_STYLE=1` only when the selected S3-compatible provider requires path-style addressing.

Do not assume Vercel's temporary filesystem is durable. The Edu paper-analysis image directory needs a durable adapter; until that is implemented and tested, do not enable paper-image analysis on this preview.

## First school and administrator bootstrap

The current one-time bootstrap script expects the school organization to exist already. After migrations, create a test organization in the Neon SQL editor:

```sql
INSERT INTO edu_organizations (name, code, status)
VALUES ('OpenMAIC Edu 测试学校', 'edu-test-001', 'active');
```

Then run the bootstrap script from a trusted local checkout with the **direct** database connection and one-time values supplied only in that shell:

```bash
DATABASE_URL="$DATABASE_URL_DIRECT" \
EDU_AUTH_PEPPER="$EDU_AUTH_PEPPER" \
EDU_BOOTSTRAP_SCHOOL_CODE="edu-test-001" \
EDU_BOOTSTRAP_ADMIN_USERNAME="eduadmin" \
EDU_BOOTSTRAP_ADMIN_NAME="测试管理员" \
pnpm exec tsx scripts/bootstrap-edu-school-admin.ts
```

The script generates a one-time temporary password and prints it once. Save it in a password manager and change it immediately after first login. Do not put the bootstrap username/password variables in the long-lived Vercel runtime environment. Create teacher and student accounts through the school administrator workflow after sign-in.

## Access protection and test data

- Enable Vercel Preview Deployment Protection or restrict preview access to explicitly invited testers.
- Use only fictional test identities and synthetic learning records. Do not import real student names, IDs, work, grades, or other personal data.
- Test admin, teacher, and student roles with separate browser profiles.
- Verify cross-school and cross-class denial, student identity derivation, course publication checks, and session history before inviting external testers.
- Do not expose the Neon database publicly; use provider-managed TLS and the least-privileged credentials available.

## Acceptance gates before sharing the URL

1. Preview deployment build succeeds on the pinned Node/pnpm versions.
2. Neon connectivity and all 23 Edu migrations are confirmed.
3. Stable instance secret and Edu auth pepper are configured.
4. School administrator can sign in and change the temporary password.
5. Admin can create teacher/student accounts and a class; teacher can publish a course; student can complete and repeat a learning session.
6. Teacher analytics and student growth archive return only the selected school's/class's data.
7. Uploads are tested against durable object storage; otherwise upload-dependent features remain out of scope.
8. No production database, real student data, or secrets are used.

## Current known deployment blockers

- No Vercel project or Neon database has been provisioned/connected yet.
- Edu migrations have not been applied to any live database.
- The repository's GitHub-only development workflow has not run a local Vercel build, TypeScript check, lint, automated test, or browser test.
- Durable Vercel storage for Edu paper-analysis images is not implemented/verified.
- The initial organization must be seeded before the one-time administrator bootstrap script can run.

Do not describe the preview as ready for school use until the acceptance gates above are complete.
