# Evidence stream progress

## Done

1. **No URL without proof.** `verifyApplication` publishes no URL under any profile; a reachable address is diagnostic text.
   A web service never passes on zero HTTPS checks: the step is `unknown` and the evidence names the unverified service.

2. **`readServing` for ECS.** Service, primary deployment, every running task and their image digests, read twice around the
   tasks. Partial rollouts, mixed task definitions, missing digests, denied access and persistent throttling stay `unknown`;
   a circuit breaker rollback ends as a digest mismatch and fails the release. A verified release now keeps its task
   definition, configuration digest and secret version ids in `readback.effective`.

## In progress

3. HTTPS proof chained to provider evidence.
