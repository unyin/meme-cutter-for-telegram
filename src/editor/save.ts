// What the Save dialog says and does (spec 9.1); SaveDialog.tsx draws it. Rust encodes and writes the files.
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import type { EncodedFile } from "@/bindings/EncodedFile";
import type { Format } from "@/bindings/Format";
import type { SaveRequest } from "@/bindings/SaveRequest";
import type { SaveResult } from "@/bindings/SaveResult";
import type { Edge } from "./geometry";

export const FORMATS: { format: Format; label: string }[] = [
  { format: "webp", label: "WebP" },
  { format: "png", label: "PNG" },
];

/** A slash, backslash or colon would lead to another folder or be refused by some disk. */
export const cleanName = (typed: string) => typed.replace(/[/\\:]/g, "-");

/** The Source Image's name without its extension. */
export const defaultName = (fileName: string) => cleanName(fileName.replace(/(.)\.[^.]+$/, "$1"));

/** Rounded up, so a file just over the cap never reads as the cap itself. A KB is 1000 bytes, as in Finder. */
export const kb = (bytes: number) => `${Math.ceil(bytes / 1000)} KB`;

/** One card's file: `undefined` while it is being encoded. */
export type Card = EncodedFile | { error: string } | undefined;

export const canSave = (card: Card): card is EncodedFile => card !== undefined && "size" in card && card.size <= card.cap;

/** The small print of a card whose encoding is done. */
export function cardDetail(card: EncodedFile | { error: string }, format: Format): string {
  if ("error" in card) return card.error;
  if (card.size > card.cap) {
    const other = FORMATS.find((f) => f.format !== format)!;
    return `Too large for Telegram (${kb(card.size)}, max ${kb(card.cap)}). Save as ${other.label}.`;
  }
  return card.quality === null ? "Lossless" : `Lossy, quality ${card.quality}`;
}

/** The amber warning; `null` when all of the content is on the Canvas. */
export function overhangWarning(past: Record<Edge, number>): string | null {
  const edges = (["top", "right", "bottom", "left"] as const).filter((edge) => past[edge] > 0);
  if (edges.length === 0) return null;
  return `The image hangs past the Canvas and will be cut off: ${edges.map((edge) => `${edge} ${past[edge]} px`).join(", ")}.`;
}

/** `cancelled`: the user kept the file that is there. */
export type Outcome = "saved" | "cancelled" | "isSource";

/** Saves, asking first when another file has that name. */
export async function saveFile(request: Omit<SaveRequest, "replace">): Promise<Outcome> {
  const save = (replace: boolean) => invoke<SaveResult>("save_file", { request: { ...request, replace } });
  const result = await save(false);
  if (result !== "exists") return result;
  const replace = await confirm(`${request.name}.${request.format} is already in that folder. Replacing it can't be undone.`, {
    title: "Replace the file?",
    kind: "warning",
    okLabel: "Replace",
    cancelLabel: "Cancel",
  });
  if (!replace) return "cancelled";
  return (await save(true)) === "isSource" ? "isSource" : "saved";
}
