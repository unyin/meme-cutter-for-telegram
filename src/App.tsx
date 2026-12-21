import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { OpenedImage } from "@/bindings/OpenedImage";
import { CanvasView } from "@/editor/CanvasView";
import { Inspector, SuggestionBar, Toolbar } from "@/editor/Shell";
import { useEditor } from "@/editor/store";

export default function App() {
  const openImage = useEditor((s) => s.openImage);
  const setNotice = useEditor((s) => s.setNotice);

  // Skeleton (TKT-17): open the hard-coded test image until Import (TKT-23) exists.
  useEffect(() => {
    invoke<OpenedImage>("open_dev_image")
      .then(openImage)
      .catch((e) => setNotice({ kind: "error", text: String(e) }));
  }, [openImage, setNotice]);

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
