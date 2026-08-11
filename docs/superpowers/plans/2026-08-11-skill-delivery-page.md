# Skill delivery page

## Goal

Turn the Collection Skill route from a raw file browser into a delivery-oriented page while preserving the existing manifest-whitelisted, read-only source viewer.

## Steps

- Parse and remove SKILL.md YAML frontmatter before Markdown rendering, and expose the name and description as formal page metadata.
- Load the entry file with the manifest so the delivery header is available regardless of which source file is selected.
- Add localized delivery actions, capability cards from `moduleKeys`, and a copyable local installation command.
- Move the existing file browser into a collapsed source section and use readable chapter labels in the tree.
- Add focused tests for frontmatter stripping and chapter labels.

## Validation

Tests will be added but not run unless explicitly requested.
