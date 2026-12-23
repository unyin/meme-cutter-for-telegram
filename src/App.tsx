import { TooltipProvider } from "@/components/ui/tooltip";
import { CanvasView } from "@/editor/CanvasView";
import { useCommands } from "@/editor/commands";
import { useImport } from "@/editor/import";
import { Inspector } from "@/editor/Inspector";
import { SaveDialog } from "@/editor/SaveDialog";
import { SuggestionBar, Toolbar } from "@/editor/Shell";
import { useEditor } from "@/editor/store";

export default function App() {
  useImport();
  useCommands();
  const loading = useEditor((s) => s.loading);

  return (
    <TooltipProvider>
      <div inert={loading} className="flex h-screen flex-col bg-background text-foreground select-none">
        <Toolbar />
        <main className="relative min-h-0 flex-1">
          <CanvasView />
          <Inspector />
        </main>
        <SuggestionBar />
        <SaveDialog />
      </div>
    </TooltipProvider>
  );
}
