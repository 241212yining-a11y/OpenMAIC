# OpenMAIC Edu — native classroom security audit

## Scope

This audit traces the native document owner boundary, classroom page entry, stage manifest, public-state metadata, and generic public publish/unpublish actions on `openmaic-edu`. It is a focused source audit, not a complete penetration test or proof that every media/export route is covered.

## Findings

### 1. Owner-scoped document routes

- `GET /api/stages/[id]` reads the full document through `getOwnerScopedDocumentStore` and the request's server-resolved owner principal.
- `GET /api/stages/[id]/manifest` reads the freshness manifest through the same owner-scoped store.
- The owner-scoped store is a valid OpenMAIC owner boundary, but it does not establish Edu tenant, class membership, course assignment, or publication authorization.
- `/classroom/[id]` is a client page shell. Its current classroom load pipeline uses the native owner-scoped document path; it is not a student classroom adapter.

### 2. Public publish surface

- `POST /api/stages/[id]/publish` can make a native stage public for a principal with the upstream `course:publish` role.
- `GET /api/stages/[id]/status` is unauthenticated and returns only `isPublic` and `publishedAt`; it does not return course content. Treat this as public-state metadata, not as authorization.
- The generic publish role is not an Edu school publication decision and must not be used to publish school-private courses.

## Changes made in this phase

1. Added `isEduPrivateStage` in `lib/server/stage-access.ts`. It detects an Edu course link by `edu_courses.native_stage_id`. The helper tolerates installations where the additive Edu linking column has not been migrated, but database errors propagate so the publish path fails closed.
2. Updated `POST /api/stages/[id]/publish` to refuse public publishing when the stage is registered as an Edu course.
3. Updated `POST /api/edu/courses` so registration into the school course library clears any existing native `stage_meta.is_public` state in the same database transaction as the course link/version write. This also repairs a stage that was public before it was registered as an Edu course.

## Remaining security gates — do not enable student access yet

- The classroom page and owner-scoped document endpoints do not validate Edu membership, active class membership, class-course assignment, explicit Edu publication, or school tenant on every scene/media/submission request.
- The native owner ID is not the Edu membership ID. A student must not be granted access by receiving a stage ID or by presenting a client-selected student/membership/class ID.
- A complete route inventory is still required for scene assets, media, exports, public visitor hydration, and any legacy classroom/import endpoints. The checks above do not claim those paths are all audited.
- Implement a dedicated server-side Edu classroom adapter and route every student classroom read/write through it. It must derive the student from a verified host principal and check active trusted identity mapping, active school membership, active class membership, class-course assignment, explicit per-class publication, and the stage's private ownership link on every request.
- Add automated tests for anonymous access, foreign owner, foreign tenant, unassigned class, unpublished course, revoked membership, disabled account, and direct scene/media URL access before enabling learner runtime.
- The generic OpenMAIC publish guard protects stages already linked to `edu_courses`. It does not replace the need for a single controlled Edu stage-creation/registration workflow and review of every other route that can expose native stage content.

## Managed account implementation dependency

The upstream owner identity seam deliberately requires a deployment-provided authentication method registered from `instrumentation.ts`. No host provider is configured in this repository. Therefore username/password provisioning and password reset must be implemented as an adapter to the selected trusted provider, not as a standalone password system in Edu routes. The confirmed default remains administrator-issued username + temporary password, forced change on first login, and tenant-scoped administrator reset with session revocation and audit.

## Verification status

- Source files were inspected on the `openmaic-edu` branch.
- The code changes above were committed to that branch.
- No automated tests, typecheck, build, live database migration, or live request/security test was run in this GitHub-only session.
