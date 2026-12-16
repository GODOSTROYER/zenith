/**
 * Manifest stubs — slice S4 (35a Application manifest).
 *
 * The manifest itself is real (`Project.workingManifest`); its YAML rendering
 * (js-yaml is a dependency) and the per-node rows are pure selectors in
 * `src/lib/view`. What does not exist is a manifest *file*: the design names
 * `zenith.yaml`, but nothing is stored in the repository (setup map, open
 * question 8).
 */
import { readStub } from "./define";

export interface ManifestSourceFile {
  /** file name shown beside the YAML tab ("zenith.yaml") */
  path: string;
  /** true when the manifest is committed to the project's repository and read from there */
  stored: boolean;
  repository?: string;
  ref?: string;
}

const sourceFile = readStub(
  {
    id: "manifest.sourceFile",
    kind: "read",
    summary:
      "Where the project's manifest lives as a file, if a repository-file convention is adopted: path, repository and ref, and whether Zenith reads the manifest from it. Today the manifest is stored JSON edited on Source; the YAML is generated for reading only.",
    screens: ["35a"],
    replaceWith: "none — Project.workingManifest (stored JSON), /p/[slug]/source editor",
    label: "Generated view — not stored as a file in your repository",
  },
  (_projectId: string): ManifestSourceFile => ({ path: "zenith.yaml", stored: false })
);

export const manifest = { sourceFile } as const;
