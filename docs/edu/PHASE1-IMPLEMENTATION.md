# OpenMAIC Edu — Phase 1 implementation

## Repository baseline

This branch is based on the official OpenMAIC repository. The inspected baseline is v1.6.1:
Next.js 16.3.3, React 19.2.3, TypeScript 5, Node.js >=22.19.0 and pnpm 10.28.0.

Relevant upstream capabilities already present:

- `lib/ai/providers.ts` has a unified Vercel AI SDK provider registry. It already supports OpenAI-compatible domestic providers such as DeepSeek, Qwen, Kimi, GLM, SiliconFlow and Doubao.
- Server-side identity is built around the owner identity registry and navigation identity flow (see `lib/server/identity/navigation.ts`); access-code protection is enforced in `middleware.ts`.
- OpenMAIC already has its own course generation, classroom, persistence and workbench systems.

## Integration principles

1. Reuse the upstream identity/session and provider configuration. Do not create a parallel login or ask teachers to paste API keys into the browser.
2. Keep teachers in control: teacher-authored learning objectives and constraints are the source of truth; AI output is a draft requiring teacher review and approval.
3. Scope every education record to an organization. The server must derive organization membership from trusted identity, never from a client-supplied tenant ID.
4. Preserve the upstream course DSL, generation pipeline, renderer and persistence conventions. The education layer should orchestrate these capabilities rather than introduce an incompatible course format.
5. Do not send student names, student IDs, or identifiable learning records to a model.

## Initial education domain

- Organization: one school tenant.
- Membership: upstream identity mapped to a school-scoped role.
- Roles: `school_admin`, `teacher`, `student`; platform administration remains a separately protected future capability.
- Class: belongs to one organization.
- Course: owned by a teacher membership and scoped to one organization.
- Course version: immutable, reviewable teaching-design snapshot.

The additive SQL migration is in `db/migrations/001_edu_core.sql`. It intentionally does not enable RLS until trusted tenant context is integrated into every request and background job.

## Delivery sequence

### Phase 1A — safe foundation
- Establish the `openmaic-edu` branch.
- Add the education-domain schema and integration contract.
- Confirm the upstream identity, provider and persistence interfaces before wiring new routes.

### Phase 1B — teacher workbench
- Teacher creates a course brief: subject, grade, lesson duration, objectives and interaction requirements.
- AI proposes an editable lesson outline through the existing provider registry.
- Teacher edits and approves the outline; nothing is published automatically.

### Phase 1C — school data governance
- Map trusted upstream identity to school membership.
- Add tenant-scoped repository methods and audit events.
- Add role tests and cross-tenant access tests before enabling production access.

## Production gates

The education schema is additive and is not yet applied to any database. The teacher routes are present on this development branch but remain fail-closed. Do not enable them for production school users until the verified identity adapter, school membership data, migration and tenant-scoped persistence layer are configured and tested. A UI-only role check is never sufficient authorization.

## Teacher workbench implementation (added on this branch)

- `app/edu/teacher/page.tsx`: teacher-facing entry page.
- `components/edu/TeacherCourseWorkbench.tsx`: course brief form and teacher review preview.
- `app/api/edu/outline/route.ts`: server-side outline generation endpoint. It uses the installed `openai` SDK with school-managed environment configuration:
  - `EDU_LLM_BASE_URL`
  - `EDU_LLM_API_KEY`
  - `EDU_LLM_MODEL`
- `components/workbench/workspace/WorkspaceHome.tsx`: entry link from the existing OpenMAIC workspace.

### Required identity contract

The endpoint calls the existing `withRequestOwner` identity boundary. It accepts only a principal with `kind === 'user'` and `assurance === 'verified'`, then looks up exactly one active `teacher` or `school_admin` row in `edu_memberships` using `upstream_user_id = principal.ownerId`.

This is deliberately fail-closed. The current upstream default anonymous-cookie identity is not a teacher account and receives 403. A host deployment must register its verified account/session identity method in OpenMAIC's existing owner identity registry and map that stable verified subject ID to `edu_memberships.upstream_user_id`. The endpoint does not trust a client-supplied school ID. If a teacher belongs to multiple schools, the current endpoint refuses to guess; a school-selection flow is a follow-up task.

### Environment configuration

Set these only in the server deployment secret/configuration store, never in browser-visible `NEXT_PUBLIC_*` variables:

```dotenv
DATABASE_URL=postgresql://...
EDU_LLM_BASE_URL=https://your-domestic-model-provider/v1
EDU_LLM_API_KEY=...
EDU_LLM_MODEL=...
```

The education SQL migration must be applied before enabling this endpoint. The endpoint validates the model's JSON shape and checks that lesson-section durations add up to the teacher's requested class duration. Model output is a draft and is not automatically saved, published, or sent to students.

### Current limits / next integration tasks

- The page is linked from the OpenMAIC workspace, but it is a new teacher-facing route rather than a replacement for the existing workspace.
- The course brief and generated outline are currently held in client state; persistent course/version writes are the next task.
- The teacher endpoint is implemented but cannot authorize real school users until the deployment's verified identity method and school membership data are configured.
- The outline preview is not yet converted into OpenMAIC's native course DSL or opened in its native editor. The next integration task is to translate the teacher-approved outline into the existing generation/editor pipeline, preserving teacher approval as a hard gate.
- No database migration was run against a live school database. No build, lint or automated tests were run from this GitHub-only editing session.


## School course library and immutable versions (next phase)

- `db/migrations/002_edu_native_course_link.sql` adds a tenant-scoped unique link from an Edu course record to its OpenMAIC native `stageId`. Apply migration 001 first, then 002.
- `app/api/edu/courses/route.ts` lists courses only inside the verified teacher's single active organization. Creating a school record first loads the submitted native classroom through the existing owner-bound document store, so a client cannot link a classroom owned by another OpenMAIC identity. The initial teacher-approved outline is stored as version 1.
- `app/api/edu/courses/[id]/versions/route.ts` reads tenant-scoped course history and appends immutable snapshots with optimistic version checks. Only the course owner teacher or a school administrator may append a version; a stale expected version returns 409.
- `components/edu/SchoolCourseLibrary.tsx` displays the school's courses, native classroom links and version history. It is mounted below the teacher workbench.
- The teacher workbench attempts to register a native classroom in the school library after generation. If the school database migration or identity setup is missing, it keeps the native stage id and offers a retry rather than discarding the generated classroom.
- The school library's outline version is an immutable teaching-design snapshot. It is not yet a full snapshot of every native scene/asset, and version restore/compare, class assignment, publication workflow, learner runtime analytics and roster management remain future work.
- Migration 002 has not been applied to a live database. The APIs remain fail-closed until a verified school identity and active membership exist.
- No build, lint, automated test or live migration has been run in this GitHub-only editing session.

## Class management and roster foundation (next phase)

- `app/api/edu/classes/route.ts` provides tenant-scoped class listing and creation. A class creator is automatically enrolled as a teacher member of that class.
- `app/api/edu/classes/[id]/members/route.ts` lists, adds and removes class memberships. Every operation derives the organization from the verified upstream identity; class, member and roster queries include the organization boundary.
- `components/edu/ClassManagement.tsx` adds class creation and roster management to the teacher workspace. The initial UI accepts an existing school membership UUID to add a student; it does not create student accounts or collect student personal data.
- Only verified teacher or school-admin principals with exactly one active school membership can access these endpoints. Class teachers and school admins can manage their class roster; assigning or removing a teacher membership is restricted to school admins. A target member must already exist, be active, belong to the same school and have the role matching the requested member type.
- No additional migration is required for this first class-management slice: it uses the class and class-membership tables introduced by migration 001. Apply migrations 001 and 002 before using the school course library and class management together.
- Student authentication/provisioning, trusted roster synchronization, CSV import, class-course assignment, student-facing classroom access, attendance, learner submissions and analytics are not implemented in this slice. The current UI's membership UUID entry is an administrator/teacher integration bridge, not a production roster-import workflow.
- No build, lint, automated tests, database migration or live school end-to-end test has been run from this GitHub-only session. The endpoints remain fail-closed until verified school identity mapping and the migrations are deployed.

