import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { computeFrame } from "./scene";
import type { Frame } from "./scene";

/** Mede o palco e entrega o mesmo enquadramento lógico para A e C. */
export function Stage({ children }: { children: (frame: Frame) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setSize({ width: Math.round(width), height: Math.round(height) });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const frame = useMemo(() => computeFrame(size.width, size.height), [size]);
  return (
    <div className="stage" ref={ref}>
      {children(frame)}
    </div>
  );
}
