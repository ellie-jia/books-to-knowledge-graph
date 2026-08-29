---
name: curate-book-collection
description: Curate or recurate 1–N supported book/document files into source-backed ChapterDigests, auditable selected Book Maps, cross-book relations, Canvas/MethodChain views, evidence guides, Web data, and a Collection Skill through the repository's resumable direct-build workflow. Use when a books-to-knowledge-graph run is awaiting action, or when the user asks in natural language to build, update, fold in, change profile, semantically recurate, activate, or open a book Collection from supported book/document files or folders.
---

# Curate Book Collection

This Skill is the single generic orchestrator for building and recurating Collections from
supported book/document files. It does not contain a model SDK, Parser implementation, Compiler
implementation, or a separate post-build activation command.

## Entry branches

Treat a bare request such as "make the books in this folder a Collection" as a complete user entry;
do not require the user to know profiles, Skill paths, identity reuse, or workflow commands. Resolve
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
Collection and Skill identity unless the user explicitly requests a rename. Use `standard` when the
user does not request a profile; do not ask about Parser versions, identity reuse, or other technical
defaults. Exact-source reuse and incompatible rebuild behavior are automatic workflow decisions.

Never conflate `curationProfile` with `parserProfile`, even in a shortened "profile" reference to the
user. `curationProfile` (`quick`/`standard`/`deep`) is the only thing a `depth` choice affects — it
sizes the semantic curation budget. `parserProfile` is a deterministic identity fixed by each book's
own format and the code that parsed it; it is never a user choice, and it never changes because the
user picked a deeper curation profile. A user asking for `deep` on a PDF does not switch, upgrade, or
otherwise touch the PDF Parser backend.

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
`targetRouteKey` until the workflow pauses or reaches `awaiting_curation`.

For a pending run, inspect the run first. Verify the required confirmation and consent decisions,
then read only the reference for the current stage. Prepare one stage, edit only its declared
candidate outputs, validate it, and repeat until the stage plan is complete. Never parse the
human-readable summary to choose the next action.

## Staged curation

The canonical stages are `chapter-digests`, `book-maps`, `connections`, `presentations`, `guides`,
and `quality-review`. Use the machine-readable contract and profile references in this directory.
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
