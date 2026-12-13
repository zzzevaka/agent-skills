import { useFlowStore } from "../store/flowStore";
import { Problems } from "./Problems";
import { ProgressSummary } from "./ProgressSummary";
import { RawButton } from "./RawButton";
import { ReloadButton } from "./ReloadButton";
import { RevisionBadge } from "./RevisionBadge";
import { RunButton } from "./RunButton";

export function StatusBar() {
  const lastError = useFlowStore((s) => s.lastError);
  return (
    <footer className="sticky bottom-0 z-10 flex items-center gap-4 border-t bg-background/95 px-4 py-1.5 text-xs backdrop-blur max-sm:gap-2 max-sm:px-2 md:px-6">
      <Problems />
      {lastError && (
        <p role="alert" className="text-sm text-destructive">
          {lastError}
        </p>
      )}
      <div className="ml-auto flex items-center gap-2 whitespace-nowrap sm:gap-4">
        <ReloadButton />
        <RawButton />
        <RunButton />
        <ProgressSummary />
        <RevisionBadge />
      </div>
    </footer>
  );
}
