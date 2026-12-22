import { TooltipProvider } from "@/components/ui/tooltip";
import { CanvasView } from "@/editor/CanvasView";
import { useImport } from "@/editor/import";
import { Inspector, SuggestionBar, Toolbar } from "@/editor/Shell";

export default function App() {
  useImport();

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background text-foreground select-none">
        <Toolbar />
        <main className="relative min-h-0 flex-1">
          <CanvasView />
          <Inspector />
        </main>
        <SuggestionBar />
      </div>
    </TooltipProvider>
  );
}
