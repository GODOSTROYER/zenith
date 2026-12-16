/**
 * GitHub stubs — slice S3 (33 Connect GitHub), also S6 (17 Configuration:
 * repository list) and S8 (45 Source activity).
 *
 * The GitHub App is real but bound per repository and admin-only
 * (`/api/platform/v1/github/{binding,discovery,branches,inspect,project-source}`).
 * There is no single "what this installation can see" read and no one-call
 * "start authorization" for a project flow.
 */
import { readStub, writeStub } from "./define";

export interface GithubRepository {
  /** "team/atlas-api" */
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

export interface GithubInstallation {
  /** false when the GitHub App is not configured on this installation (GET …/binding → appConfigured) */
  appConfigured: boolean;
  /** installation account ("team"); null before anything is authorized */
  account: string | null;
  accountType: "organization" | "user" | null;
  /** repositories the installation grants ("2 repositories") */
  repositories: GithubRepository[];
}

const installation = readStub(
  {
    id: "github.installation",
    kind: "read",
    summary:
      "The workspace's GitHub App installation in one read: whether the App is configured, the installation account and its type (organization or user), and every repository it grants with its default branch. Readable by members (repository names only), not just admins. Aliases: github.installationSummary (33), sources.listRepositories (17).",
    screens: ["33", "17", "45"],
    replaceWith: "GET /api/platform/v1/github/discovery?session= and GET /api/platform/v1/github/binding (admin-only)",
    label: "Example repositories — connect GitHub to see yours",
  },
  (_workspaceId: string): GithubInstallation => ({
    appConfigured: true,
    account: "team",
    accountType: "organization",
    repositories: [
      { fullName: "team/atlas-api", defaultBranch: "main", private: true },
      { fullName: "team/meridian-web", defaultBranch: "main", private: true },
    ],
  })
);

const beginAuthorization = writeStub<[workspaceId: string, input: { returnTo: string; projectId?: string }]>({
  id: "github.beginAuthorization",
  kind: "write",
  summary:
    "Start the GitHub App install/authorize flow for a project setup and return { installUrl }; GitHub redirects to /api/platform/v1/github/callback, which returns the browser to `returnTo` with the repository and branch picker. Wraps the install-first discovery POST. Admin only; refuse with the honest reason when the App is not configured.",
  screens: ["33"],
  replaceWith: "POST /api/platform/v1/github/discovery (install-first) or POST …/binding { repository, returnTo }",
  label: "Authorizing GitHub from here isn't available yet — use Repository settings",
});

export const github = { installation, beginAuthorization } as const;