## Class-to-course assignment foundation

- `db/migrations/003_edu_class_courses.sql` adds a tenant-safe many-to-many relation between classes and courses. Composite foreign keys prevent cross-school class/course links.
- `app/api/edu/classes/[id]/courses/route.ts` lists, creates and removes class-course assignments. All operations derive the school from verified upstream identity and scope data access by `organization_id`.
- Class teachers and school administrators can manage assignments for their class. A teacher may assign only courses they own; a school administrator may assign any non-archived course in the school.
- Assignment is a teaching-plan association only. It does not publish a course, expose its native classroom to students, or grant student access.
- Apply migration 003 after 001 and 002. No migration, build, lint, automated test or live request test has been run in this GitHub-only session. The endpoint remains fail-closed until verified school identity mapping and migrations are deployed.
- Next: add the teacher UI for assigning school-library courses to classes, then design a separate publication state and student authorization flow. Student access must not be inferred from class membership alone.

## Trusted student identity and access boundary (next phase)

- Migration `004_edu_trusted_identity.sql` adds identity provenance to `edu_memberships`: `identity_source`, canonical `identity_issuer`, opaque `identity_subject`, verification timestamp and synchronization timestamp. Existing rows are intentionally marked `unverified`; the migration does not silently trust legacy student records.
- A student is eligible for the student API only when the current request resolves through OpenMAIC's configured host identity method to a `kind=user`, `assurance=verified` principal, and exactly one active student membership maps to that principal's server-derived `ownerId` with trusted `school_sso`, `school_sis` or `school_managed` provenance and a verified issuer/subject mapping.
- `GET /api/edu/student/me` derives the student entirely from the verified request principal. It accepts no student ID, membership ID, class ID or organization ID. It returns only the student's display name, school name and active class memberships.
- Class roster addition now requires a student target to have trusted identity provenance. A browser-submitted membership UUID is only a lookup reference; it cannot create a membership, authenticate a student, or grant classroom access.
- The first-party school-managed provider now authenticates administrator-provisioned accounts through the existing OpenMAIC owner identity seam. Its immutable subject is a server-generated account identifier, not the username or any browser-submitted student ID. Schools that later integrate SSO/SIS can add a trusted host adapter without changing Edu's authorization rules.
- Managed account login remains opt-in and requires migration 005 plus a server-only pepper. Existing manually created student rows remain unverified until they are provisioned through a trusted source.
- Student classroom access is not implemented by this change. Before it is enabled, a separate Edu authorization service must verify the verified student principal, active school membership, class membership, explicit course publication, class-course assignment and private classroom ownership on every request. A native stage ID alone must never grant access.
- Apply migrations 001 through 004 in order. No live migration, build, lint, automated test or school SSO end-to-end test has been run in this GitHub-only session.


## Managed accounts and integrated teaching modules

- Product decision: student and teacher accounts are centrally provisioned by authorized school administrators. There is no public school registration or student self-registration.
- The detailed product and security contract is documented in `docs/edu/MANAGED-ACCOUNTS-AND-TEACHING-MODULES.md`.
- The unified teacher course workspace will support six attachable modules: AI-assisted interactive courseware, exercise-document assessment, teacher PPT optimization, spaced practice, group discussion and embedded video.
- All six modules remain teacher-reviewed drafts until explicitly approved and published. A class-course assignment is not publication.
- The existing upstream identity architecture requires a deployment-provided host authentication method (`lib/server/identity/host/README.md`). Account provisioning must be integrated with a selected trusted authentication provider; do not create a parallel password/login flow or accept student IDs from the browser as proof of identity.
- Before student runtime is implemented, audit and guard every native classroom read, scene/manifest/media route, export and public-share path. Edu stages remain private tenant assets and must never be published to the public OpenMAIC course library.
- This commit records the product/security contract only. No account provisioning API, login provider, module runtime or classroom publication endpoint is enabled by this document.


### Managed account password policy (confirmed)

- The default account lifecycle is administrator-provisioned username plus an initial temporary password, with mandatory password change at first login. If a school's trusted authentication provider requires an invitation/reset challenge instead, use the provider-managed equivalent.
- School administrators have password-reset authority only within their own tenant. Platform-level cross-school resets require an explicitly authorized platform-operator workflow.
- Reset never reveals the current password. It issues a one-time temporary credential or provider-managed reset challenge, requires password change at next login, and revokes existing sessions/refresh tokens where supported.
- Every reset is audited with actor, target account, tenant, timestamp and outcome; plaintext passwords, reset tokens and credential hashes must never enter audit logs.
- This is a confirmed product/security requirement, not an implemented account feature. The host authentication provider and server-side provisioning adapter must be selected and integrated before account creation or password reset can be enabled.


## Managed account implementation (current development slice)

- Migration `005_edu_managed_accounts.sql` adds school-scoped credential accounts, opaque session-token hashes and a secret-free account audit table. It extends trusted identity provenance with `school_managed`; usernames are not identity subjects.
- `lib/server/identity/host/edu-managed-auth.ts` adapts the managed session cookie to OpenMAIC's existing `OwnerAuthMethod` boundary. It derives a verified principal from an active database session and active school membership. Accounts owing their first password change are restricted to the password-change/session endpoints.
- `instrumentation.ts` registers this method only when `EDU_MANAGED_AUTH_ENABLED=true`. Configure `EDU_AUTH_PEPPER` as a server-only secret of at least 32 characters before enabling it. Keep the flag off until migrations 001–005 are applied.
- `lib/server/edu/managed-accounts.ts` implements scrypt password hashing, random temporary passwords, opaque session tokens, same-origin checks and school-admin resolution.
- Added `POST /api/edu/auth/login`, `GET /api/edu/auth/me`, `POST /api/edu/auth/change-password` and `POST /api/edu/auth/logout`.
- Added `GET/POST /api/edu/admin/accounts`, `POST /api/edu/admin/accounts/[id]/reset-password` and `POST /api/edu/admin/accounts/[id]/status`. All admin operations derive the school from the verified session and scope queries to that tenant. Only school admins can create teacher/student accounts or reset/disable accounts.
- Login uses school code + username + password, a short-lived HttpOnly SameSite=Lax session cookie, per-account failed-login lockout and active organization/membership checks. Temporary passwords are shown once to the authorized administrator with `Cache-Control: no-store`; they are excluded from logs and audit metadata. Passwords require at least 12 characters after first login.
- Password reset revokes all existing sessions and forces a password change. Disabling an account revokes sessions and deletes its class memberships; re-enabling does not restore those memberships.
- The first school administrator bootstrap, administrator UI, tests, migration execution, build/typecheck and live authentication verification are not yet complete. Do not enable the feature flag in production until those gates are completed.


## School-managed account implementation (current slice)

