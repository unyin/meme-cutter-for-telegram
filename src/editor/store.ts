// Editor state (spec 13.1, 8). The Recipe lives here and zundo keeps its history; the phase and the lock
// ride along with each step (see `partialize`). Everything else (the open image, the notice, the view) is
// UI state outside the history.
import { create } from "zustand";
import { temporal } from "zundo";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Output } from "@/bindings/Output";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import type { RemoveBackground } from "@/bindings/RemoveBackground";
import type { Settings } from "@/bindings/Settings";
import type { ToolAtWork } from "@/bindings/ToolAtWork";
import type { Tools } from "@/bindings/Tools";
import {
  contentRect, cropped, drawnRect, fitted, lockedSide, move, type Side, STICKER_SIDE, timesLarger, toolsKey, untouched, withCanvasSide,
  withEnhanceSettled, withOutput, withRemoveBackground,
} from "./geometry";
import { ENHANCE_FAILED, runTools } from "./tools";
import { fitView, type View, type Viewport, withinReach } from "./view";

/** `saved`: it is about the file just saved, and offers to show it in its folder. */
export type Notice = { kind: "error" | "note"; text: string; saved?: true };

/** 'suggestion': the Suggestion is shown, inspector hidden. 'editing': after Manual or Adjust, inspector always open. */
export type Phase = "suggestion" | "editing";

/** Work still going on, as the notice strip words it. It stands beside the notice and never replaces it (spec 7). */
export type Progress = { preparing?: string; download?: string };

/** A wait shorter than this shows no spinner (TKT-59, user: small waits don't warrant one). */
export const SPINNER_AFTER_MS = 1000;

/** Nudges less than this apart are one undo step (spec 8). */
const NUDGE_PAUSE_MS = 500;

/**
 * The open image, with what the tools have left of it so far (`ImageInfo`), and the `toolsKey`s for which Remove
 * background found no subject.
 */
type Opened = OpenedImage & { cuts: Map<string, PixelRect>; noSubject: Set<string> };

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
  /** What failed in the last tool run. Goes with the next change, Undo, Redo, run or image. */
  toolNotice: Notice | null;
  /** Remove background was just refused: a still image without a subject. Goes likewise. */
  refused: boolean;
  progress: Progress;
  /** True while an image is being loaded. */
  loading: boolean;
  /** The tool run under way, by number; `null` when none is. */
  run: number | null;
  /** The tool the run under way is at now; `null` before the first starts, and when no run is under way. */
  atWork: ToolAtWork | null;
  /** The load or tool run under way has lasted `SPINNER_AFTER_MS`: long enough for a spinner. */
  longWait: boolean;
  /** Which Mac tools work here; `null` until the app has asked. */
  tools: Tools | null;
  /** Keep text and Edge as shown: the Recipe's while Remove background is on, else what turning it on will take. */
  cutOut: RemoveBackground;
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
  /** Takes the notes away; errors stay until something else happens. */
  dismissNotes: () => void;
  /** Changes only the texts given. */
  setProgress: (progress: Progress) => void;
  setLoading: (loading: boolean) => void;
  /** Drops the tool run under way, whose image is being replaced: whatever it still does is ignored. */
  abandonRun: () => void;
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
  /** With Remove background on this is an edit: Keep text cuts out again, Edge only reworks the outline (spec 6.7). */
  setCutOut: (change: Partial<RemoveBackground>) => void | Promise<void>;
};

/** No Crop tool on screen, and nothing of it left over. */
const NO_CROP = { cropBox: null, appliedBox: null, cropDrag: false };

/** Nothing to say about the last tool run. */
const NO_OUTCOME = { toolNotice: null, refused: false };

/**
 * While an image loads or a tool runs, the UI is inert and no change starts, so no edit can be made and then
 * lost. An import is still taken during a tool run (spec 4.1).
 */
export const isBusy = (s: Pick<EditorState, "loading" | "run">) => s.loading || s.run !== null;

/** `next`, said after `before` if there is one: one change can meet both failures. */
const followedBy = (before: Notice | null, next: string): Notice => ({ kind: "error", text: before ? `${before.text} · ${next}` : next });

