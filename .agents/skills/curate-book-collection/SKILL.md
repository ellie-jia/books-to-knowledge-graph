---
name: curate-book-collection
description: Curate or recurate 1–N supported book/document files into source-backed ChapterDigests, auditable selected Book Maps, cross-book relations, Canvas/MethodChain views, evidence guides, Web data, and a Collection Skill through the repository's resumable direct-build workflow. Use when a books-to-knowledge-graph run is awaiting action, or when the user asks in natural language to build, update, fold in, semantically recurate, activate, or open a book Collection from supported book/document files or folders.
---

# Curate Book Collection

This Skill is the single generic orchestrator for building and recurating Collections from
supported book/document files. It does not contain a model SDK, Parser implementation, Compiler
implementation, or a separate post-build activation command.

## Entry branches

Treat a bare request such as "make the books in this folder a Collection" as a complete user entry;
do not require the user to know Skill paths, identity reuse, or workflow commands. Resolve
the folder to an absolute path and inspect existing Collection ownership before starting a run. If
the books could update an existing Collection but the user did not say whether to update or create,
show the matching Collection and ask which intent they mean, then **end the current turn**.

When scanning reports a file the current Parser cannot ingest — `ocr_required`,
`layout_profile_required`, or `external_converter_required` — explain to the user why that specific
file cannot enter this run right now. Never install a dependency, invoke an external converter, or
drop the file from the run on your own initiative; a blocked file stays in the pending set until the
user decides to exclude it and proceed with the rest, or to address it outside this workflow.

For a new Collection, propose a user-facing Collection name and a kebab-case Skill name. Show both,
state that the route slug will use the Skill name, and **end the current turn**. Do not call `build`
or silently pass an inferred `--skill-name` until a later user message explicitly accepts or changes
the proposal. A changed proposal requires another naming turn. For an update, keep the existing
Collection and Skill identity unless the user explicitly requests a rename. Do not ask about Parser
versions, identity reuse, curation budgets, or other technical defaults. Exact-source reuse and
incompatible rebuild behavior are automatic workflow decisions.

When a tracked book's complete source hash changes, default to parsing it again and generating a
new Book Knowledge baseline. Use update's repeated `--keep-previous <BOOK_KEY>` only when the user
explicitly asks to keep that book's prior parsing and nodes. An optional `--focus <TEXT>` may add a
learning emphasis to Collection synthesis; it never narrows or invalidates the reusable whole-book
baseline.

There is one fixed curation budget (see `references/profiles.md`) — never ask the user to choose one,
and never present it as a setting. `parserProfile` is a separate, deterministic identity fixed by each
book's own format and the code that parsed it; it is never a user choice and never changes based on
anything about curation.

After the target and, for a new Collection, its name are confirmed, invoke the documented high-level
`build` or `update` command. When the structured status is `awaiting_generation_review`, call
`present-confirmation`, show the user the exact `candidateBooks`, the selected `skillOutputPath`
and every other entry in `skillDestinationChoices`, then **end the current turn**.
A folder request is never approval. Call an approve action only while processing a later user message,
and pass that message's answer as the destination and configuration choice.

After a later answer requests a change, call `revise-confirmation`, then present the new revision
with `present-confirmation` and **end the current turn** again. Approval is valid only for the exact
presentation revision and destination shown in that later turn.

Follow only the structured JSON fields `status`, `nextAction`, `runId`, `requestPath`, and
`targetRouteKey`. New semantic builds enter `awaiting_book_knowledge`; never redirect them into
the legacy six-stage curation path.

When `nextAction` is `generate_book_knowledge`, run `learning-curation prepare-books` with the
actual provider and model identity of this Agent runtime. Read every returned hash-bound request,
read only its referenced immutable Book Package, and write exactly the declared `candidatePath`
according to `references/book-knowledge.md`. Then call `learning-curation complete-book` for that
book. Repeat from the freshly inspected run; cache hits may advance without any Agent-authored
candidate.

When `nextAction` is `generate_collection_synthesis`, read the hash-bound request and every pinned
Book Knowledge object, write exactly its `candidatePath` according to
`references/learning-synthesis.md`, and call `learning-curation complete-synthesis`. Compiler owns
fallback coverage, validation, sealing, the Plan B ledger, and atomic activation. Never edit a
request, semantic-library object, ledger, build, `current.json`, `dist`, or installed Skill.

For a pending run, inspect the run first. Verify the required confirmation and consent decisions,
then read only the reference for the current stage. Prepare one stage, edit only its declared
candidate outputs, validate it, and repeat until the stage plan is complete. Never parse the
human-readable summary to choose the next action.

## Legacy staged curation

The following protocol applies only when an older run explicitly returns `awaiting_curation` /
`edit_curation`. It is not the generation path for a new Plan B build.

The canonical stages are `chapter-digests`, `book-maps`, `connections`, `presentations`, `guides`,
and `quality-review`. Use the machine-readable contract and budget references in this directory.
Do not create a Book Map node, relation, view, guide, or source identity without a confirmed source
reference. Every Digest semantic unit receives exactly one private promotion assessment.
The `connections` stage consumes Compiler-derived theme documents and connection candidates across
the complete Collection book closure, then writes one disposition for every candidate and relevant
prior relation. In `retrieval` mode, put any additional cross-book theme pairs in the same Agent
artifact's `agentSupplementThemePairs` field and address each additional pair's disposition with
`supplementThemeRefs`; the Compiler, not the Agent, derives its candidate key. Never submit
supplements in `exhaustive` mode. The Compiler validates and merges
those pairs before sealing `connection-disposition-receipt.json`; an update's
`affectedBookKeys` is only the writable subset and never narrows the Collection connection closure.

The Skill may write only allowlisted candidate and private work paths returned by `prepare-stage`.
It never writes authority, `anchors.lock.json`, `identity.lock.json`, `curation.lock.json`, Parser
outputs, or activation targets directly. It stops on stale requests, path escapes, validation
failure, missing consent, ambiguous identity, blocked or cancelled runs, and required user choices.

After `complete`, return to the high-level resume loop. Direct activation happens automatically
inside `build`/`update`/`complete` themselves — there is no later promotion step to call. When the
terminal response is `completed`, request the declarative `open_collection` action; only then
consume its effective route and `buildId`. Opening the Collection page does not authorize
recuration, transfer source text, or expose private reasoning. The host serves the explicit
workspace and verifies `/data/index.json` before navigation.

The stable build is sealed at
`compiled/collections/<collectionId>/builds/<buildId>/`; the active route is selected by
`collections/<routeKey>/current.json`. Treat root `dist/`, `local-sources/`, and installed Skill
directories as activation mirrors, never as authority. Only the explicit legacy-seed importer may
read old workspace-global `curation/**` or `compiled/books/**` trees.
