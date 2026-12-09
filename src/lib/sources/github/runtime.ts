/** Default C3 access: workspace authority is checked even without App configuration. */
import { platformDb } from "@/lib/controlplane/db/open";
import type { Sql } from "@/lib/controlplane/types";
import { createGithubApp, githubAppConfig } from "./app";
import { createGithubSourceStore } from "./store";
import { GithubSourceError, githubFailure, repository, type GithubAccessScope } from "./types";
import { githubApiHeaders, githubResponseFailure, withPublicGithubCredential } from "./public-api";
import { defaultGithubResolutionCache, type GithubResolutionCache } from "./resolution-cache";
import { withGithubRetry, type GithubRetryOptions } from "./retry";

export function createGithubAccess(deps: { db: () => Promise<Sql>; fetchImpl?: typeof fetch; env?: Readonly<Record<string, string | undefined>> }) {
  return async function withGithubAccess<T>(input: GithubAccessScope, fn: (token?: string) => Promise<T>): Promise<T> {
    if (!input.workspaceId) { if (input.accessKind === "installed") throw new GithubSourceError("refused"); return fn(); }
    const requested = repository(input.owner, input.repo);
    try {
      const store = createGithubSourceStore(await deps.db());
      const binding = await store.getBinding(input.workspaceId, requested);
      if (input.accessKind === "installed" && !binding || input.accessKind === "public" && binding) throw new GithubSourceError("refused");
      if (!binding) return await fn();
      const config = githubAppConfig(deps.env);
      if (!config || binding.appId !== config.appId || binding.owner !== requested.owner || binding.repo !== requested.repo) throw new GithubSourceError("refused");
      return await createGithubApp(config, { fetchImpl: deps.fetchImpl }).withRepositoryAccess(binding, async (token) => {
        // Token acquisition can race a browser revocation or a replacement binding.
        await store.assertCurrent(binding);
        return fn(token);
      }, input.signal);
    } catch { throw new GithubSourceError("unavailable"); }
  };
}
export const defaultGithubAccess = createGithubAccess({ db: platformDb });

/**
 * Immutable source reads: fixed REST endpoints, bounded data, no provider URLs.
 *
 * Public (unbound) reads go to api.github.com with the App's client credential when it is
 * configured (anonymous otherwise). Idempotent GETs are retried on 5xx/429/rate-limit 403.
 * Repository metadata and ref resolution are memoized in a bounded cache that never replaces
 * the database binding/state checks in `current()` or the identity checks below.
 */
