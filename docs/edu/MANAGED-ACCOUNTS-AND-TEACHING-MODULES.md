# OpenMAIC Edu — managed accounts and integrated teaching modules

## Product decision

OpenMAIC Edu is a school-managed teaching platform. It does not provide public school registration, student self-registration, or student-created accounts. A school administrator (or an explicitly authorized central platform operator acting for the school) provisions every teacher and student account through the protected management console.

The six teaching capabilities below belong to one teacher-controlled course authoring workflow. They are not six disconnected products and they do not publish content automatically.

## 1. Managed account lifecycle

### Roles
- `platform_operator`: centrally operates tenant setup and authorized school administrator bootstrap; cannot browse school teaching content by default.
- `school_admin`: provisions, imports, disables and resets accounts for their own school; assigns school roles and class memberships.
- `teacher`: authors and reviews courses, manages their classes, assignments and learning activities.
- `student`: signs in to an account already provisioned by the school and accesses only explicitly published activities authorized for their class.

### Provisioning workflow
1. An authorized platform operator creates the school tenant and appoints its first school administrator through a protected deployment/bootstrap process.
2. The school administrator creates accounts individually or imports a roster file in the management console. There is no public registration endpoint or registration page.
3. The server creates or links the account in the configured trusted authentication provider, then binds the provider's immutable issuer + subject to the school's Edu membership. The browser never chooses or asserts the trusted subject.
4. For the default managed-password workflow, the school administrator provisions a username and an initial temporary password through the configured trusted authentication provider. The initial password is delivered only through an approved school channel, is never displayed again in management lists, and must be changed at the first successful login. If the selected provider uses invitation/activation links instead, that provider-managed flow may replace the temporary-password delivery without changing the authorization rules.
5. A school administrator may initiate a password reset only for accounts in their own school. A platform operator may perform cross-school resets only under an explicitly authorized operational workflow. Reset generates a one-time temporary credential or provider-managed reset challenge; it never reveals the existing password, stores plaintext credentials in Edu, or returns reusable secrets in ordinary API responses. The next login must require the user to set a new password. Reset invalidates existing sessions/refresh tokens where the provider supports revocation; otherwise the limitation must be documented and the account temporarily blocked until re-authentication.
6. First login requires credential rotation / activation. Administrators can disable accounts and revoke sessions. Re-enabling an account does not restore class or course authorization automatically. Bulk import is idempotent on the school's stable roster key and provider identity; duplicate or ambiguous matches are rejected for administrator resolution. Import results reveal only the minimum necessary personal data.

### Authentication and authorization invariants
- The login provider validates credentials and issues a server-verifiable session. Edu derives the student identity from the authenticated server principal, not from request JSON, query parameters, URL path IDs, local storage or hidden form fields.
- `studentId`, `membershipId`, `organizationId` and `classId` supplied by a browser are never authentication evidence. A membership ID may be used only as an untrusted lookup selector after the caller's authority has already been established.
- Every student request checks: verified principal; exactly one active school membership; trusted issuer/subject mapping; active account; active class membership; active class-course assignment; explicit publication state; and private stage ownership.
- Admin account APIs are tenant-scoped and require an active `school_admin` principal. A teacher cannot create accounts or elevate roles. No unauthenticated bootstrap route is exposed after initial deployment.
- All account creation, import, reset, disable, role changes and class assignment operations write an audit event. Password-reset audit events include actor, target account, tenant, timestamp, outcome and provider reference, but never temporary passwords, reset tokens, hashes or other secrets.
- The current upstream repository deliberately leaves host authentication methods to deployment integration (`lib/server/identity/host/README.md`). Therefore a local-password implementation must not be improvised inside a browser-facing Edu route. The concrete provider must be configured before enabling account login or provisioning.

## 2. Integrated course authoring workspace

The teacher's course workspace contains a single course outline and a set of attachable teaching modules. Each module is attached to a lesson section, has an explicit sequence and duration, and can be edited independently. The teacher remains the instructional decision-maker.

### Module A — AI-assisted interactive courseware
- Input: teacher subject, grade, objectives, lesson plan, constraints and selected section.
- Output: editable slide/scene draft, teacher prompts, student interaction moments, formative checks and teacher notes.
- AI suggestions are visibly marked as drafts. Teacher review is required before a module can be included in a reviewed course version.
- Preserve the teacher's learning objectives and lesson sequence. No AI-generated content is auto-published.

### Module B — exercise-document assessment
- Teacher uploads or selects a question document (for example DOCX/PDF; supported formats must be confirmed against the existing material pipeline before UI enablement).
- Extract question text and structure on the server; show extraction preview and let the teacher correct question type, options, answer key, score and explanation.
- Build a quiz/assessment module with configurable question order, time limit, attempts, scoring and feedback policy.
- Do not infer an answer key when the source does not provide one. Mark uncertain OCR or parsing for teacher confirmation.
- Student submissions are stored in the school's tenant and are not sent to an LLM with identifying student information.

