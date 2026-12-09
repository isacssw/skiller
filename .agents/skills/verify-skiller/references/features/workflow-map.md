# Workflow map

## Sub-features

- Workflow picker: playbooks that run other playbooks (bald-mode's bug-fix first, the first workflow), then each skill's whole map. Opens on bug-fix; ⌘K opens a skill's map.
- Summary: for a playbook, the entry, the stages in order (bug-fix → opening-a-pr → babysit), skills, docs and missing files; for a skill's map, skills, docs, connections and missing files.
- Score strip: "No deep check runs yet" until one runs. **Deep check** opens its studio on the workflow ([evals.md](evals.md)).
- Map: a playbook workflow has columns Entry, Stages (in the order they run), Called skills, Docs; a skill's map has the entry, its docs, called skills and prefix groups. Edges are styled by how the reference is written. A reference to a file that is not on disk stays on the map, marked MISSING.
- Find (button or ⌘F): dims what doesn't match, counts matches, Enter selects the first, Escape closes. Focus: one hop around the selected node. Fit: the whole map in the window.
- List: the same nodes as sections, Entry → playbooks (in order) → skills → docs, with MISSING and call counts.
- Detail: a node shows "Called from" and "Calls", each labelled "from the files", with how it's written, the section, `file:line` and the line. An edge (click it, or `Call detail →` in a node's detail) shows every line that makes that call.
- Keyboard: one Tab stop in the map or List; arrows move (up and down in a column, left and right across columns), Enter selects, Escape clears; focus is always visible (a ring on map nodes, an outline elsewhere).

## How to get to it (user POV)

Skills › bald-mode › **Map** tab › **Open the map**, then pick bug-fix in the Map picker (it lists only playbooks, built workflows and skills that call others). Click a node or an edge to see when and how it's called.

## Driving it with control-skiller

`journeys/workflows.mjs` (bug-fix, with the keyboard-only pass) and `journeys/workflow-map.mjs` (the whole router map) on the fixture; `journeys/real-home.mjs` with `VERIFY_REAL_HOME=1` checks the real bug-fix chain read-only. Nodes are `[data-node="skill:<name>"]` and `[data-node="doc:bald-mode/<path>"]`, edges `[data-edge="<from>><to>"]`, List rows `[data-row="<id>"]`.

## Gotchas

- Edges overlap; to click one, select one of its ends first (its edges draw on top), then hit-test a point on the path (`workflows.mjs` does this).
- The real bald-mode map is wider than the window beside the aside; Playwright scrolls a node into view before clicking it.
- Labels in a prefix column drop the prefix (`principle-laziness-protocol` shows as `laziness-protocol`); the `<title>` and aria label keep the full name.
- Called skills and docs in a playbook workflow are leaves: their own references are not followed, so the map stays that workflow.
