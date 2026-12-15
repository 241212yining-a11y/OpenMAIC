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

## Managed account implementation

A first-party school-managed provider has now been added as an adapter to the existing OpenMAIC `OwnerAuthMethod` seam (not as a second identity resolver). It is opt-in via `EDU_MANAGED_AUTH_ENABLED=true`, and requires migrations 001–005 plus server-only `EDU_AUTH_PEPPER` (at least 32 characters). Login uses school code + username + password; session tokens are opaque, stored only as SHA-256 hashes, expire after eight hours and are checked against active account, membership and organization state on each request. The initial password is forced to rotate before other authenticated APIs are allowed.

School-admin APIs now create teacher/student accounts, reset passwords and disable/enable accounts within the administrator's own organization. New temporary passwords are returned once to the authorized admin with `Cache-Control: no-store`; passwords are scrypt-hashed and never written to audit metadata. Reset revokes sessions; disable revokes sessions and removes class memberships. Re-enabling does not restore class membership.

The one-time bootstrap script (`pnpm edu:bootstrap-admin`), school account management UI (`/edu/admin/accounts`), login page (`/edu/login`) and first-login password-change page have now been added. Unit tests were added for password/session primitives but have not been run. Login abuse controls are still basic per-account lockout (five failed attempts, fifteen-minute lock); IP-level throttling, comprehensive automated route tests and a full native route inventory remain outstanding. Do not enable the feature flag in production until migrations, pepper, bootstrap, build and end-to-end verification are complete. Do not enable student classroom access.

## Verification status

- Source files were inspected on the `openmaic-edu` branch.
- The code changes above were committed to that branch.
- No automated tests, typecheck, build, live database migration, or live request/security test was run in this GitHub-only session.


## Follow-up implementation — explicit class publication and student read adapter

The next security slice adds an explicit publication lifecycle without opening the generic native classroom routes:

1. Migration `006_edu_class_publication.sql` adds `edu_class_course_publications`. A class/course assignment alone remains insufficient; publication is a separate row and is removed when the course is unpublished from that class.
2. `POST /api/edu/courses/[id]/approval` allows the owning teacher to submit a draft for review. Only a school administrator can approve a course (moving `review` to `published`) or return it to draft.
3. `POST|DELETE /api/edu/classes/[id]/courses/[courseId]/publication` lets a class teacher or school administrator publish/revoke an already-approved course for one class. A teacher can only publish their own course.
4. `GET /api/edu/student/courses` lists only courses with an active class membership, assignment, explicit publication, active class, and approved course state. Student identity is resolved from the verified host principal and trusted membership mapping.
5. `GET /api/edu/classroom/[stageId]` is a dedicated server adapter. It checks the trusted student, class membership, publication row, approved course, active tenant, private native stage metadata and server-resolved native owner before loading the document through the owner's native document store. The stage id is not a bearer token.
6. `/api/classroom-media/[classroomId]/...` now checks Edu-linked stages against the same server-side publication/access resolver before streaming media. Non-Edu legacy media keeps its existing path; Edu-linked media fails closed when the resolver cannot authorize it. The owner teacher can still preview their own private course media.

The publication foreign key is backed by a unique tenant/class/course index added in migration 006. Do not skip migration 006.

## Student read-only experience implementation

The first student-facing read-only slice is now present on `openmaic-edu`:

1. `/edu/student` loads the verified student profile and only the course rows returned by `GET /api/edu/student/courses`. Multiple class publications of the same course are grouped in the display; the destination remains an Edu route.
2. `/edu/student/classroom/[stageId]` is a separate student reader. It calls only `GET /api/edu/classroom/[stageId]`, provides scene navigation and a progress indicator, and never redirects to the native `/classroom/[stageId]` shell.
3. The student document adapter returns slide canvas data and a reduced quiz shape. It strips playback actions and quiz answer keys, teacher analyses, grading hints and points; interactive/PBL payloads are withheld until their own student-safe contracts exist.
4. Slide asset references are resolved through the existing media lease hook in the context of the current stage. Reads through `/api/persistence/assets/*` now add an Edu student gate: the asset must be referenced by an Edu-linked stage for which the request principal is either the verified owning teacher or a student with active membership and an explicit publication. The existing owner-asset store continues to enforce asset ownership/committed-reference rules after this additional gate.
5. Edu student classroom media responses are marked `private, no-store`, including byte-range responses. The generic OpenMAIC owner-scoped classroom remains separate.