/** `dismissable`: there is a note the user can take away. `saved`: as in `Notice`. */
type Line = Notice & { dismissable: boolean };

/**
 * Whether the Tools section says 'No subject found' (spec 6.7): Remove background is on over an uncut image, or was
 * just refused. The first is worked out from the committed Recipe, so nothing ever has to take it back.
 */
export const withoutSubject = ({ image, recipe, refused }: Pick<EditorState, "image" | "recipe" | "refused">) =>
  refused || (image !== null && recipe !== null && recipe.removeBackground !== null && image.noSubject.has(toolsKey(image, recipe)));

type LineState = Pick<EditorState, "notice" | "toolNotice" | "progress" | "longWait" | "run" | "phase">;

const BUILDING = "Building Suggestion";

/**
 * Whether the strip says 'Building Suggestion': a slow tool run while the Suggestion is shown, when the inspector,
 * and with it the tool titles, is hidden.
 */
const building = ({ longWait, run, phase }: Pick<EditorState, "longWait" | "run" | "phase">) => longWait && run !== null && phase === "suggestion";

/** The notice strip's one line (spec 7): the notice, what failed in the last tool run, then the work still going on. */
export function noticeLine(s: LineState): Line {
  const { notice, toolNotice, progress } = s;
  const said = [notice, toolNotice].filter((n) => n !== null);
  return {
    text: [...said.map((n) => n.text), building(s) ? BUILDING : undefined, progress.preparing, progress.download].filter(Boolean).join(" · "),
    kind: said.some((n) => n.kind === "error") ? "error" : "note",
    dismissable: notice?.kind === "note",
    saved: notice?.saved,
  };
}

/**
 * Where a spinner turns (TKT-59), once a wait has lasted `SPINNER_AFTER_MS`: in the notice strip beside any text
 * there, and always beside the model download; beside the title of the tool at work; over the Canvas for a load.
 */
