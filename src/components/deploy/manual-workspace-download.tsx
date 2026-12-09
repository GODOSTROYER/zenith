"use client";
/**
 * Manual management mode: download the exact OpenTofu workspace Zenith would
 * apply (GET /api/environments/:id/workspace → .tar.gz with a README). Fetches
 * first so a refusal shows the API's own message and fix instead of saving an
 * error page as a file.
 */
import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";

interface DownloadError { message: string; fix?: string }

const FILENAME = /filename="([A-Za-z0-9._-]+)"/;

async function readError(res: Response): Promise<DownloadError> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown; fix?: unknown } };
    const message = typeof body.error?.message === "string" ? body.error.message : undefined;
    const fix = typeof body.error?.fix === "string" ? body.error.fix : undefined;
    if (message) return { message, ...(fix ? { fix } : {}) };
  } catch {
    // not JSON: fall through to the status line
  }
  return { message: `The workspace could not be downloaded (HTTP ${res.status}).`, fix: "Try again; if it keeps failing, reload the page." };
}

export function ManualWorkspaceDownload({ environmentId, environmentName }: { environmentId: string; environmentName: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DownloadError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const res = await fetch(`/api/environments/${encodeURIComponent(environmentId)}/workspace`, { cache: "no-store" });
      if (!res.ok) {
        setError(await readError(res));
        return;
      }
      const blob = await res.blob();
      const filename = FILENAME.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "zenith-workspace.tar.gz";
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        // Give the browser a tick to start the download before revoking.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setSaved(filename);
    } catch {
      setError({ message: "The workspace could not be downloaded: the server did not answer.", fix: "Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-mute">
        The exact OpenTofu workspace Zenith would apply for {environmentName}, compiled by the same drivers its deploy worker uses.
        It includes a README with the run steps (<code>tofu init</code>, <code>tofu plan</code>, <code>tofu apply</code>). You run it with
        your own cloud credentials; state stays in the downloaded folder.
      </p>
      <Button variant="primary" icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />} busy={busy} onClick={download}>
        Download OpenTofu workspace
      </Button>
      {saved && !error && (
        <p className="text-[12.5px] text-ink-mute" role="status">Saved {saved}. Extract it and follow README.md.</p>
      )}
      {error && (
        <Callout tone="err" title={`Could not download the workspace for ${environmentName}`} compact>
          <p>{error.message}</p>
          {error.fix && <p className="mt-1 text-ink-mute">{error.fix}</p>}
        </Callout>
      )}
    </div>
  );
}