This is a controlled teaching surface: slide playback is read-only, while quiz scenes have a separate server-authoritative submission endpoint and objective grading. Attendance, discussion writes, group membership, interval-practice scheduling, cross-session learning progress and manual teacher grading/feedback are not yet implemented. The page does not expose PBL/interactive runtime state.

## Remaining gates

- This is not yet a complete student classroom runtime. The native `/classroom/[id]` shell and generic `/api/stages/*` routes remain owner-scoped and are not the student UI/API. Student clients must use the Edu adapter; do not link students to the native classroom URL.
- The Edu document adapter remains read-only for slides and non-quiz scenes. Quiz submissions and a teacher results view are implemented separately; discussion messages, group membership, interval practice, cross-session learning progress, manual teacher grading/feedback and richer analytics still need tenant-aware routes and data models.
- Review all other native content-bearing surfaces (including imports, attachments, audio, generated assets and export providers) before enabling the learner runtime. Video export job endpoints are owner-bound, but the broader export pipeline has not been penetration-tested for Edu documents.
- Add route/integration tests for anonymous callers, foreign tenant, foreign class, unassigned class, unpublished class-course pair, unapproved course, revoked publication, revoked membership, disabled account, duplicate native-stage links and direct media URL access.
- Migration 006 has not been executed against a live database. No tests, typecheck or build are claimed as passing.


## Student read-only verification gates

- The student UI, quiz submission path and teacher results view have been committed to the development branch, but are not declared production-ready. Do not expose them to real students until migrations 001–006 are applied, typecheck/build and route/integration tests pass, and a school identity provider has been configured and verified.
- Add automated tests proving that direct `/api/persistence/assets/{id}/content` reads fail after class publication or membership is revoked, including HEAD and indirect/signed-byte egress; also test the allowed case for a currently published class.
- Test answer-key stripping at the API boundary with real slide and quiz fixtures. The client-only rendering is not a security boundary; the server serializer is.
- Verify generated image/audio/video asset refs resolve correctly for a trusted student in a published class, and fail after publication revocation. Verify `Cache-Control: private, no-store` on the Edu document, student media, and asset responses.
- No live database migration, automated test, typecheck, build, or end-to-end request was executed during this GitHub-only implementation session. No CI workflow run or status is available for the latest branch head.

## Student quiz submissions and teacher results

- Migration `007_edu_student_quiz_attempts.sql` stores school-scoped submissions with server-derived student membership, course/class linkage, idempotent attempt IDs, objective grading summary and a teacher-review flag. Apply it after migrations 001–006.
- `POST /api/edu/classroom/[stageId]/quiz-attempts` resolves the student from the verified request principal, rechecks the active class publication, loads the teacher-owned quiz document server-side, validates submitted question IDs and grades objective questions on the server. It never accepts a client-supplied student or organization ID.
- `GET /api/edu/courses/[id]/quiz-results` is restricted to the course-owning teacher, a teacher currently assigned to one of the course's classes, or a school administrator in the same tenant. It returns submitted answers and score/review status, but no answer keys; the native stage must still match its recorded owner and remain private.
- `components/edu/StudentClassroomViewer.tsx` provides student answer inputs and submission feedback. `components/edu/SchoolCourseLibrary.tsx` adds a teacher-side result view with class, student display name, scene, score, submission time and per-question answer detail. Short answers remain teacher-review items; the current view does not yet support entering a teacher grade or feedback.
- The quiz route and UI have been committed, but migration 007, build, automated route tests, and an end-to-end school identity test have not been run. Do not enable real-student quiz submissions until those checks pass.

- The teacher quiz-results API scopes full-course visibility to the course owner or school administrator. A different class teacher can only read attempts for classes where their current teacher membership is recorded.


## Additional student-data redactions and media behavior

- The student document serializer removes the slide `script` (speaker notes) field before the response is sent. Quiz answer keys and scoring fields are also omitted from the student serializer.
- `/api/persistence/assets/*` rechecks each asset's Edu stage references. For authorized Edu-linked assets, `resolveIndirect` is deliberately disabled so the request is served directly with the storage handler's `private, no-store` response rather than producing an independent signed bearer URL. Non-Edu legacy assets retain the original OpenMAIC behavior.
- Teacher quiz results now distinguish full-course and class-scoped visibility: the course owner and school administrator can inspect all attempts; another teacher only sees attempts for classes where their current teacher membership exists.