// Editor state (spec 13.1, 8). The Recipe lives here and zundo keeps its history; everything else
// (the open image, the inspector, the notice) is UI state outside the history.
import { create } from "zustand";
import { temporal } from "zundo";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";

export type Notice = { kind: "error" | "note"; text: string };

type EditorState = {
  image: OpenedImage | null;
  recipe: Recipe | null;
  inspectorOpen: boolean;
  notice: Notice | null;
  /** A new image: fresh Recipe, history cleared (spec 8: one history per image). */
  openImage: (image: OpenedImage) => void;
  /** One committed change = one undo step. */
  commit: (change: (r: Recipe) => Recipe) => void;
  setInspectorOpen: (open: boolean) => void;
  setNotice: (notice: Notice | null) => void;
};

export const useEditor = create<EditorState>()(
  temporal(
    (set) => ({
      image: null,
      recipe: null,
      inspectorOpen: false,
      notice: null,
      openImage: (image) => {
        set({ image, recipe: image.recipe });
        useEditor.temporal.getState().clear();
      },
      commit: (change) => set((s) => (s.recipe ? { recipe: change(s.recipe) } : {})),
      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setNotice: (notice) => set({ notice }),
    }),
    {
      limit: 100,
      // Only the Recipe is history; UI state changes are not undo steps.
      partialize: (s) => ({ recipe: s.recipe }),
      equality: (a, b) => a.recipe === b.recipe,
    },
  ),
);
