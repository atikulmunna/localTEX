import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "./api";
import { Modal } from "./Modal";
import type { Update } from "./updates";

type Step =
  | { at: "offer" }
  | { at: "download"; done: number; total: number }
  | { at: "unpack" }
  | { at: "reopen" }
  /** `installed` says the new version is in place and only the restart is left. */
  | { at: "failed"; reason: string; installed: boolean };
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

/** Installs a newer localTEX and opens it (Mac). */
export function UpdateDialog({
  update,
  current,
  reopen,
  onPage,
  onClose,
}: {
  update: Update;
  current: string;
  /** Saves everything, and starts the new version. */
  reopen: () => Promise<void>;
  onPage: () => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>({ at: "offer" });
  // Closing the dialog, in whatever way, stops the download.
  const open = useRef(true);
  const installing = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      if (installing.current) void api.cancelUpdate().catch(() => {});
    };
  }, []);
  const failed = (error: unknown, installed: boolean) =>
    setStep({
      at: "failed",
      reason: String(error instanceof Error ? error.message : error),
      installed,
    });
  async function restart() {
    setStep({ at: "reopen" });
    await reopen().catch((e) => failed(e, true));
  }
  async function install() {
    setStep({ at: "download", done: 0, total: 0 });
    const stop = await api.onUpdate(({ done, total }) =>
      setStep(done < total ? { at: "download", done, total } : { at: "unpack" }),
    );
    installing.current = true;
    try {
      await api.installUpdate(update.version);
    } catch (e) {
      return failed(e, false);
    } finally {
      installing.current = false;
      stop();
    }
    if (open.current) await restart();
  }
  const busy = step.at === "unpack" || step.at === "reopen";
  const percent =
    step.at === "download" ? (step.total ? (100 * step.done) / step.total : 0) : busy ? 100 : 0;
  return (
    <Modal
      title={`localTEX ${update.version} is out`}
      className="update-modal"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="update-body">
        {step.at === "offer" ? (
          <p>
            You have {current}. Your work is saved first, then localTEX installs the new version
            and reopens.
          </p>
        ) : step.at === "failed" ? (
          <p role="alert">
            {step.installed
              ? `localTEX ${update.version} is installed and starts the next time you open it. It couldn’t restart now: ${step.reason}`
              : step.reason}
          </p>
        ) : (
          <>
            <p role="status">
              {step.at === "download"
                ? step.total
                  ? `Downloading, ${megabytes(step.done)} of ${megabytes(step.total)} MB`
                  : "Starting the download…"
                : step.at === "unpack"
                  ? "Checking and installing…"
                  : "Saving your work and reopening…"}
            </p>
            <div
              className={`setup-meter ${busy ? "running" : ""}`}
              role="progressbar"
              aria-label="Update progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
            >
              <span style={{ width: `${percent}%` }} />
            </div>
          </>
        )}
        <div className="modal-footer">
          {step.at === "offer" || (step.at === "failed" && !step.installed) ? (
            <button className="text-button" onClick={onPage}>
              {step.at === "offer" ? "See what’s new" : "Open the download page"}
              <ArrowUpRight size={14} />
            </button>
          ) : (
            <span />
          )}
          <div>
            {!busy && (
              <button className="button secondary" onClick={onClose}>
                {step.at === "download" ? "Cancel" : "Later"}
              </button>
            )}
            {step.at === "offer" && (
              <button className="button primary" onClick={() => void install()}>
                Install
              </button>
            )}
            {step.at === "failed" && (
              <button
                className="button primary"
                onClick={() => void (step.installed ? restart() : install())}
              >
                {step.installed ? "Reopen now" : "Try again"}
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
