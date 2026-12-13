import { FileCode } from "lucide-react";
import type { StoreApi } from "zustand";
import type { PersistenceState } from "../io/persistence";
import { Button } from "@/components/ui/button";
import { usePersistenceApi } from "./persistenceContext";

function Raw({ api }: { api: StoreApi<PersistenceState> }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 gap-1.5 px-2 text-xs"
      title="Show the flow file as YAML or JSON"
      onClick={() => api.getState().openRaw("flow")}
    >
      <FileCode aria-hidden="true" />
      <span className="max-sm:sr-only">RAW</span>
    </Button>
  );
}

/** Opens the RAW window: the whole flow file as text. */
export function RawButton() {
  const api = usePersistenceApi();
  return api ? <Raw api={api} /> : null;
}