- Migration 005 adds `edu_auth_accounts`, `edu_auth_sessions` and `edu_account_audit_events`, and adds `school_managed` to trusted identity provenance.
- `lib/server/identity/host/edu-managed-auth.ts` registers a verified principal through the existing OpenMAIC owner identity method contract. Enable only with `EDU_MANAGED_AUTH_ENABLED=true`; configure `EDU_AUTH_PEPPER` (32+ characters) as a server-only secret.
- Login: `/edu/login` and `POST /api/edu/auth/login` (school code + username + password). First login is restricted to the password-change flow until the temporary password is rotated.
- Password/session APIs: `GET /api/edu/auth/me`, `POST /api/edu/auth/change-password`, `POST /api/edu/auth/logout`.
- Admin UI: `/edu/admin/accounts`; APIs: `GET/POST /api/edu/admin/accounts`, `POST /api/edu/admin/accounts/[id]/reset-password`, and `POST /api/edu/admin/accounts/[id]/status`.
- Bootstrap: `pnpm edu:bootstrap-admin` creates the first school administrator for an existing active school code. It is a one-time deployment/operator action and prints a temporary password once. Do not expose it as a public endpoint.
- Temporary passwords are random, one-time display values delivered by the administrator. Passwords are stored as salted scrypt hashes with a server-only pepper. Sessions are opaque token hashes, eight-hour expiry, and revocation on reset/disable. Disabling also removes class memberships; re-enabling requires class assignment again.
- Added unit coverage in `tests/edu/managed-accounts.test.ts` and `tests/server/identity/resolve-anonymous-claim.test.ts`; tests have not yet been run. No build, typecheck, live migration or end-to-end login test has been run.
- Student classroom access is still not implemented. The student home page is intentionally a holding page and does not expose native stage content.


### Managed-auth deployment configuration (not yet activated)

Apply Edu migrations in order 001, 002, 003, 004, 005 using the school's approved database migration process. Then configure the following on the server only:

```dotenv
EDU_MANAGED_AUTH_ENABLED=true
EDU_AUTH_PEPPER=<high-entropy-secret-at-least-32-characters>
EDU_BOOTSTRAP_SCHOOL_CODE=<existing-active-school-code>
EDU_BOOTSTRAP_ADMIN_USERNAME=<first-admin-username>
EDU_BOOTSTRAP_ADMIN_NAME=<first-admin-display-name>
```

Run `pnpm edu:bootstrap-admin` once in the deployment environment to create the first school administrator. The command prints the random temporary password once; deliver it through an approved secure school channel. Remove the bootstrap-only environment variables after use. Do not run the bootstrap command again after the school has an active administrator.

The repository currently contains the opt-in code and schema, but this session did not apply migrations, configure production secrets, run the bootstrap script, execute tests, or verify a live login. The feature flag must remain off until the deployment operator has completed those steps and a build/typecheck plus security review has passed.


## Student quiz submission and server-side grading

- Migration `007_edu_student_quiz_attempts.sql` adds tenant-scoped immutable submission records. Apply it after migrations 001-006.
- `POST /api/edu/classroom/[stageId]/quiz-attempts` accepts only a scene id, an idempotency/attempt UUID and answer values. It never accepts a student id, membership id, organization id or class id as an identity claim.
- The route derives the student from the verified server principal, requires exactly one active trusted student membership, checks the same organization as the Edu course, verifies active class membership and explicit class-course publication, and loads the native classroom only through the course owner's server-side document store.
- Objective questions are graded on the server using the persisted native quiz answer key. The response contains correctness/status and earned points only; it never returns answer keys or answer analyses.
- Short-answer responses are stored as awaiting teacher review. This slice deliberately does not use an LLM as an authoritative grader and does not publish short-answer keys.
- Attempt UUIDs provide idempotency only; they are not authentication credentials. Reusing an attempt UUID with different answers returns a conflict. Student identity and tenant are always derived server-side.
- `StudentClassroomViewer` now renders single-choice, multiple-choice and short-answer inputs, submits them to the Edu endpoint and displays objective scores. Students may start a distinct retry after a submission.
- The teacher-facing review queue, manual short-answer grading, progress dashboards, learning analytics, answer-retention policy and deletion/export workflows remain future work.
- No migration, build, typecheck, automated test or live school end-to-end request was run in this GitHub-only session. Keep managed authentication disabled until migrations 001-007, server secrets, bootstrap and the full security/test gates are completed.


## Teacher quiz review and connected learning records

- Migration `008_edu_teacher_review_learning_records.sql` adds teacher review status and final-score fields to quiz attempts and creates tenant-scoped `edu_student_learning_records`. Apply after 001-007.
- Student quiz submission now writes a learning record in the same database transaction as the attempt. Objective-only quizzes receive a final score immediately with review status `not_required`; attempts containing short-answer questions remain `pending` with final score fields NULL.
- `GET /api/edu/classes/[id]/quiz-attempts` returns submissions only to a verified school teacher assigned to that class or a school administrator in the same tenant. Question text is resolved from the private course owner's stage document; answer keys are not included.
- `POST /api/edu/quiz-attempts/[attemptId]/review` accepts per-short-answer scores and teacher feedback. It resolves the teacher from the verified principal, verifies class teaching authority, loads the private course document server-side, validates every score against the persisted question points, and rejects attempts already reviewed.
- Manual review updates the attempt and its learning record in one transaction. The final score combines objective and teacher-awarded short-answer points; only after review are final score fields populated. The attempt retains objective results separately.
- `components/edu/TeacherQuizReviewCenter.tsx` is mounted in `/edu/teacher`. It supports class selection, pending-review counts, student answer inspection, per-question scoring, teacher feedback and refresh.
- Teacher review is intentionally one-shot in this phase: a reviewed attempt cannot be silently overwritten. A future audited correction workflow must preserve the previous score, reviewer and reason.
- Learning records currently cover quiz activity only. Attendance, slide engagement, discussion participation, spaced-practice events, class-level mastery analytics and student/parent progress views are future work.
- No database migration, build, typecheck, automated test or live school end-to-end review was executed in this GitHub-only session. Do not enable production use until migrations 001-008 and security/test gates are completed.


## Class learning analytics (next phase)

- `GET /api/edu/classes/[id]/learning-analytics` provides tenant-scoped class summaries, current roster learning rows, course-level quiz aggregates and a 30-day submission trend.
- Access is resolved from the verified server principal and exactly one active school teacher/admin membership. A teacher must be assigned to the requested class; a school administrator may inspect classes within their own school. Unauthorized classes return not found.
- The dashboard at `/edu/teacher` lets teachers select a class and view enrolled student count, submission count, pending teacher reviews, graded count, confirmed-score average, per-student quiz activity, course aggregates and daily submission activity.
- Score averages include only learning records with a non-null final score and positive maximum score. Pending short-answer reviews are counted separately and are excluded from formal score averages. Student identifiers are not exposed in the dashboard response.
- This analytics slice is based on quiz learning records only. It does not claim to measure attendance, slide engagement, discussion quality, classroom participation or mastery of individual knowledge points.
- Knowledge-point analytics and spaced-practice recommendations require teacher-approved knowledge-point tags on course questions and a separate practice-event record model. They are intentionally not inferred from question wording or generated automatically in this phase.
- No live database migration, build, typecheck, automated test or school-account end-to-end test was executed during this GitHub-only change. Migrations 001-008 and the verified school identity integration remain deployment prerequisites.


## Precise Learning paper analysis integration foundation

- Added `lib/server/edu/precise-learning-client.ts`, a server-only client for the signed Precise Learning API. It implements HMAC-SHA256 request signing, image registration/deletion, streamed paper-analysis SSE consumption, and paper completion-status lookup.
- Added server-only environment placeholders to `.env.example`: `PRECISE_LEARNING_BASE_URL`, `PRECISE_LEARNING_APP_ID`, and `PRECISE_LEARNING_APP_SECRET`. The default URL points to the vendor test environment. Real credentials must be supplied by the deployment secret manager; never commit them or expose them through `NEXT_PUBLIC_*`.
- The adapter enables step grading by default for the image and paper-analysis requests. Per the vendor contract, the step-grading chain is intended for written solutions (calculation, geometry proof/derivation and application questions); objective question types remain on the vendor's normal grading path.
- The adapter deliberately does not send a student identifier to the vendor. The school platform must continue to derive student identity from the verified school principal and its trusted membership mapping. A later tenant-scoped job layer may associate the vendor paper/session with the internal student membership without treating a client-supplied ID as identity.
- This is an integration foundation, not a completed teacher workflow. No upload/storage route, tenant-scoped paper-job table, teacher UI, event persistence/replay, final-score approval bridge, or vendor connectivity test has been added yet. The next implementation slice must add those pieces before schools can use the capability end to end.
- The vendor's SSE stream is parsed by blank-line-delimited frames and JSON `data:` payloads; the parser does not assume that HTTP chunks align with SSE events. A durable job/event store and reconnect behavior remain to be implemented at the Edu API boundary.
- The app ID and secret pasted into the conversation are not embedded in the repository. Rotate the exposed secret before configuring the deployment.
- No live API call, database migration, build, lint, or automated test has been run for this integration foundation.


