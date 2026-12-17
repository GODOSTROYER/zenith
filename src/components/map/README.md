# Project canvas

The project home is the live service graph, not a fixed design screenshot.
`graph-model.ts` derives nodes, bindings, health and proposed changes from
the working manifest, deployed revision and environment. Public routes belonging
to one service are folded into its card; the underlying data remains available.
Ghost nodes and removed binding endpoints come from the deployed revision.

`layout.ts` calculates left-to-right service columns on desktop and a
top-to-bottom stack on phones. `service-node-card.tsx`, `nodes.tsx` and
`edges.tsx` render the graph; `system-map.tsx` connects them to React Flow.
Node activation opens `?panel=service&service=…`; binding activation opens
`?panel=connection&binding=…`. The canvas panel host keeps the environment,
history navigation and focus restoration consistent. A node's context menu
offers inspection and plan-first actions. Connecting or removing infrastructure
never bypasses the existing preview and confirmation path.

Find service is in the project header. The view tools, Gimbal and simulation
are available on desktop and in the phone dock. Auto layout restores all
node layers and fits the graph. Undo/Redo restore recent pan, zoom and layer
choices for this canvas only; they do not undo configuration or deployments.
Arrows navigate actual nodes, Enter opens a node, F finds a service and / opens
Gimbal. The command palette retains the import and blueprint flows.