export const spinners = (s: LineState & Pick<EditorState, "loading" | "atWork">) => ({
  strip: (s.longWait && noticeLine(s).text !== "") || s.progress.download !== undefined,
  title: s.longWait ? s.atWork : null,
  canvas: s.longWait && s.loading,
});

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
      let runs = 0;
      const history = () => useEditor.temporal.getState();

      /** Everything that touches the Recipe calls this first, so only nudges ever merge. */
      const endNudges = () => {
        clearTimeout(nudgeTimer);
        history().resume();
      };

      const settle = (recipe: Recipe, phase: Phase, toolNotice: Notice | null = null) => {
        endNudges();
        set((s) => ({
          draft: null,
          toolNotice,
          refused: false,
          cutOut: recipe.removeBackground ?? s.cutOut,
          phase,
          lock: lockedSide(recipe.canvas, s.lock),
          ...(same(recipe, s.recipe) ? {} : { recipe }),
        }));
      };

      /**
       * Settles on `next`, whose tools have run, with the `failure` met on the way. Without a subject Remove
       * background stays on over an uncut image. Turning it on changes nothing then, but in an animation it goes on
       * all the same, for the frames that do have a subject (spec 6.7).
       */
      const land = (image: Opened, before: Recipe, next: Recipe, phase: Phase, after?: () => void, failure: Notice | null = null) => {
        const still = image.trimBoxes.length === 1;
        if (still && next.removeBackground && !before.removeBackground && image.noSubject.has(toolsKey(image, next))) {
          return set({ toolNotice: failure, refused: true });
        }
        settle(next, phase, failure);
        after?.();
      };

      /**
       * Settles on what `make` gives, once the tools it needs have run. `make` is asked again afterwards, because
       * only then is the content's size known. A tool that was off and fails changes nothing; one that was on is
       * dropped, with the rest of the change kept. A `failure` goes along until it is set with the Recipe it is about.
       */
      const arrive = (make: () => Recipe, phase: Phase, after?: () => void, failure: Notice | null = null): void | Promise<void> => {
        const { image, recipe: before, setProgress } = get();
        if (!image || !before) return;
        const next = make();
        const key = toolsKey(image, next);
        if (image.cuts.has(key) || (!next.removeBackground && timesLarger(image, next) === 1)) return land(image, before, next, phase, after, failure);
        endNudges();
        const run = ++runs;
        set({ run, atWork: null, ...NO_OUTCOME });
        /** False once the run is abandoned, or has been followed by another: it must leave no trace then. */
        const current = () => get().run === run;
        const withoutEnhance = () => {
          const made = make();
          return fitted(image, { ...made, enhance: { ...made.enhance, on: false } });
        };
        return runTools(
          image.id,
          next,
          (preparing) => current() && setProgress({ preparing }),
          (atWork) => current() && set({ atWork }),
        )
          .then(
            (answer) => {
              if (!current()) return;
              if (answer.kind === "enhanceFailed") {
                const failed = followedBy(failure, ENHANCE_FAILED);
                return before.enhance.on ? arrive(withoutEnhance, phase, after, failed) : set({ toolNotice: failed });
              }
              image.cuts.set(key, answer.trimBox);
              if (!answer.subjectFound) image.noSubject.add(key);
              return arrive(make, phase, after, failure);
            },
            (e) => {
              if (!current()) return;
              const failed = followedBy(failure, String(e));
              if (!before.removeBackground || !next.removeBackground) return set({ toolNotice: failed });
              return arrive(() => withRemoveBackground(image, make(), null), phase, after, failed);
            },
          )
          .finally(() => {
            if (current()) set({ run: null, atWork: null, draft: null });
          });
      };

      const step = (direction: "undo" | "redo") => {
        if (isBusy(get())) return;
        // With the Crop tool open, Undo only closes it.
        if (get().cropBox) return set(NO_CROP);
        endNudges();
        set({ draft: null, appliedBox: null, ...NO_OUTCOME });
        history()[direction]();
        set((s) => ({ cutOut: s.recipe?.removeBackground ?? s.cutOut }));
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
        ...NO_OUTCOME,
        progress: {},
        loading: false,
        run: null,
        atWork: null,
        longWait: false,
        view: null,
        viewport: { width: 0, height: 0 },
        // The same as `Settings::default()` in src-tauri/src/settings.rs, until the saved ones arrive.
        settings: { scrollZoom: "automatic", snapDistance: 8 },
        tools: null,
        cutOut: { keepText: true, edge: 0 },
        openImage: (opened) => {
          endNudges();
          get().abandonRun();
          const { sticker: recipe, packIcon } = opened.suggestions;
          const image: Opened = { ...opened, cuts: new Map(), noSubject: new Set() };
          // Rust has tried out their Enhance. Nothing is cut out in them, so the box is never looked at.
          for (const r of [recipe, packIcon]) image.cuts.set(toolsKey(image, r), contentRect(image, r));
          const toolNotice: Notice | null = opened.enhanceFailed ? { kind: "error", text: ENHANCE_FAILED } : null;
          // Keep text is a preference; how much Edge a cut-out needs depends on the image.
          const cutOut = { ...get().cutOut, edge: 0 };
          set({ image, recipe, cutOut, toolNotice, refused: false, draft: null, phase: "suggestion", lock: lockedSide(recipe.canvas, "width"), saveOpen: false, saved: null, ...NO_CROP });
          history().clear();
        },
        commit: (change) => {
          const { image, recipe } = get();
          if (image && recipe && !isBusy(get())) return arrive(() => withEnhanceSettled(image, recipe, change(recipe, image)), "editing");
        },
        preview: (change) => set((s) => (s.image && s.recipe && !isBusy(s) ? { draft: change(s.recipe, s.image) } : {})),
        commitDraft: () => {
          const { draft } = get();
          if (draft && !isBusy(get())) settle(draft, "editing");
        },
        nudge: (dx, dy) => {
          const { recipe, draft } = get();
          if (!recipe || draft || isBusy(get())) return;
          clearTimeout(nudgeTimer);
          // The first nudge records a step as usual; the ones after it change the same step.
          set({ recipe: move(recipe, dx, dy), ...NO_OUTCOME });
          history().pause();
          nudgeTimer = setTimeout(() => history().resume(), NUDGE_PAUSE_MS);
        },
        undo: () => step("undo"),
        redo: () => step("redo"),
        adjust: () => {
          const { image, recipe } = get();
          if (image && recipe && !isBusy(get())) settle(image.suggestions[recipe.output], "editing");
        },
        manual: () => {
          const { image, recipe } = get();
          if (image && recipe && !isBusy(get())) settle(untouched(image, recipe), "editing");
        },
        revertToSuggestion: () => {
          const { image, recipe } = get();
          if (image && recipe && !isBusy(get())) settle(image.suggestions[recipe.output], "suggestion");
        },
        setOutput: (output) => {
          const s = get();
          if (!s.image || !s.recipe || s.recipe.output === output || isBusy(s)) return;
          const { image, recipe, phase } = s;
          if (!hasEdits(s)) return settle(image.suggestions[output], phase);
          void arrive(() => withEnhanceSettled(image, recipe, withOutput(image, recipe, output)), phase);
        },
        lockSide: (lock) => {
          if (isBusy(get())) return;
          const { image, recipe } = get();
          if (image && recipe) settle(withCanvasSide(image, recipe, lock, STICKER_SIDE), "editing");
          set({ lock });
        },
        openCrop: () => set((s) => (s.image && s.recipe && !isBusy(s) ? { ...NO_CROP, cropBox: drawnRect(s.image, s.recipe) } : {})),
        setCropBox: (cropBox) => set((s) => (s.cropBox ? { cropBox } : {})),
        setCropDrag: (dragging) => set((s) => ({ cropDrag: dragging && s.cropBox !== null })),
        applyCrop: () => {
          const { image, recipe, cropBox } = get();
          if (!image || !recipe || !cropBox || isBusy(get())) return;
          // The box still around everything means there is nothing to crop.
          const everything = JSON.stringify(cropBox) === JSON.stringify(drawnRect(image, recipe));
          if (everything) return set(NO_CROP);
          // The Recipe first: with the applied box up before it, the old pixels would count as the new ones.
          void arrive(() => withEnhanceSettled(image, recipe, cropped(image, recipe, cropBox)), "editing", () => set({ ...NO_CROP, appliedBox: cropBox }));
        },
        cancelCrop: () => set(NO_CROP),
        endApply: () => set({ appliedBox: null }),
        openSave: () => set((s) => (s.recipe && !s.draft && !s.cropBox && !isBusy(s) ? { saveOpen: true } : {})),
        closeSave: () => set({ saveOpen: false }),
        markSaved: (saved) => set({ saved }),
        setNotice: (notice) => set({ notice }),
        dismissNotes: () => set((s) => (s.notice?.kind === "note" ? { notice: null } : {})),
        setProgress: (progress) => set((s) => ({ progress: { ...s.progress, ...progress } })),
        setLoading: (loading) => set({ loading }),
        abandonRun: () =>
          set((s) => ({
            run: null,
            atWork: null,
            progress: { ...s.progress, preparing: undefined },
            // The controls move before their run is done.
            cutOut: s.recipe?.removeBackground ?? s.cutOut,
          })),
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
        setCutOut: (change) => {
          if (isBusy(get())) return;
          const cutOut = { ...get().cutOut, ...change };
          set({ cutOut });
          if (get().recipe?.removeBackground) return get().commit((r, image) => withRemoveBackground(image, r, cutOut));
        },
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

// `longWait` goes on once the app has been busy for `SPINNER_AFTER_MS`, and off when it is no longer busy. A run that
// follows another at once (an Enhance that failed, tried again without it) is one wait: `run` is never `null` in
// between. A load after a discarded run starts a wait of its own.
let longWaitTimer: ReturnType<typeof setTimeout> | undefined;
useEditor.subscribe((s, before) => {
  const busy = isBusy(s);
  if (busy === isBusy(before)) return;
  clearTimeout(longWaitTimer);
  if (busy) longWaitTimer = setTimeout(() => useEditor.setState({ longWait: true }), SPINNER_AFTER_MS);
  else useEditor.setState({ longWait: false });
});

// Development only: swapping this module in place would leave the drop and paste listeners on the old
// store, so images would open into a copy nobody sees. Reload the page instead.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
