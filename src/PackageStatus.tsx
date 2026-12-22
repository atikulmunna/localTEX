import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "./api";
import { laterNames, stepAmount } from "./setupState";
import type { PackageProgress } from "./types";

/**
 * The package download in progress, in the status bar. It listens for the amounts itself,
 * so the rest of the window isn't drawn again several times a second.
 */
export function PackageStatus({
  fetching,
  later,
}: {
  /** Whether packages this project needs are being downloaded. */
  fetching: boolean;
  /** The large package arriving in the background, if any. */
  later: string | null;
}) {
  const [progress, setProgress] = useState<PackageProgress | null>(null);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void api.onPackages(setProgress).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  // An amount belongs to one download; the next one starts without it.
  useEffect(() => setProgress(null), [fetching, later]);
  if (!fetching && !later) return null;
  const known = progress && progress.later === !fetching ? progress : null;
  return (
    <span className="status-fetch" role="status" aria-live="polite">
      <Loader2 className="spin" size={13} />
      {fetching
        ? "Getting packages…"
        : `Getting ${laterNames[later!] ?? later} in the background…`}
      {known && (
        <span className="status-amount" aria-hidden="true">
          {stepAmount({ ...known, bytes: true })}
        </span>
      )}
    </span>
  );
}