## Paper analysis job foundation (migration 009)

- Added `db/migrations/009_edu_paper_analysis_jobs.sql`: school-tenant-scoped paper-analysis jobs plus an append-only SSE event journal. Job rows bind class, published course, trusted student membership, and initiating teacher membership; events are tenant-scoped and ordered per job.
- Added `POST /api/edu/paper-analysis/jobs`: requires a verified principal mapped to exactly one active teacher membership. The selected class must be active; the student must have a verified school identity and active membership in that class; the course must be published and assigned to that class; and the initiating teacher must be an active teacher member of that class.
- The client-provided student membership ID is used only as a teacher-selected target within an already-authorized class. It is not accepted as proof of the caller's identity. The vendor is not sent a student ID.
- Job creation returns an internal job ID and a generated vendor session ID. The current slice does not upload images or start vendor processing; those operations require the school's approved private image-storage URL flow and confirmation of the vendor's exact signing/header contract.
- Important contract limitation: the screenshots currently available show the image-registration fields and parts of the result/event schema, but do not expose the complete authentication/signature specification or all request/response examples. The adapter's HMAC/header construction must be checked against the complete vendor authentication section before enabling production calls. No live vendor request has been made.
- No migration has been applied to a live database, and no build, typecheck, lint, or automated tests have been run in this environment.


## Teacher paper-analysis task center (next slice)

- Extended `GET /api/edu/paper-analysis/jobs` to list recent jobs only within the authenticated teacher's school and classes where that teacher is an active teacher member. Optional `classId` filtering is UUID-validated; responses are private and non-cacheable.
- Tightened job creation to require both the class/course assignment and an explicit row in `edu_class_course_publications`. A draft, merely assigned, or otherwise unpublished course cannot be used to start a paper-analysis task.
- Student identity validation now follows the actual trusted identity constraint from migration 004: only `school_sso` and `school_sis` sources are accepted, with issuer, subject, and verification timestamp present. The earlier `school_managed` value was removed because migration 004 does not permit it.
- Added `components/edu/TeacherPaperAnalysisJobs.tsx` and mounted it on `/edu/teacher`. The teacher workbench can now list jobs, filter by class, and distinguish queued, running, completed-awaiting-review, failed, and cancelled states.
- This is a task-monitoring view only. Image upload, vendor processing, event ingestion, result detail/normalization, and teacher approval of vendor-suggested scores remain unimplemented. The UI explicitly states that completed vendor analysis is not yet a formal grade.
- No vendor calls, database migration execution, build, typecheck, lint, or automated tests were performed for this slice.


## Teacher-created paper-analysis jobs

- Extended the class-course roster response with `isPublishedToClass`, derived from the explicit class publication table. The teacher UI offers only courses whose status is published and whose class publication row exists; the job-creation API independently rechecks the same constraints.
- Tightened the class roster GET response so student entries are returned only when their identity source is `school_sso` or `school_sis` and issuer, subject, and verification timestamp are present. The paper-analysis workflow does not offer manually provisioned/unverified student records as targets.
- Updated `TeacherPaperAnalysisJobs` with a job creation flow: teacher selects an assigned class, trusted student, and explicitly published course, then chooses step grading and error analysis options. The server remains authoritative and revalidates class teacher membership, school scope, trusted identity, course assignment, and publication.
- The form creates a school-private task and displays a notice that image upload and vendor processing are not yet enabled. It does not imply that a paper has been uploaded or graded.
- The task creation API currently accepts only a teacher role; school administrators can manage school setup but cannot create student-specific analysis jobs through this endpoint.
- Image upload remains gated on selecting a durable private object-storage path and confirming the vendor's required externally retrievable `image_url` contract. Do not expose student work through public, permanent URLs. No live vendor call, migration execution, build, typecheck, lint, or automated tests were run for this slice.


## Private paper image upload and vendor registration

- Added migration 010 with tenant-scoped `edu_paper_analysis_images` records. Each image belongs to one paper-analysis job and stores MIME type, byte size, a private storage key, vendor image ID, and registration timestamp.
- Added `POST /api/edu/paper-analysis/jobs/[jobId]/images`. It requires same-origin requests, a verified teacher principal, exactly one active teacher membership, and active teacher membership in the target job's class. Only JPEG, PNG, and WebP images up to 10 MiB are accepted; the handler checks file signatures rather than trusting the browser MIME declaration alone.
- Images are written outside the public web root under `EDU_PAPER_IMAGES_DIR` (default `data/edu-paper-images`) with restrictive directory/file permissions. The storage volume must be persistent and shared by all application instances.
- Added `GET /api/edu/paper-analysis/images/[imageId]`, which serves an image only when a 15-minute HMAC URL signature is valid. The public origin is explicitly configured through `EDU_PAPER_IMAGE_PUBLIC_BASE_URL`; it is never derived from request Host or forwarded headers. Responses are non-cacheable and use `nosniff`.
- The upload handler persists image metadata before calling the vendor, because the vendor may fetch `image_url` immediately. It calls the existing server-only `addPaperImage` adapter and requires the vendor to echo `status: ok` and the exact `image_id`. Failed registration removes the temporary file and metadata.
- The teacher UI now allows sequential page uploads to the selected task and reports successful vendor registration. The UI does not yet start whole-paper SSE analysis, parse result events, or approve grades.
- New deployment settings: `EDU_PAPER_IMAGE_PUBLIC_BASE_URL`, `EDU_PAPER_IMAGE_SIGNING_SECRET` (minimum 32 characters), and `EDU_PAPER_IMAGES_DIR`. Keep the signing secret server-only. In multi-instance deployments, use shared durable private storage or replace the local filesystem adapter with private object storage before production.
- Migration 010 has not been executed. No build, typecheck, lint, automated tests, public URL reachability check, or live vendor image fetch was run. Vendor registration behavior remains unverified until tested against the configured vendor environment.


## Textbook-aligned knowledge graph and unified assessment taxonomy

Product requirement: learning analytics must be organized by the actual Chinese curriculum/textbook edition and its knowledge graph, not by free-form AI keywords or isolated question labels. Question type, knowledge point, ability, difficulty, cognitive level, error type, teaching activity, and assessment method use one canonical tag dictionary.

- Added migration 011:
  - `edu_curriculum_standards` and `edu_textbook_editions` identify curriculum standard, subject, grade, edition, publisher, textbook and volume.
  - `edu_knowledge_nodes` stores edition-specific unit/chapter/section/knowledge-point/skill/competency nodes, parent-child structure and learning objectives.
  - `edu_knowledge_node_relations` supports prerequisite, related, extends and contains graph edges.
  - `edu_taxonomy_tags` is the canonical tag dictionary shared by questions and learning analytics.
  - `edu_assessment_items`, `edu_assessment_item_knowledge`, and `edu_assessment_item_tags` normalize question metadata and mappings to knowledge nodes and tags.
  - `edu_learning_evidence` records item-level evidence against a specific textbook edition and knowledge node.
  - `edu_course_version_textbook_editions` pins course versions to textbook editions for reproducible analytics.
