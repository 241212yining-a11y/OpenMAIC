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

The education schema is additive and is not yet applied to any database. No new teacher route should be exposed until the server-side identity adapter and tenant-scoped persistence layer are implemented and tested. A UI-only role check is never sufficient authorization.
