// Editor state (spec 13.1, 8). The Recipe lives here and zundo keeps its history; the phase and the lock
// ride along with each step (see `partialize`). Everything else (the open image, the notice, the view) is
// UI state outside the history.
import { create } from "zustand";
import { temporal } from "zundo";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Output } from "@/bindings/Output";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import type { Settings } from "@/bindings/Settings";
import type { Tools } from "@/bindings/Tools";
import {
  contentRect, cropped, drawnRect, fitted, lockedSide, move, type Side, STICKER_SIDE, timesLarger, toolsKey, untouched, withCanvasSide,
  withEnhanceSettled, withOutput, withRemoveBackground,
} from "./geometry";
import { ENHANCE_FAILED, NO_SUBJECT, runTools } from "./tools";
import { fitView, type View, type Viewport, withinReach } from "./view";

export type Notice = { kind: "error" | "note"; text: string };

/** 'suggestion': the Suggestion is shown, inspector hidden. 'editing': after Manual or Adjust, inspector always open. */
export type Phase = "suggestion" | "editing";

/** Nudges less than this apart are one undo step (spec 8). */
const NUDGE_PAUSE_MS = 500;

/** The open image, with what the tools have left of it so far (`ImageInfo`). */
type Opened = OpenedImage & { cuts?: Map<string, PixelRect> };

type EditorState = {
  image: Opened | null;
  recipe: Recipe | null;
  /** The Recipe shown while something is being dragged; letting go commits it (one undo step). */
  draft: Recipe | null;
  phase: Phase;
  /** The Canvas side held at 512 px; for a 512×512 Canvas, the one locked last (spec 6.1). */
  lock: Side;
  /** The Crop tool's box while the tool is open, in whole Canvas pixels (spec 6.4). */
  cropBox: PixelRect | null;
  /** The box just applied: the tool stays drawn until the cropped pixels are on screen (`cropOnScreen`). */
  appliedBox: PixelRect | null;
  /** True while the crop box is dragged. Every other drag shows as a `draft`. */
  cropDrag: boolean;
  /** The Save dialog is open; everything behind it is out of reach. */
  saveOpen: boolean;
  /** The Recipe of this image last written to a file; `null` before the first save. */
  saved: Recipe | null;
  notice: Notice | null;
  /** True while an image is being loaded or a tool runs; the UI is inert, so no edit can be made and then lost. */
  loading: boolean;
  /** Which Mac tools work here; `null` until the app has asked. */
  tools: Tools | null;
  /** The Keep text checkbox. Not an edit: Remove background takes its value when it is turned on (spec 6.7). */
  keepText: boolean;
  /** `null` is Fit: it follows the window's size. */
  view: View | null;
  /** The part of the Canvas area left of the inspector. */
  viewport: Viewport;
  settings: Settings;
  /** A new image: always its Sticker Suggestion (spec 3), history cleared (spec 8: one history per image). */
  openImage: (image: OpenedImage) => void;
  /**
   * One committed change = one undo step, or none when nothing changed. Any change is editing, so the inspector
   * shows. When a tool has to run for it, that comes first: until then nothing changes, and a promise says when.
   */
  commit: (change: (r: Recipe, image: OpenedImage) => Recipe) => void | Promise<void>;
  /** Shows a change to the committed Recipe without recording it. */
  preview: (change: (r: Recipe, image: OpenedImage) => Recipe) => void;
  /** Commits what `preview` shows. */
  commitDraft: () => void;
  /** Moves the content; nudges in quick succession are one undo step. */
  nudge: (dx: number, dy: number) => void;
  undo: () => void;
  redo: () => void;
  /** Starts from the Suggestion with the inspector open; while editing, that throws the edits away. One undo step. */
  adjust: () => void;
  /** Starts again from the untouched Source Image. One undo step. */
  manual: () => void;
  /** Throws edits away and shows the Suggestion again, inspector hidden. One undo step (spec 3, 8). */
  revertToSuggestion: () => void;
  /** Sticker / Pack Icon. Shows that output's Suggestion, or keeps the edits once there are any. */
  setOutput: (output: Output) => void;
  /** Holds a Canvas side at 512; the other one keeps its value and becomes editable. */
  lockSide: (side: Side) => void;
  openCrop: () => void;
  /** Moves the open tool's box; a closed tool stays closed. */
  setCropBox: (box: PixelRect) => void;
  setCropDrag: (dragging: boolean) => void;
  applyCrop: () => void;
  cancelCrop: () => void;
  /** Drops the applied box: its pixels are on screen, or never will be. */
  endApply: () => void;
  /** Opens the Save dialog for the committed Recipe; not in the middle of a drag, a Crop or a load. */
  openSave: () => void;
  closeSave: () => void;
  markSaved: (recipe: Recipe) => void;
  setNotice: (notice: Notice | null) => void;
  setLoading: (loading: boolean) => void;
  setView: (change: (view: View) => View) => void;
  zoomToFit: () => void;
  /**
   * A view change the user asked for; `setView` and `zoomToFit` are the app's own. Ignored during a drag,
   * which keeps values from the view it began in and would jump.
   */
  userView: (change: ((view: View) => View) | "fit") => void;
  setViewport: (viewport: Viewport) => void;
  setSettings: (settings: Settings) => void;
  setTools: (tools: Tools) => void;
  setKeepText: (keepText: boolean) => void;
};