- Added `GET /api/edu/classes/learning-analytics/knowledge?classId=...&textbookEditionId=...`. It verifies the current teacher/admin school identity and class access, then returns the edition-specific knowledge tree with verified evidence count, answer count, correct rate and student coverage. Provisional AI/vendor evidence is reported separately and excluded from official correct-rate calculations.
- A node with no verified answer evidence returns a null correct rate. Student coverage is not presented as whole-class mastery. This avoids turning missing data into a false mastery estimate.
- Important: migration 011 creates the schema only. It does not fabricate textbook content, curriculum codes, chapter names, or knowledge-point records. Real textbook editions and graph nodes must be imported from authorized/licensed structured datasets and reviewed before activation.
- Existing quiz attempts and vendor paper-analysis payloads are not yet mapped automatically to assessment items/knowledge nodes. This requires a controlled question-tagging workflow and teacher verification; until then the new knowledge analytics endpoint may return an empty graph/evidence set.
- No migration execution, data import, build, typecheck, lint, automated test, or live school-data verification was run.


## Textbook catalog import and administration (migration 012)

- Added `db/migrations/012_edu_catalog_import_audit.sql` to retain a tenant-independent audit record for each successful catalog import, including source/version, SHA-256 payload fingerprint and imported record counts.
- Added `/edu/admin/catalog` as the platform catalog management screen. It accepts a JSON catalog file, requests a non-mutating structural validation preview, displays record counts, and requires a separate explicit confirmation before import.
- Added `GET/POST /api/edu/admin/catalog-import`. The API accepts curriculum standards, textbook editions, ordered knowledge nodes and canonical taxonomy tags. It validates schema, duplicate codes, edition references and parent-before-child references; import writes run in one PostgreSQL transaction and repeated identical files are detected by payload hash.
- Catalog imports create or update curriculum/textbook records as drafts; they do not activate a textbook edition or claim that imported data is official until a later review/activation workflow. No sample Chinese textbook content is seeded.
- Catalog management is protected by a verified upstream principal plus the server-only `EDU_PLATFORM_ADMIN_SUBJECTS` allowlist. Configure this as a comma-separated list of exact upstream subject IDs in the deployment secret/configuration store. A school administrator role alone does not grant global catalog-write permission.
- Apply migration 012 after migration 011. The API requires migrations 011 and 012 to be present. No migration, build, typecheck, lint, automated test, or production authorization test was run during this change.
- Current limitations: the importer is JSON-first (not XLSX/CSV yet), knowledge nodes must be ordered parent-first, graph relation edges are not part of this import format yet, and tag-code/type conflicts fail the transaction. A future review screen must support draft inspection, provenance review, explicit activation/retirement and version history before schools use catalog entries for formal analytics.


## Unified assessment items and verified knowledge evidence (migrations 013-014)

- Migration 013 links normalized assessment items to a specific school course, immutable course version, native quiz scene/question IDs, stem fingerprint and points. The composite tenant/course foreign key preserves organization boundaries.
- Added `GET/POST /api/edu/courses/[id]/assessment-items`. The API lists a course's existing normalized items plus only textbook editions pinned to that course's versions, their active knowledge nodes, and the canonical active taxonomy dictionary.
- Teachers can register a question against an exact course version and native scene/question ID, choose the question-type tag, map knowledge nodes with weights summing to 1, and attach additional canonical tags. The server verifies the course owner (or school admin), course-version ownership, textbook pin, active nodes, active taxonomy tags and same-origin request. The save is transactional and marks the mappings teacher-verified because it is an explicit teacher action.
- Added `TeacherAssessmentTaxonomy` to the teacher workspace. It currently supports one primary knowledge node (weight 1.0) per question; the API accepts up to 30 mappings with normalized weights, so multi-node editing can be expanded in the UI later.
- Student objective responses now create `edu_learning_evidence` rows only when a matching question has a teacher-verified normalized item and verified knowledge mapping. The server's objective grading result supplies correctness and weighted scores. Teacher-reviewed short answers create evidence only after the teacher submits the final review. AI/vendor suggestions and unmapped questions do not enter official evidence.
- Migration 014 adds a uniqueness guard to prevent duplicate evidence for the same learning record, assessment item, textbook edition, node and evidence type.
- Evidence joins the exact course version whose outline identifies the same native stage ID. Evidence is inserted in the same transaction as the student learning record or teacher review. Zero-point questions are skipped because the evidence score constraint requires a positive denominator.
- Prerequisites: apply migrations 011-014; the course version must already be pinned to an active, authorized textbook edition in `edu_course_version_textbook_editions`. The catalog import UI currently creates draft catalog entries; catalog approval/activation and teacher-facing course-version textbook binding remain follow-up work. No fabricated textbook content is included.
- No database migration, build, typecheck, lint, automated test suite, or end-to-end evidence flow was run during this change. Treat the new schema/API/UI as committed development code pending validation in a configured environment.


## Catalog approval and course-version textbook binding (migrations 015-016)

- Added migration 015 to enforce at most one primary textbook edition per school course version. Existing duplicate primary bindings are normalized deterministically before the unique partial index is created.
- Added a platform-admin-only curriculum-standard review endpoint and audit journal (migration 016). Standards remain draft until explicitly activated or retired.
- Added a platform-admin-only textbook edition status endpoint with an append-only status audit (migration 015). An edition linked to a curriculum standard cannot be activated until that standard is active.
- Extended the catalog administration screen to review/activate or retire curriculum standards and textbook editions. Catalog imports remain drafts; imported content is not silently approved.
- Added tenant-scoped course-version textbook binding APIs. Only the verified course owner or the school's administrator can bind an active catalog edition; the API enforces one primary edition transactionally and supports reading current bindings.
- Updated the teacher question-taxonomy workflow to list active catalog editions, explicitly bind a selected edition to the selected course version, and only then permit question-to-knowledge-node tagging.
- These additions complete the software workflow from imported draft catalog to reviewed curriculum standard, reviewed textbook edition, course-version pinning and teacher-confirmed assessment mappings. They do not supply textbook data: authorized Chinese curriculum/textbook datasets still need to be imported and reviewed.
- Migrations 015-016 have not been executed against a database. No build, typecheck, lint, automated test, or end-to-end UI/database validation has been run in this GitHub-only session.


## Multi-knowledge-point teacher tagging controls

- Expanded the teacher assessment-tagging workspace from one knowledge point to multiple edition-specific knowledge points (up to the API limit of 30), each with an explicit weight.
- The UI calculates the total weight and blocks submission unless every mapping is complete, every weight is positive and no greater than 1, node IDs are unique, and the total equals 1 (100%). The API remains authoritative and repeats the validation.
- Replaced free-form comma-separated taxonomy-code entry with controls sourced from active canonical tags. Question type is a single-choice dimension; ability, difficulty, cognitive level, error type, teaching activity and assessment method are selectable from their corresponding dictionary groups.
- This remains a teacher-confirmed mapping workflow. No AI/vendor suggestion is promoted to verified evidence without explicit teacher action.
- No build, typecheck, lint, database migration, automated test or browser end-to-end validation was run in this GitHub-only change.


## AI-assisted assessment taxonomy suggestions (teacher approval required)

- Added `POST /api/edu/courses/[id]/assessment-items/suggest`. It requires a verified school teacher/admin principal, a unique active school membership, course edit access, and a textbook edition pinned to the requested course version.
- The server supplies the model only active knowledge-point/skill/competency nodes from that exact textbook edition and active canonical taxonomy tags. The model is instructed to choose only from those candidates; returned node IDs/tag codes, uniqueness, and mapping weights summing to 1 are validated server-side.
- The endpoint returns a non-persisted suggestion payload with rationale, confidence and teacher review notes. It does not create assessment items, verified mappings, taxonomy tags, or learning evidence.
- Teacher UI can preview the suggestion and explicitly copy it into the editable form. The existing teacher-confirmed save action remains the only path to verified mappings and evidence eligibility.
- AI output remains a recommendation, not a mastery judgment. Confidence values are model estimates and must not be interpreted as calibrated probabilities.
- Requires the existing `EDU_LLM_API_KEY`, `EDU_LLM_BASE_URL`, and `EDU_LLM_MODEL` server environment variables. No new database migration is required.
- Build/typecheck/lint, database migration and live model/browser integration tests were not run in this GitHub-only change.


