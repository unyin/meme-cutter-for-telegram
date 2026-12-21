// Editor state (spec 13.1, 8). The Recipe lives here and zundo keeps its history; everything else
// (the open image, the phase, the notice) is UI state outside the history.
import { create } from "zustand";
import { temporal } from "zundo";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";

export type Notice = { kind: "error" | "note"; text: string };

/** 'suggestion': the Suggestion is shown, inspector hidden. 'editing': after Manual or Adjust, inspector always open. */
export type Phase = "suggestion" | "editing";

type EditorState = {
  image: OpenedImage | null;
  recipe: Recipe | null;
  phase: Phase;
  notice: Notice | null;
  /** A new image: fresh Recipe, history cleared (spec 8: one history per image). */
  openImage: (image: OpenedImage) => void;
  /** One committed change = one undo step. */
  commit: (change: (r: Recipe) => Recipe) => void;
  /** Manual or Adjust: the inspector opens and stays open. */
  startEditing: () => void;
  /** Throws edits away and shows the Suggestion again, inspector hidden. One undo step (spec 3, 8). */
  revertToSuggestion: () => void;
  setNotice: (notice: Notice | null) => void;
};

export const useEditor = create<EditorState>()(
  temporal(
    (set) => ({
      image: null,
      recipe: null,
      phase: "suggestion",
      notice: null,
      openImage: (image) => {
        set({ image, recipe: image.recipe, phase: "suggestion" });
        useEditor.temporal.getState().clear();
      },
      commit: (change) => set((s) => (s.recipe ? { recipe: change(s.recipe) } : {})),
      startEditing: () => set({ phase: "editing" }),
      revertToSuggestion: () => set((s) => (s.image ? { recipe: s.image.recipe, phase: "suggestion" } : {})),
      setNotice: (notice) => set({ notice }),
    }),
    {
      limit: 100,
      // A step is recorded only when the Recipe changes. The phase rides along, so undoing a Revert to
      // Suggestion (or a Manual) also brings back the inspector state that went with it.
      partialize: (s) => ({ recipe: s.recipe, phase: s.phase }),
      equality: (a, b) => a.recipe === b.recipe,
    },
  ),
);