/** No Crop tool on screen, and nothing of it left over. */
const NO_CROP = { cropBox: null, appliedBox: null, cropDrag: false };

/** By value. Every change spreads the old Recipe, so the key order, and with it the JSON, stays the same. */
const same = (a: Recipe | null, b: Recipe | null) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Whether the user has changed anything: the Recipe is not a Suggestion. */
export function hasEdits({ image, recipe }: Pick<EditorState, "image" | "recipe">): boolean {
  return image !== null && !same(recipe, image.suggestions.sticker) && !same(recipe, image.suggestions.packIcon);
}

/** Whether replacing the image would lose work: edits that are not in the last saved file (spec 4.1). */
export const hasUnsavedEdits = (s: Pick<EditorState, "image" | "recipe" | "saved">) => hasEdits(s) && !same(s.recipe, s.saved);

/** The Recipe on screen: the draft while something is dragged, else the committed one. */
export const shownRecipe = (s: EditorState) => s.draft ?? s.recipe;

/**
 * The Crop tool to draw: the open one, or after Apply the same box, not `live`, until the bitmap for the
 * cropped Recipe is on screen. Dropping it sooner would show the uncropped image for a moment.
 */
export function cropOnScreen(cropBox: PixelRect | null, appliedBox: PixelRect | null, pixelsCurrent: boolean) {
  if (cropBox) return { box: cropBox, live: true };
  return appliedBox && !pixelsCurrent ? { box: appliedBox, live: false } : null;
}

/** The zoom and pan on screen, with Fit worked out; `null` without an image. */
export function currentView(s: EditorState): View | null {
  const canvas = shownRecipe(s)?.canvas;
  return canvas ? (s.view ?? fitView(s.viewport, canvas)) : null;
}