## Workbook-driven knowledge graph import and class analytics

- Extended the platform catalog JSON format with edition-scoped graph edges (`prerequisite`, `related`, `extends`, `contains`). The importer validates both endpoint nodes against the same textbook edition, rejects self-edges and duplicate edge declarations, then writes edges transactionally after nodes. The audit summary and preview now include relation counts.
- Updated the catalog administration UI to preview relation-edge counts and document the direction of prerequisite edges: `fromCode` is the prerequisite node for `toCode`.
- Added a class-scoped catalog endpoint that lists only active textbook editions pinned to the latest version of courses explicitly published to that class. It requires a verified school teacher/admin identity and the same class access check as the existing class analytics.
- Expanded knowledge analytics to return the edition's graph relations and separate evidence measures: verified evidence count, valid answer count, scored evidence count, answer correctness rate, score rate, distinct student coverage, provisional evidence count and class-level student evidence coverage. Correctness has a null denominator when no verified boolean-answer evidence exists; score rate uses only verified scored evidence with a positive denominator.
- Added the teacher-facing knowledge graph analytics panel. Teachers can select a class and a textbook edition already bound to its published courses, inspect the edition-specific node tree and relation edges, and distinguish verified evidence coverage from actual mastery. The panel intentionally does not invent or display a mastery percentage.
- The uploaded workbook `中小学知识图谱_按教材版本统计.xlsx` is a planning/framework source, not an authoritative complete textbook dataset. Its own notes say that knowledge-point counts are illustrative; it also contains 65 edition combinations, 380 framework module rows and 228 detailed knowledge-point rows, with incomplete coverage across editions. Workbook-derived entries must remain draft until provenance, grade/volume mapping and content accuracy are reviewed. Unresolvable related-node names must not be fabricated into graph edges.
- No live database migration was added in this slice. No database import, build, typecheck, lint, automated test, or browser end-to-end test has been run. The relation importer requires migrations 011-012; the analytics endpoints require migrations 011, 015 and the existing class/course publication schema.


## Individual knowledge diagnosis and teacher-controlled learning plans (migrations 017-018)

- Migration 017 adds school-tenant-scoped individual learning plans and ordered knowledge-node activities. Each plan is tied to a class, published course, verified student membership and active textbook edition. AI-generated recommendations remain suggestions until a teacher explicitly saves the plan.
- `GET/POST /api/edu/classes/[id]/learning-plans` lists and creates plans. The server verifies the teacher/admin principal, class teaching permission, current trusted student membership, published class-course assignment, publication gate, active textbook edition and latest course-version textbook binding. Node IDs are revalidated against the selected textbook edition.
- Migration 018 adds response-level error-type review fields to learning evidence. Question-level tags are not copied to student responses and are not treated as diagnoses.
- `GET/POST /api/edu/classes/[id]/learning-errors` lists teacher-confirmed incorrect or partial-score evidence and allows a teacher to confirm a canonical active `error_type` tag or reject the proposed classification. Only the teacher-confirmed response-level label is suitable for formal error-type analytics.
- `StudentKnowledgeLearningPath` now presents evidence-based learning sequence, teacher-controlled plan creation/listing and response-level error classification.
- No student name, identity subject, or identifiable learning record is sent to an AI model by these workflows.

Deployment requirements:
- Apply migrations 017 and 018 after 001-016 using the approved database migration process.
- Ensure the platform taxonomy contains active `error_type` tags before teachers can confirm error classifications. This release deliberately does not fabricate a national error taxonomy.
- These changes have been committed to `openmaic-edu`; database migrations, production data, TypeScript/build and browser workflows have not been executed or validated in this environment.


### Learning plan execution lifecycle

- Added a teacher-only item execution endpoint at `PATCH /api/edu/classes/[id]/learning-plans/[planId]/items/[itemId]`.
- Teachers can record an item as completed or skipped and attach an optional execution note; pending items cannot be submitted twice.
- The server derives the school membership from the verified request principal, verifies active class access and the student's trusted school identity, locks the plan during updates, and closes the plan when no pending items remain.
- The teacher learning-path UI now exposes per-item execution controls and refreshes the plan list after a successful update.
- This records teacher execution feedback only. It does not itself create student-facing tasks, generate new assessment evidence, or infer mastery from completion.
- Database migrations and application tests/build have not been executed in this environment; deploy only after applying migrations 017-018 and running the repository's checks in a configured environment.


### Student learning task release and submission (migration 019)

- Teachers/admins explicitly release an active individual learning plan through `POST /api/edu/classes/[id]/learning-plans/[planId]/publish`. Draft plans remain invisible to students until this action succeeds.
- The student task inbox is available at `GET /api/edu/student/learning-tasks`; the server derives the student membership from the verified host principal and requires an active trusted school identity and current class membership.
- Students submit a written response/reflection through `POST /api/edu/student/learning-tasks`. The API accepts only an item ID and response body; it derives the student and tenant from the authenticated principal.
- The student portal now displays released learning tasks, textbook/knowledge-point context, due dates and submission state. Teacher plan views display student-submitted responses for review.
- Student submissions are explicitly self-reported and are not assessment evidence or mastery signals. They remain pending teacher review; no automatic score, error diagnosis, or knowledge-graph update is created.
- Apply migration 019 after 001-018. Database migration, build, TypeScript, API integration and browser verification have not been run in this environment.


### Teacher review and student resubmission (migration 020)

- Migration 020 adds a teacher review state, teacher feedback, reviewer identity and review timestamp to individual learning-plan items. Existing student submissions are backfilled into the pending review queue.
- Teachers can confirm a submitted task as reviewed/completed or return it for revision through `POST /api/edu/classes/[id]/learning-plans/[planId]/items/[itemId]/review`. The endpoint derives the school membership from the verified principal and checks tenant, active class and teacher membership before changing review state.
- The student task inbox now displays teacher feedback and review state. A returned task can be edited and resubmitted; resubmission clears the previous review and returns the item to pending review.
- Plan creation now supports a separate student-visible task instruction, distinct from private teacher notes.
- Important evidence boundary: confirming a task is a workflow/completion decision only. It does not create a score, correct/incorrect result, error diagnosis, or `edu_learning_evidence` row. Only independently assessed work with an explicit teacher-verified assessment workflow may become formal learning evidence.
- Apply migration 020 after 001-019. Database migration, build, TypeScript, API integration and browser verification have not been run in this environment.


### Evidence-based spaced practice suggestions (first iteration)

- The student knowledge analytics endpoint now includes `spacedPracticeCandidates`, derived only from the latest `teacher_verified` evidence per textbook knowledge node and scoped to the current school, class, student and textbook edition.
- The scheduling policy is intentionally transparent and conservative: incorrect or scored below 60% suggests 1 day; 60%-below-80% suggests 3 days; 80% or above suggests 7 days. If the latest evidence has neither a correctness result nor a valid score denominator, no interval is suggested.
- These intervals are teacher-facing scheduling heuristics, not a validated prediction of retention, not a mastery threshold, and not an automatic student assignment. A score of 80% or above is not represented as mastery.
- When a teacher saves the suggested learning path, each node with an interval suggestion receives a corresponding planned date in the private learning plan. The teacher must still review the plan and explicitly publish it before students can see the tasks. Prerequisite diagnostic nodes without outcome evidence retain the teacher-selected plan date.
- Pure policy tests were added in `tests/edu/spaced-practice.test.ts`; tests have not been executed in this environment. Database migrations are unchanged in this iteration.

### Spaced-practice execution tracking and evidence trends (second iteration)