export interface GithubImmutableSourceDeps {
  db: () => Promise<Sql>;
  fetchImpl?: typeof fetch;
  env?: Readonly<Record<string,string|undefined>>;
  /** Metadata memo. Defaults to the process-wide cache for the real transport only; `null` disables it. */
  cache?: GithubResolutionCache | null;
  retry?: GithubRetryOptions;
}
export function createGithubImmutableSourceAccess(deps: GithubImmutableSourceDeps) {
  const cache = deps.cache !== undefined ? deps.cache : deps.fetchImpl ? null : defaultGithubResolutionCache;
  return async <T>(input: import("./types").GithubImmutableSourceRequest, read: (source: import("./types").GithubImmutableSource, token?: string, signal?: AbortSignal) => Promise<T>): Promise<T> => {
    const location=repository(input.owner,input.repo);
    if(!input.workspaceId || !/^[A-Za-z0-9_.:-]{1,200}$/.test(input.workspaceId) || typeof input.ref!=="string" || input.ref.length>250
      || !input.ref || input.ref.split("/").some(p=>! /^[A-Za-z0-9._+@~-]{1,100}$/.test(p) || [".",".."].includes(p))) throw new GithubSourceError("invalid");
    const signal=AbortSignal.any([...(input.signal?[input.signal]:[]),AbortSignal.timeout(60_000)]);
    const check=()=>{if(signal.aborted)throw new GithubSourceError("unavailable");};
    // Race dependency/transport promises too; a late completion never supplies authority.
    // Failures are opaque except a readable provider failure (not found, no access, rate limit, size).
    const bounded=<V>(pending:Promise<V>):Promise<V>=>new Promise((resolve,reject)=>{
      const stop=()=>{signal.removeEventListener("abort",stop);reject(new GithubSourceError("unavailable"));};
      signal.addEventListener("abort",stop,{once:true});
      pending.then(v=>{signal.removeEventListener("abort",stop);if(signal.aborted)stop();else resolve(v);},
        error=>{if(error instanceof GithubSourceError&&error.failure&&!signal.aborted){signal.removeEventListener("abort",stop);reject(error);}else stop();});
      if(signal.aborted)stop();
    });
    const named=`${location.owner}/${location.repo}`;
    try {
      const store=createGithubSourceStore(await bounded(deps.db())),binding=await bounded(store.getBinding(input.workspaceId, location));
      if(input.accessKind === "installed" && !binding || input.accessKind === "public" && binding) throw new GithubSourceError("refused");
      const retained=input.expected;
      const authority=binding?{appId:binding.appId,installationId:binding.installationId,repositoryId:binding.repositoryId,version:binding.version}:null;
      // JSONB (and other serializers) can reorder object keys. Authority is the
      // four pinned values, never their incidental serialization order.
      const sameAuthority = !retained || (retained.binding === null && authority === null)
        || (retained.binding != null && authority != null && retained.binding.appId === authority.appId
          && retained.binding.installationId === authority.installationId && retained.binding.repositoryId === authority.repositoryId
          && retained.binding.version === authority.version);
      if(retained && (retained.owner!==location.owner || retained.repo!==location.repo || !sameAuthority)) throw new GithubSourceError("refused");
      let resolvedRepositoryId: number | undefined;
      const current=async()=>{
        check();
        if(binding) await bounded(store.assertCurrent(binding));
        else if(await bounded(store.getState(input.workspaceId, location)) || resolvedRepositoryId !== undefined && await bounded(store.getState(input.workspaceId, { repositoryId: resolvedRepositoryId }))) throw new GithubSourceError("refused");
        check();
      };
      const scope={workspaceId:input.workspaceId,accessKind:input.accessKind,owner:location.owner,repo:location.repo,authority};
      const fetchData=async(path:string,authorization:string|undefined,accept:string,cap:number,failureScope:"repository"|"ref"):Promise<string>=>{
        const url=`https://api.github.com/repos/${location.owner}/${location.repo}${path}`;
        const response=await withGithubRetry(async()=>{
          check();const pending=(deps.fetchImpl??fetch)(url,{headers:githubApiHeaders(url,accept,"zenith-approved-source",authorization),redirect:"error",signal});
          void pending.then(late=>{if(signal.aborted)void late.body?.cancel().catch(()=>undefined);},()=>undefined);
          return bounded(pending);
        },signal,deps.retry);
        check();
        if(!response.ok){void response.body?.cancel().catch(()=>undefined);throw githubResponseFailure(response,{repository:named,ref:input.ref,scope:failureScope},(deps.retry?.now??Date.now)())??new GithubSourceError("unavailable");}
        if(Number(response.headers.get("content-length"))>cap || !response.body){void response.body?.cancel().catch(()=>undefined);throw new GithubSourceError("unavailable");}
        const reader=response.body.getReader();const chunks:Uint8Array[]=[];let length=0;
        try{for(;;){const next=await bounded(reader.read());if(next.done)break;length+=next.value.length;if(length>cap)throw new GithubSourceError("unavailable");chunks.push(next.value);}check();return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));}
        finally{void reader.cancel().catch(()=>undefined);reader.releaseLock();}
      };
      // Provider facts only; authority is re-derived from them below on every access.
      const metadata=async(authorization:string|undefined)=>{
        const cached=cache?.repository(scope);
        if(cached)return cached;
        const info=JSON.parse(await fetchData("",authorization,"application/vnd.github+json",64*1024,"repository")) as {id?:unknown;private?:unknown;name?:unknown;owner?:{login?:unknown}};
        if(typeof info.id!=="number" || !Number.isSafeInteger(info.id) || info.id<1 || typeof info.name!=="string" || typeof info.owner?.login!=="string"
          || info.name.toLowerCase()!==location.repo || info.owner.login.toLowerCase()!==location.owner || typeof info.private!=="boolean") throw new GithubSourceError("refused");
        return {id:info.id,private:info.private,fetched:true};
      };
      const resolveCommit=async(repositoryId:number,authorization:string|undefined)=>{
        const cached=cache?.commit(scope,repositoryId,input.ref);
        if(cached)return cached;
        const commit=(await fetchData(`/commits/${encodeURIComponent(input.ref)}`,authorization,"application/vnd.github.sha",128,"ref")).trim();
        if(!/^[a-f0-9]{40}$/.test(commit)) throw new GithubSourceError("refused");
        cache?.rememberCommit(scope,repositoryId,input.ref,commit);
        return commit;
      };
      const identify=async(authorization:string|undefined)=>{
        const info=await metadata(authorization);
        // A public read of a private repository is a person-actionable refusal; every other mismatch stays opaque.
        if(!binding && info.private!==false) throw githubFailure("no_access",{repository:named});
        if((binding && binding.repositoryId!==info.id) || (retained && retained.repositoryId!==info.id)) throw new GithubSourceError("refused");
        resolvedRepositoryId = info.id;
        // A repository rename or transfer must not turn a remembered revoked grant into public access.
        if (!binding && await bounded(store.getState(input.workspaceId, { repositoryId: info.id }))) throw new GithubSourceError("refused");
        if("fetched" in info) cache?.rememberRepository(scope,info);
        const commit=await resolveCommit(info.id,authorization);
        if(retained && commit!==retained.commitSha) throw new GithubSourceError("refused");
        return {repositoryId:info.id,commit};
      };
      const run=async(token?:string):Promise<T>=>{
        await current();
        // Installation tokens authorize bound reads; unbound reads use the App client credential only
        // when no cached answer exists, and only for these two api.github.com requests.
        const cachedRepository=cache?.repository(scope);
        const cachedAll=cachedRepository!==undefined && cache?.commit(scope,cachedRepository.id,input.ref)!==undefined;
        const resolved=token||cachedAll?await identify(token?`Bearer ${token}`:undefined):await withPublicGithubCredential(deps.env,authorization=>identify(authorization));
        const source=Object.freeze({...location,repositoryId:resolved.repositoryId,commitSha:resolved.commit,binding:authority?Object.freeze(authority):null});
        await current();const result=await bounded(read(source,token,signal));await current();return result;
      };
      if(!binding)return await run();
      const config=githubAppConfig(deps.env);
      if(!config || config.appId!==binding.appId || binding.owner!==location.owner || binding.repo!==location.repo)throw new GithubSourceError("refused");
      return await bounded(createGithubApp(config,{fetchImpl:deps.fetchImpl}).withRepositoryAccess(binding,run,signal));
    }catch(error){if(error instanceof GithubSourceError&&(error.detail||error.failure))throw error;throw new GithubSourceError("unavailable");}
  };
}
export const defaultGithubImmutableSourceAccess=createGithubImmutableSourceAccess({db:platformDb});
