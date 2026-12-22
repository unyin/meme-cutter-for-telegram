// Editor state (spec 13.1, 8). The Recipe lives here and zundo keeps its history; everything else
// (the open image, the phase, the notice) is UI state outside the history.
import { create } from "zustand";
import { temporal } from "zundo";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Output } from "@/bindings/Output";
import type { Recipe } from "@/bindings/Recipe";

export type Notice = { kind: "error" | "note"; text: string };

/** 'suggestion': the Suggestion is shown, inspector hidden. 'editing': after Manual or Adjust, inspector always open. */
export type Phase = "suggestion" | "editing";

const CANVAS_FOR: Record<Output, { width: number; height: number }> = {
  sticker: { width: 512, height: 512 },
  packIcon: { width: 100, height: 100 },
};

type EditorState = {
  image: OpenedImage | null;
  recipe: Recipe | null;
  phase: Phase;
  notice: Notice | null;
  /** The frame shown while the Frame slider is dragged; releasing it commits (one undo step). */
  draftFrame: number | null;
  /** A new image: its Suggestion for the output in use, history cleared (spec 8: one history per image). */
  openImage: (image: OpenedImage) => void;
  /** One committed change = one undo step. */
  commit: (change: (r: Recipe) => Recipe) => void;
  /** Manual or Adjust: the inspector opens and stays open. */
  startEditing: () => void;
  /** Throws edits away and shows the Suggestion again, inspector hidden. One undo step (spec 3, 8). */
  revertToSuggestion: () => void;
  /** Sticker / Pack Icon. Shows that output's Suggestion, or keeps the edits once there are any. */
  setOutput: (output: Output) => void;
  previewFrame: (frame: number) => void;
  /** Changes only the frame, so every edit stays (spec 4.4). */
  setFrame: (frame: number) => void;
  setNotice: (notice: Notice | null) => void;
};

/** Whether replacing the image would lose work: anything but a Suggestion as it came. */
export function hasEdits({ image, recipe }: Pick<EditorState, "image" | "recipe">): boolean {
  return image !== null && recipe !== image.suggestions.sticker && recipe !== image.suggestions.packIcon;
}

export const useEditor = create<EditorState>()(
  temporal(
    (set) => ({
      image: null,
      recipe: null,
      phase: "suggestion",
      notice: null,
      draftFrame: null,
      openImage: (image) => {
        set((s) => ({ image, recipe: image.suggestions[s.recipe?.output ?? "sticker"], phase: "suggestion", draftFrame: null }));
        useEditor.temporal.getState().clear();
      },
      commit: (change) => set((s) => (s.recipe ? { recipe: change(s.recipe) } : {})),
      startEditing: () => set({ phase: "editing" }),
      revertToSuggestion: () => 
        set((s) => (s.image && s.recipe ? { recipe: s.image.suggestions[s.recipe.output], phase: "suggestion" } : {})),
      setOutput: (output) =>
        set((s) => {
          if (!s.image || !s.recipe || s.recipe.output === output) return {};
          if (s.phase === "suggestion") return { recipe: s.image.suggestions[output] };
          return { recipe: { ...s.recipe, output, canvas: CANVAS_FOR[output] } };
        }),
      previewFrame: (draftFrame) => set({ draftFrame }),
      setFrame: (frame) =>
        set((s) => ({ draftFrame: null, ...(s.recipe && s.recipe.frame !== frame ? { recipe: { ...s.recipe, frame } } : {}) })),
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
