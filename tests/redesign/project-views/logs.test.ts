import { describe, it, expect } from "vitest";
import { filterLines, mergeLines, parseLogsUrl, resolveEntry, serialiseLogsUrl, surroundingLines, toLiveLine } from "@/lib/view/project-views-logs";
const at = (second:number) => `2026-12-17T12:00:${String(second).padStart(2,"0")}.000Z`;
const row = (serviceId:string, seq:number, sec:number, level="INFO") => toLiveLine(serviceId,{seq,ts:at(sec),line:`${at(sec)} ${level} hello`});
describe("project logs", () => {
  it("keeps cross-service lines in stable time order, removes SSE replays, and truncates to the advertised buffer", () => {
    const a = row("api",2,1), b=row("web",2,1), c=row("api",1,0), d=row("api",3,2);
    expect(mergeLines([c],[b,a,a,b,d],3)).toEqual({lines:[a,b,d],dropped:1});
    expect(surroundingLines([a,b,d],b.id,1)).toEqual({before:[a],after:[d]});
  });
  it("applies the originating incident instant inclusively, even with offset timestamps and another service's errors", () => {
    const rows=[row("api",1,2,"ERR"),row("api",2,3,"WARN"),row("web",1,4,"ERROR"),row("api",3,4)];
    const params=new URLSearchParams({env:"prod",service:"api",since:"2026-12-17T17:30:03+05:30",level:"warn",entry:"api~2"});
    const state=parseLogsUrl(params);
    expect(filterLines(rows,state)).toEqual([rows[1]]);
    expect(parseLogsUrl(new URLSearchParams(serialiseLogsUrl(state,params)))).toEqual(state);
    expect(serialiseLogsUrl({...state,since:undefined},params)).not.toContain("since");
    expect(serialiseLogsUrl(state,params)).toContain("env=prod");
  });
  it("treats invalid bookmarks as absent; a missing live entry never silently becomes example data", () => {
    expect(parseLogsUrl(new URLSearchParams("revision=1evil&since=yesterday"))).toEqual({level:"all"});
    expect(resolveEntry("api~8",[],false)).toEqual({kind:"pending",id:"api~8"});
    expect(resolveEntry("api~8",[],true)).toEqual({kind:"missing",id:"api~8"});
    expect(resolveEntry("log-3",[],true)).toEqual({kind:"example",id:"log-3"});
    const live=row("web",1,0); expect(resolveEntry(live.id,[live],false)).toEqual({kind:"live",line:live});
  });
});
