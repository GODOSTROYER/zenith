import {describe, expect, it} from "vitest";
import {filterProjects} from "@/app/(product)/overview/rows";
import {emptyManifest} from "@/lib/domain/types";
import {projectStatus} from "@/lib/server/workspace-home-estimate";
import {PROJECT_STATUS_WORD} from "@/lib/view/workspace-home-model";

const projects=Object.freeze([{name:"Atlas",slug:"atlas-labs"},{name:"Kepler",slug:"mission-control"}]);
describe("project home selectors",()=>{
  it("matches a slug or case-insensitive name, ignores outer space, preserves ordering",()=>{
    expect(filterProjects(projects," kEp ")).toEqual([projects[1]]);
    expect(filterProjects(projects,"mission")).toEqual([projects[1]]);
    expect(filterProjects(projects,"   ")).toEqual(projects);
    expect(filterProjects(projects,"missing")).toEqual([]);
  });
  it("distinguishes a blank project, a deployed one, and a failed latest deployment",()=>{
    const graph=emptyManifest();
    expect(projectStatus(graph,undefined,undefined)).toBe("empty");
    expect(projectStatus(graph,{deployedRevisionId:"r"},undefined)).toBe("online");
    expect(projectStatus(graph,{deployedRevisionId:"r"},{status:"failed"})).toBe("failed");
    expect(projectStatus(graph,{}, {status:"awaiting_approval"})).toBe("needs_approval");
    expect(Object.values(PROJECT_STATUS_WORD).every(Boolean)).toBe(true);
  });
});
