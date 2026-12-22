import { useEffect, useRef } from "react";
import type Konva from "konva";
import { Rect } from "react-konva";
import type { ComponentProps } from "react";

export type Drag = { dx: number; dy: number; shift: boolean; alt: boolean };

type Props = Omit<ComponentProps<typeof Rect>, "x" | "y" | "draggable"> & {
  x: number;
  y: number;
  /** View zoom, to turn pointer travel into Canvas pixels. */
  zoom: number;
  cursor: string;
  /** Pointer travel since the drag began, in Canvas pixels. */
  onMove: (drag: Drag) => void;
  onEnd: () => void;
};

/**
 * A Rect whose position always comes from its props: Konva follows the pointer, the owner decides where the
 * Rect goes. Pointer travel is measured on screen, so it stays right when the Canvas grows under the drag.
 */
export function Draggable({ x, y, zoom, cursor, onMove, onEnd, ...rect }: Props) {
  const from = useRef({ x: 0, y: 0 });
  // The container whose cursor this shape has set. A shape that goes away under the pointer gets no mouseleave.
  const hovered = useRef<HTMLElement | null>(null);
  const setCursor = (e: Konva.KonvaEventObject<MouseEvent>, value: string) => {
    const container = e.target.getStage()!.container();
    container.style.cursor = value;
    hovered.current = value ? container : null;
  };
  useEffect(
    () => () => {
      if (hovered.current) hovered.current.style.cursor = "";
    },
    [],
  );
  const pin = (e: Konva.KonvaEventObject<MouseEvent>) => e.target.position({ x, y });
  return (
    <Rect
      {...rect}
      x={x}
      y={y}
      draggable
      onMouseDown={(e) => {
        // Left button only: Konva also reports a second button pressed mid-drag, and a new start would make
        // the dragged thing jump back.
        if (e.evt.button === 0) from.current = { x: e.evt.clientX, y: e.evt.clientY };
      }}
      onDragMove={(e) => {
        pin(e);
        const { clientX, clientY, shiftKey, altKey } = e.evt;
        onMove({ dx: (clientX - from.current.x) / zoom, dy: (clientY - from.current.y) / zoom, shift: shiftKey, alt: altKey });
      }}
      onDragEnd={(e) => {
        pin(e);
        onEnd();
      }}
      onMouseEnter={(e) => setCursor(e, cursor)}
      onMouseLeave={(e) => setCursor(e, "")}
    />
  );
}