export const useEditor = create<EditorState>()(
  temporal(
    (set, get) => {
      let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
      const history = () => useEditor.temporal.getState();

      /** Everything that touches the Recipe calls this first, so only nudges ever merge. */
      const endNudges = () => {
        clearTimeout(nudgeTimer);
        history().resume();
      };

      const settle = (recipe: Recipe, phase: Phase) => {
        endNudges();
        set((s) => ({
          draft: null,
          phase,
          lock: lockedSide(recipe.canvas, s.lock),
          ...(same(recipe, s.recipe) ? {} : { recipe }),
        }));
      };

      /**
       * Settles on what `make` gives, once the tools it needs have run. `make` is asked again afterwards, because
       * only then is the content's size known. A tool that was off and fails changes nothing; one that was on is
       * dropped, with the rest of the change kept.
       */
      const arrive = (make: () => Recipe, phase: Phase, after?: () => void): void | Promise<void> => {
        const { image, recipe: before } = get();
        if (!image || !before) return;
        const next = make();
        const key = toolsKey(image, next);
        const cuts = (image.cuts ??= new Map());
        if (cuts.has(key) || (!next.removeBackground && timesLarger(image, next) === 1)) {
          settle(next, phase);
          return after?.();
        }
        endNudges();
        set({ loading: true });
        return runTools(image.id, next)
          .then(
            (box) => {
              cuts.set(key, box);
              return arrive(make, phase, after);
            },
            (e) => {
              get().setNotice({ kind: e === NO_SUBJECT ? "note" : "error", text: String(e) });
              if (e === ENHANCE_FAILED) {
                if (!before.enhance.on) return;
                return arrive(() => {
                  const made = make();
                  return fitted(image, { ...made, enhance: { ...made.enhance, on: false } });
                }, phase, after);
              }
              if (before.removeBackground && next.removeBackground) return arrive(() => withRemoveBackground(image, make(), null), phase, after);
            },
          )
          .finally(() => set({ loading: false, draft: null }));
      };

      const step = (direction: "undo" | "redo") => {
        // With the Crop tool open, Undo only closes it.
        if (get().cropBox) return set(NO_CROP);
        endNudges();
        set({ draft: null, appliedBox: null });
        history()[direction]();
      };

      return {
        image: null,
        recipe: null,
        draft: null,
        phase: "suggestion",
        lock: "width",
        ...NO_CROP,
        saveOpen: false,
        saved: null,
        notice: null,
        loading: false,
        view: null,
        viewport: { width: 0, height: 0 },
        // The same as `Settings::default()` in src-tauri/src/settings.rs, until the saved ones arrive.
        settings: { scrollZoom: "automatic", snapDistance: 8 },
        tools: null,
        keepText: true,
        openImage: (opened) => {
          endNudges();
          const { sticker: recipe, packIcon } = opened.suggestions;
          const image: Opened = { ...opened, cuts: new Map() };
          // Rust has tried out their Enhance. Nothing is cut out in them, so the box is never looked at.
          for (const r of [recipe, packIcon]) image.cuts!.set(toolsKey(image, r), contentRect(image, r));
          set({ image, recipe, draft: null, phase: "suggestion", lock: lockedSide(recipe.canvas, "width"), saveOpen: false, saved: null, ...NO_CROP });
          history().clear();
        },
        commit: (change) => {
          const { image, recipe } = get();
          if (image && recipe) return arrive(() => withEnhanceSettled(image, recipe, change(recipe, image)), "editing");
        },
        preview: (change) => set((s) => (s.image && s.recipe ? { draft: change(s.recipe, s.image) } : {})),
        commitDraft: () => {
          const { draft } = get();
          if (draft) settle(draft, "editing");
        },
        nudge: (dx, dy) => {
          const { recipe, draft } = get();
          if (!recipe || draft) return;
          clearTimeout(nudgeTimer);
          // The first nudge records a step as usual; the ones after it change the same step.
          set({ recipe: move(recipe, dx, dy) });
          history().pause();
          nudgeTimer = setTimeout(() => history().resume(), NUDGE_PAUSE_MS);
        },
        undo: () => step("undo"),
        redo: () => step("redo"),
        adjust: () => {
          const { image, recipe } = get();
          if (image && recipe) settle(image.suggestions[recipe.output], "editing");
        },
        manual: () => {
          const { image, recipe } = get();
          if (image && recipe) settle(untouched(image, recipe), "editing");
        },
        revertToSuggestion: () => {
          const { image, recipe } = get();
          if (image && recipe) settle(image.suggestions[recipe.output], "suggestion");
        },
        setOutput: (output) => {
          const s = get();
          if (!s.image || !s.recipe || s.recipe.output === output) return;
          const { image, recipe, phase } = s;
          if (!hasEdits(s)) return settle(image.suggestions[output], phase);
          void arrive(() => withEnhanceSettled(image, recipe, withOutput(image, recipe, output)), phase);
        },
        lockSide: (lock) => {
          const { image, recipe } = get();
          if (image && recipe) settle(withCanvasSide(image, recipe, lock, STICKER_SIDE), "editing");
          set({ lock });
        },
        openCrop: () => set((s) => (s.image && s.recipe ? { ...NO_CROP, cropBox: drawnRect(s.image, s.recipe) } : {})),
        setCropBox: (cropBox) => set((s) => (s.cropBox ? { cropBox } : {})),
        setCropDrag: (dragging) => set((s) => ({ cropDrag: dragging && s.cropBox !== null })),
        applyCrop: () => {
          const { image, recipe, cropBox } = get();
          if (!image || !recipe || !cropBox) return;
          // The box still around everything means there is nothing to crop.
          const everything = JSON.stringify(cropBox) === JSON.stringify(drawnRect(image, recipe));
          // The Recipe first: with the applied box up before it, the old pixels would count as the new ones.
          if (everything) return set(NO_CROP);
          void arrive(() => withEnhanceSettled(image, recipe, cropped(image, recipe, cropBox)), "editing", () => set({ ...NO_CROP, appliedBox: cropBox }));
        },
        cancelCrop: () => set(NO_CROP),
        endApply: () => set({ appliedBox: null }),
        openSave: () => set((s) => (s.recipe && !s.draft && !s.cropBox && !s.loading ? { saveOpen: true } : {})),
        closeSave: () => set({ saveOpen: false }),
        markSaved: (saved) => set({ saved }),
        setNotice: (notice) => set({ notice }),
        setLoading: (loading) => set({ loading }),
        setView: (change) =>
          set((s) => {
            const view = currentView(s);
            const canvas = shownRecipe(s)?.canvas;
            return view && canvas ? { view: withinReach(change(view), s.viewport, canvas) } : {};
          }),
        zoomToFit: () => set({ view: null }),
        userView: (change) => {
          const { draft, cropDrag, setView, zoomToFit } = get();
          if (draft || cropDrag) return;
          if (change === "fit") zoomToFit();
          else setView(change);
        },
        setViewport: (viewport) => set({ viewport }),
        setSettings: (settings) => set({ settings }),
        setTools: (tools) => set({ tools }),
        setKeepText: (keepText) => set({ keepText }),
      };
    },
    {
      limit: 100,
      // A step is recorded only when the Recipe changes. The phase and the lock ride along, so undoing a
      // Revert to Suggestion (or a Manual) also brings back the inspector state that went with it.
      partialize: (s) => ({ recipe: s.recipe, phase: s.phase, lock: s.lock }),
      equality: (a, b) => a.recipe === b.recipe,
    },
  ),
);

// Development only: swapping this module in place would leave the drop and paste listeners on the old
// store, so images would open into a copy nobody sees. Reload the page instead.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