- Extended the teacher-facing individual knowledge analytics response with `reviewSchedule`, derived per knowledge node from the student's append-only `teacher_verified` evidence within the selected school, class and textbook edition.
- The schedule displays the number of verified evidence records, the latest verified evidence timestamp, and the next suggested review timestamp using the existing 1/3/7-day policy. If the latest verified record has no correctness outcome or valid score denominator, no next-review date is calculated.
- Added a before/after score trend by comparing the two most recent verified scored evidence records for that node. The comparison skips unscored observations, reports percentage-point change, and is presented as descriptive evidence only; different assessment difficulty is not normalized.
- Updated `StudentKnowledgeLearningPath` with a review execution panel showing evidence count, last evidence, next suggested review date, interval and recent score change. Teachers still create, review and explicitly publish student tasks through the existing plan workflow.
- No new migration was added: the schedule is derived from the existing evidence history rather than duplicated into a mutable schedule table. This avoids stale schedule state and ensures that student task completion, student self-report and teacher acceptance of a task cannot advance the official review schedule.
- The next review timestamp is a scheduling suggestion calculated from the latest verified evidence timestamp; it is not proof that a review task was assigned, completed or retained. A new interval is recalculated only when new teacher-verified evidence is recorded.
- No database migration, build, TypeScript check, lint, automated test, API integration or browser end-to-end validation was executed in this GitHub-only change. Run repository checks and apply the previously documented migrations in a configured environment before deployment.

### AI-assisted spaced-practice activity drafting (third iteration)

- Added teacher-only endpoint `POST /api/edu/classes/[id]/learning-plans/ai-draft`. It requires a verified school teacher or school administrator, checks the current organization/class membership, requires the student's trusted school identity and confirms that the selected textbook edition is bound to a published course for the class.
- The endpoint reads only selected active knowledge nodes and aggregated teacher-verified evidence (evidence count, score rate, incorrect count and latest evidence time). It does not send student names, upstream identity, membership IDs, raw answers or free-text student submissions to the model.
- Reuses the existing server-side `EDU_LLM_API_KEY`, `EDU_LLM_BASE_URL` and `EDU_LLM_MODEL` configuration. Credentials never enter browser code. The endpoint validates the model's structured JSON response and requires exactly one activity for each requested node.
- The teacher UI can generate a short activity for each recommended knowledge node, inspect and edit student-visible instructions and teacher-only guidance, and review assessment prompts, expected evidence and model review notes.
- Only after the teacher saves the learning plan are the edited student instructions written to the existing student-visible task note and teacher guidance/checking notes written to the private teacher note. The existing explicit publication workflow remains required before students can see tasks.
- The AI endpoint returns `persisted:false`: generation itself writes no database records, does not publish anything, does not grade students and does not create or verify learning evidence. AI output remains a draft and must be checked against the actual textbook and lesson context by the teacher.
- AI capability boundary: use a model for generating activity variants, explanations, teacher-facing summaries and draft question ideas. Keep identity verification, tenant/class authorization, textbook binding, objective scoring, review interval calculation, evidence status, taxonomy writes and publication decisions deterministic and server-controlled. Any subjective marking or misconception classification remains teacher-reviewed.
- Production readiness still requires the school to configure an approved model endpoint, review provider data-processing terms and retention settings, complete applicable China education/privacy compliance review, and test prompt/data minimization under the actual provider. No model credentials or student identifiers are stored in generated content.
- No build, TypeScript check, lint, unit test, live model call, database integration or browser end-to-end test was executed for this iteration.

## Teaching application workflow — class course assignment and publication UI

- The teacher workspace is presented as a teacher-led teaching application rather than an AI-first workbench. Course authoring, class organization, assessment, learning tasks and analytics remain the primary product workflows.
- `components/edu/ClassManagement.tsx` now loads the school-scoped course library and the selected class's assigned courses. Teachers and school administrators can assign an eligible school course to a class, inspect its review/publication state, and remove an unpublished assignment.
- The class panel exposes explicit publish/revoke controls. Publishing is offered only when the course status is already `published` (school-admin approved); the existing server endpoint independently rechecks verified teacher/admin identity, tenant, class authority, assignment, approval state and native-stage privacy. A browser button is not an authorization boundary.
- A published course cannot be removed from the class assignment UI until publication is revoked. Revoking publication calls the existing publication endpoint; removing an assignment calls the existing class-course endpoint.
- AI capabilities are now treated as optional extension points. The current server-side provider configuration and AI draft endpoints remain available behind their existing server-side authorization, but this application slice does not add new model calls, does not make AI mandatory for course/assessment/task workflows, and does not auto-publish generated content.
- This UI change uses existing migrations 001–006; it adds no schema migration. Apply the required migrations before use. No live database, build, typecheck, lint, browser or end-to-end test was executed in this GitHub-only editing session.

## Course review and class publication controls

- `GET /api/edu/courses` now returns the caller's school role and a server-computed `isOwnedByMe` flag per course. The ownership flag is presentation data only; the approval endpoint still independently derives and enforces the actor's verified membership and role.
- `components/edu/SchoolCourseLibrary.tsx` now exposes the existing lifecycle transitions: the owning teacher submits a draft for review; a school administrator approves or returns a pending course. The UI does not allow a teacher to approve their own course.
- `components/edu/ClassManagement.tsx` provides the next lifecycle step: assign an approved school course to a class and explicitly publish it to that class, or revoke publication. The server continues to enforce tenant, class membership, course ownership, approval and private native-stage invariants.
- Student access therefore requires all of the following: trusted student session, active school membership, active class membership, class-course assignment, approved course and explicit class publication. Assignment by itself does not grant access.
- These controls use existing migrations 001–006 and add no database schema. No live database or browser flow was exercised; role and tenant authorization remain server-enforced and must be verified in deployment tests before real-student rollout.

## Stage: teacher-managed classroom attendance

- Added migration `021_edu_attendance.sql` with tenant-scoped attendance sessions and per-student records. Each record stores the marking teacher membership, status, timestamp and optional note. Attendance marks are auditable and are not generated from browser presence, GPS, network status or AI inference.
- Added `GET/POST/PATCH /api/edu/classes/[id]/attendance`. Every request derives a verified teacher or school-admin membership from the server principal. Teachers must belong to the target class; school administrators can manage classes within their organization. All reads and writes are constrained by the actor's organization and target class.
- The roster includes only active students whose school identity provenance and issuer/subject/verification timestamp are valid. A mark operation independently verifies that the selected membership is still an active student in the same class with trusted identity. A browser-supplied membership ID is only a target selector, never proof of identity or authority.
- Teachers can create a dated attendance session, optionally associate a course already assigned to the class, record present/late/absent/leave for each roster member, and close a session. Closed sessions cannot be edited. Re-marking an open session updates the existing row rather than creating duplicates.
- Added `TeacherAttendancePanel` to class management with session history, per-student status controls and count summaries. No automated attendance detection or student-facing check-in was introduced.
- AI remains outside the attendance decision path. No AI provider call, student answer text, location or device telemetry is used.
- Deployment must apply migrations 001–021 in order. Migration 021 is additive. This session did not run a database migration, build, typecheck, lint, browser test or end-to-end test; production readiness is not asserted.


## Stage: teacher-controlled live classroom lifecycle (migration 022)