### Module C — teacher PPT optimization
- Teacher uploads an existing PPT/PPTX.
- Preserve the teacher's original instructional intent and core knowledge. Provide a before/after review, slide-level suggestions and a reversible revised copy.
- Optimization may improve hierarchy, readability, pacing, interaction prompts, examples and visual consistency. It must not silently rewrite factual content or replace teacher-authored material.
- Teacher chooses which suggestions to accept; the source file remains unchanged.

### Module D — spaced-practice design
- Teacher chooses knowledge points, target class, practice interval and total practice cycle.
- Generate a teacher-editable schedule of retrieval-practice activities (for example initial practice, later recall and cumulative review); schedule is configurable rather than hard-coded to one universal interval.
- The system records mastery evidence and due activities at the student/course level only after the relevant student authorization and publication gates are implemented.
- Avoid high-stakes automated student labeling. Show evidence and progress to teachers as decision support.

### Module E — group discussion
- Teacher configures a discussion question, learning goal, grouping method, group size, timebox, roles, output format and teacher facilitation prompts.
- Students see only their authorized group's activity. Teacher can monitor group progress and intervene.
- Group membership and submissions are tenant-scoped. Do not expose student personal data to other groups.

### Module F — embedded video
- Teacher adds an approved video source or uploads a school-authorized media asset.
- Configure placement, playback controls, captions/transcript where available, start/end segments and teacher pause-and-discuss prompts.
- External embeds must use an allowlist and safe embedding policy. Do not allow arbitrary iframe/script HTML.
- Playback does not imply public course publication; access follows the same school/class/course authorization.

## 3. Course and publication lifecycle

Use explicit states:
- `draft`: editable teacher work; no student access.
- `teacher_review`: modules assembled; teacher checks content and source attribution.
- `approved`: teacher confirms a version; still not visible to students.
- `published`: explicitly assigned and published to selected class(es), with a publication record and effective time.
- `archived`: no new student entry; historical evidence retained according to school retention policy.

A class-course assignment alone is not publication. A native OpenMAIC `stageId` alone is never a student access token. Every classroom read, scene fetch, media request, quiz start and submission must pass the Edu authorization service.

## 4. Data separation and privacy

- All courses, PPT source/revisions, assessment documents, question banks, spaced-practice plans, discussion groups, video metadata, student submissions and learning records are school-private tenant data.
- Do not register Edu courses in OpenMAIC's public course library. Do not call the native publish endpoint for Edu courses.
- Reuse the native renderer, generation pipeline and interaction primitives only behind a server-side Edu adapter. A private stage ID is an internal reference, not a share link or access credential.
- Do not expose Edu documents through public share, public search, anonymous classroom routes or public export endpoints.
- Do not send names, student numbers, email addresses, identity subjects or identifiable learning records to AI providers. Use minimized, de-identified content where AI assistance is necessary.
- Cross-school access must be denied at the service and storage boundaries, not merely hidden in UI lists.

## 5. Delivery order and acceptance gates

1. **Security audit before learner access**: trace every native stage/document read, classroom route, manifest/scene route, media path, export, public-share and publish path. Add an Edu-private guard and tests for owner mismatch, tenant mismatch and anonymous/public access. The existing owner-scoped document store check on course linking is not sufficient evidence that every native classroom route is private.
2. **Admin account provisioning**: choose and configure the school's trusted authentication provider; implement protected administrator APIs and management UI; verify disable/revoke/reset and audit behavior. No student login or student access until this is complete.
3. **Unified module data model and authoring UI**: persist module type, source references, ordering, configuration and teacher-review state in tenant-scoped course versions.
4. **Course modules, in order**: interactive AI courseware; exercise document assessment; PPT optimization; spaced practice; group discussion; embedded video. Keep each feature behind a capability flag until its source processing, authorization and tests are complete.
5. **Publication and student runtime**: only after steps 1–4, implement explicit per-class publication, student session authorization, activity runtime, submissions and teacher analytics.

### Definition of done
- No public student registration route exists.
- A student cannot enter a classroom by changing a student ID, membership ID, class ID or stage ID in the browser.
- An administrator can provision, deactivate and reset an account without seeing plaintext passwords.
- Each module can be edited and reviewed by a teacher; no module is automatically published.
- A course assigned to one class is invisible to students until explicitly published to that class.
- Cross-tenant and anonymous access tests fail closed for every classroom read/write path.
- The public OpenMAIC course library and public share/export paths contain no Edu course or student data.
