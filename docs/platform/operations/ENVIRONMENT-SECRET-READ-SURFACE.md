# Environment secret read surface

This is a **read-only, standalone presentation** for one authorized service/key in one selected environment. This work does not mount in the current Variables pane, move a credential, or enable releases.

| Fact available from an exact current read | What a person can conclude |
| --- | --- |
| No environment enrollment | No value is on file for this environment. They must enter the intended value separately through an authorized enrollment flow; nothing is copied. |
| A project-shared reference is declared | The project draft names the separate project-scoped source. This does not confirm it holds bytes and is never evidence of a value in the selected environment. |
| An active environment source is observed | Zenith has an enrolled source for this scope. If shown, the numbered change is a record generation, not a provider or runtime secret version. A new or rotated source version is not evidence of delivery, revocation of the old provider credential, or a change in running services. |
| A retirement for this scope is recorded | The scoped source is retired in Zenith. Its older value was not restored or replaced with a project or sibling value. |
| Read is denied, stale, loading, missing identity, or otherwise unconfirmed | Show no private key, version or previous environment's metadata. Do not call the source absent. |

Before mounting in Variables, the route must re-check the current actor and exact workspace/project/environment/service/key on every read. Discard old results while selectors, permissions or principal change. The containing signed pane must identify the selected service and environment; never invent a friendly destination label from an opaque ID. The neutral server-rendered card is not a filter for serialized application/Flight props: acquire only the finite metadata DTO in a private, no-store client read after authorization, never preload a vault row, and increment the local epoch on every actor/selection/authority transition (even A → B → A). Mark an explicit new authorization boundary for any later value entry, rotation, retirement or delivery; show the exact environment before entry. Do not copy from project settings, echo a secret, include it in React state/logs/URLs, or feed this card's status into a deployment decision. Current provider versions, runtime consumption and live connectivity need **independent** evidence.