- Added `022_edu_live_classroom_sessions.sql` for tenant-scoped classroom sessions linked to a class, approved course and native OpenMAIC stage. Session lifecycle is `draft → live ↔ paused → ended`; the database prevents two simultaneously live/paused sessions for the same class/course and adds append-only `edu_live_classroom_events` for created/started/paused/resumed/ended actor audit.
- Added `GET/POST /api/edu/classes/[id]/classroom-sessions`. The server derives a verified teacher or school-admin membership, verifies class authority, and permits session creation only when the course is approved, assigned to the class and explicitly published to that class. Lifecycle transitions are server-side conditional updates; stale or invalid transitions return conflict.
- Added `TeacherLiveClassroomPanel` to class management. Teachers can create a classroom session, start, pause, resume and end it. Only courses already published to the selected class are offered.
- Added student read endpoint `GET /api/edu/classroom/[stageId]/live-session`. It reuses the existing Edu stage-access resolver and additionally checks the current trusted student identity and active class membership. It exposes only the session title/status/timestamps, never teacher controls or private course configuration.
- The student classroom viewer polls the status endpoint every five seconds and displays the current teacher-controlled state, including the ended state. If the student's access is revoked or the session is no longer visible, stale status is cleared. This is status synchronization only: it does not yet synchronize slide position or lock student navigation.
- Existing student course access rules remain unchanged: trusted school identity, active school/class membership, approved course, class assignment and explicit class publication are required. A stage ID or membership ID is not a credential.
- No AI model is involved in identity, authorization or classroom lifecycle decisions. No student presence, location or device telemetry is collected.
- Deployment must apply migrations 001–022 in order. This GitHub-only implementation was not run through a local build, TypeScript check, lint, unit/integration test, database migration or browser end-to-end test. Treat it as development code until those checks pass in a configured environment.


## Stage: self-paced OpenMAIC learning, pace permissions and learning records (migration 023)

- The student experience follows the prepared OpenMAIC course scene sequence, including native slide/quiz flows and interactive HTML/URL scenes rendered in a sandboxed iframe. It is not a synchronized live lecture: each learner moves at their own pace. Teacher lifecycle actions do not gate continued access to an already published course; students can reopen the course for another learning visit while publication and trusted school access remain valid. PBL runtime remains withheld from the student adapter because it currently depends on the owner-side stage store and agent/runtime capabilities; it requires a separate student-safe adapter before exposure.
- Added teacher-configurable course-session settings: `allow_forward_skip`, `allow_free_navigation`, and `require_quiz_completion`. Defaults preserve flexible self-paced learning. The student course directory and next/previous controls enforce these permissions in the client; quiz completion is additionally enforced server-side against a quiz submission linked to the current learning visit.
- Added `edu_student_course_learning_sessions`: every entry into a course creates a new visit, so first learning and later review sessions remain distinguishable. Reopening the published course starts a new visit rather than overwriting earlier records.
- Added `edu_student_scene_progress`: validated scene IDs and server-resolved scene titles, first/last entry times, visit count, accumulated foreground duration, and completion time. The browser sends periodic heartbeats; the server caps each interval at 45 seconds to avoid unbounded client-reported duration. This is an approximate active-view measure, not proof of attention.
- Quiz submissions now carry the current learning-session ID and are linked to that session. Existing server grading, teacher review, and verified knowledge-evidence pipeline remain the source of formal assessment results. Page views and time spent are process records only; they do not automatically create mastery evidence or alter knowledge-graph mastery.
- Added teacher endpoint `GET /api/edu/classes/[id]/classroom-analytics?courseId=...` for learning visits, page-level time/visits/completion, per-student page timelines, and objective-question attempt/correctness summaries. The existing class authorization and tenant boundaries are applied.
- Teacher class management now exposes pace controls and a teaching-record view. The student course remains available for repeated review after the teacher ends a classroom session, subject to the school's course publication and identity policy.
- Apply migrations 001–023 in order. The GitHub-only changes have not been run through local build, TypeScript, lint, unit/integration tests, database migration or browser end-to-end tests. The new telemetry is an estimate of visible foreground time and should be validated under real browser/device conditions before production use.


## Student learning history and review center (migration 023 reuse)

- `app/api/edu/student/learning-history/route.ts` returns only the authenticated student's own learning sessions, scoped by the server-resolved trusted school membership, active class membership, active class/course assignment and current explicit publication. No student or tenant identifier is accepted from the browser.
- `components/edu/StudentLearningHistory.tsx` presents repeatable course-learning sessions, completion state, page progress, foreground-time estimate and quiz-attempt count. Students can resume an unfinished session or start a fresh review session.
- `app/api/edu/classroom/[stageId]/learning-progress/route.ts` adds a server-validated `resume` action. It checks that the session belongs to the current trusted student, course stage and active published class context; it then selects the first unfinished scene from the owner-scoped course document.
- `components/edu/StudentClassroomViewer.tsx` resumes the existing session and restores its last unfinished scene. Starting from the course card or choosing “重新开始复习” still creates a new, separately auditable session.
- History currently reports quiz submission counts, not a consolidated course score. Objective/subjective grading remains in the existing quiz-attempt and teacher-review pipeline; no score or knowledge mastery is inferred from time-on-page or visit counts.
- No additional migration is introduced; this phase reuses migration 023. Apply migrations 001–023 in order before enabling this flow.
- No build, TypeScript, lint, automated tests, browser/E2E run or live database migration was executed during this GitHub-only implementation.


## Teacher learning archive filters and trusted student roster

- Extended `GET /api/edu/classes/[id]/classroom-analytics` with optional course, trusted student membership, teaching-session and start-date range filters. All analytics queries use the same server-built parameterized session predicate so the session list, page summaries, per-student page details and quiz statistics stay aligned.
- A requested student filter is independently checked against an active student membership in the target class, including trusted school identity provenance. The student selector roster is returned separately and contains only active, identity-verified students in the authorized class.
- Teacher classroom analytics UI now supports filtering the selected course's learning archive by student and date range. This allows teachers to review one learner's repeated learning visits and page-level progress without mixing other students' activity into the filtered results.
- Quiz statistics are joined back to the matching learning-session records before filters are applied; objective correctness remains based on server-scored objective results. Subjective responses without a teacher score remain ungraded and are not treated as incorrect.
- No new migration is required; this stage reuses migration 023. Page duration remains an approximate foreground-view measure and is not a measure of attention or mastery. Knowledge-graph mastery continues to depend only on teacher-verified learning evidence.
- This GitHub-only change has not been run through a local build, TypeScript check, lint, automated tests, database integration or browser end-to-end verification. Validate SQL against the deployed migration 023 schema and exercise teacher/class authorization in a configured test environment before rollout.


## Teacher student growth archive and knowledge-graph evidence trends

- Added `GET /api/edu/classes/learning-analytics/growth`. It requires a verified teacher/school-admin principal, verifies access to the active class, checks the selected student is an active member with trusted school identity provenance, and verifies the selected active textbook edition is bound to a published course for that class.
- The growth response combines the student's course-learning sessions (learning-process events) with item-level `teacher_verified` evidence (knowledge-performance events). Session events are scoped to the selected school, class and student; knowledge evidence is additionally scoped to the selected textbook edition.
- Added per-knowledge-node chronological evidence rows showing the teacher-confirmed correctness/score-rate observations and occurrence dates. The API does not calculate a synthetic mastery score, does not infer causality, and does not normalize assessment difficulty.
- Added `components/edu/StudentGrowthArchive.tsx` and integrated it into `StudentKnowledgeLearningPath`. Teachers can inspect course learning sessions, completed sessions, approximate foreground duration, the combined timeline and per-node evidence history while retaining existing error-confirmation and teacher-authored learning-plan workflows.
- The timeline intentionally distinguishes course process records from formal knowledge evidence. Course duration is an approximate foreground-visible estimate, not attention; absence of evidence is not evidence of non-mastery. Existing student task completion, student self-report and AI drafts do not become official knowledge evidence.
- No new migration is required; the feature reuses existing curriculum/evidence schema (migrations 011/013/014) and self-paced learning sessions (migration 023). AI calls are unchanged; this stage adds no model invocation.
- GitHub-only source edits have not been validated with local build, TypeScript, lint, automated tests, database integration or browser end-to-end testing. Validate the SQL against the configured database and test class/tenant authorization before rollout.
