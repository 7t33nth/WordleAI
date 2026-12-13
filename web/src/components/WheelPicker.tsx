import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

export interface WheelOption {
  value: string;
  label: string;
  detail?: string;
  disabled?: boolean;
  disabledReason?: string;
}

interface WheelPickerProps {
  id: string;
  label: string;
  options: WheelOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

/** The endless wheel is made of three identical copies of the options. */
const LOOP_COPIES = 3;

function nearestEnabled(options: WheelOption[], index: number): number {
  if (options.length === 0) return -1;
  const clamped = Math.max(0, Math.min(options.length - 1, index));
  if (!options[clamped]?.disabled) return clamped;
  for (let offset = 1; offset < options.length; offset += 1) {
    const right = clamped + offset;
    if (right < options.length && !options[right].disabled) return right;
    const left = clamped - offset;
    if (left >= 0 && !options[left].disabled) return left;
  }
  return -1;
}

/**
 * Horizontal, snap-to-centre wheel selector.
 *
 * Supports touch swipes, mouse drag, horizontal wheel/trackpad scrolling and
 * keyboard arrows. Options that do not exist for the current combination are
 * rendered but disabled, and the nearest enabled option is always preferred.
 *
 * When there is more than one option the wheel repeats them in three copies
 * and silently jumps between copies as the user scrolls. That makes both
 * directions endless instead of stopping at the first or last option.
 */
export function WheelPicker({
  id,
  label,
  options,
  value,
  onChange,
  ariaLabel,
  className = "",
}: WheelPickerProps) {
  const viewport = useRef<HTMLDivElement | null>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const programmaticUntil = useRef(0);
  const lastEmitted = useRef<string | null>(null);
  const frame = useRef(0);
  const snapTimer = useRef(0);
  const positioned = useRef(false);
  const drag = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const optionCount = options.length;
  const loop = optionCount > 1;
  const copies = loop ? LOOP_COPIES : 1;
  const middleCopy = loop ? Math.floor(LOOP_COPIES / 2) : 0;

  const toOptionIndex = useCallback(
    (rawIndex: number) => {
      if (rawIndex < 0) return -1;
      return loop ? rawIndex % optionCount : rawIndex;
    },
    [loop, optionCount],
  );

  const toFlatIndex = useCallback(
    (optionIndex: number) => {
      if (optionIndex < 0) return -1;
      return loop ? middleCopy * optionCount + optionIndex : optionIndex;
    },
    [loop, middleCopy, optionCount],
  );

  const scrollToOption = useCallback(
    (index: number, behavior: ScrollBehavior) => {
      const container = viewport.current;
      const item = items.current[toFlatIndex(index)];
      if (!container || !item) return;
      const left = item.offsetLeft + item.offsetWidth / 2 - container.clientWidth / 2;
      programmaticUntil.current = performance.now() + (behavior === "smooth" ? 480 : 120);
      container.scrollTo({ left: Math.max(0, left), behavior });
    },
    [toFlatIndex],
  );

  const centreIndex = useCallback(() => {
    const container = viewport.current;
    if (!container) return -1;
    const centre = container.scrollLeft + container.clientWidth / 2;
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    items.current.forEach((item, index) => {
      if (!item) return;
      const itemCentre = item.offsetLeft + item.offsetWidth / 2;
      const distance = Math.abs(itemCentre - centre);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    return best;
  }, []);

  const copyWidth = useCallback(() => {
    if (!loop || optionCount === 0) return 0;
    const first = items.current[0];
    const nextCopy = items.current[optionCount];
    if (!first || !nextCopy) return 0;
    return nextCopy.offsetLeft - first.offsetLeft;
  }, [loop, optionCount]);

  /**
   * When the centred item belongs to an outer copy, move the scroll position
   * by exactly one copy. The repeated content looks identical, so the jump is
   * invisible and leaves room to keep scrolling in the same direction.
   */
  const recenter = useCallback(() => {
    if (!loop) return;
    const container = viewport.current;
    const width = copyWidth();
    if (!container || width <= 0) return;
    const rawIndex = centreIndex();
    if (rawIndex < 0) return;
    if (rawIndex < optionCount) {
      container.scrollLeft += width;
      if (drag.current) drag.current.startLeft += width;
    } else if (rawIndex >= optionCount * (copies - 1)) {
      container.scrollLeft -= width;
      if (drag.current) drag.current.startLeft -= width;
    }
  }, [centreIndex, copies, copyWidth, loop, optionCount]);

  const snap = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      recenter();
      const index = nearestEnabled(options, toOptionIndex(centreIndex()));
      if (index >= 0) scrollToOption(index, behavior);
    },
    [centreIndex, options, recenter, scrollToOption, toOptionIndex],
  );

  const scheduleSnap = useCallback(() => {
    window.clearTimeout(snapTimer.current);
    snapTimer.current = window.setTimeout(() => snap(), 140);
  }, [snap]);

  useEffect(() => {
    if (selectedIndex < 0) return;
    if (lastEmitted.current === value) {
      lastEmitted.current = null;
      return;
    }
    const behavior: ScrollBehavior = positioned.current ? "smooth" : "auto";
    positioned.current = true;
    const timer = window.setTimeout(() => scrollToOption(selectedIndex, behavior), 0);
    return () => window.clearTimeout(timer);
  }, [selectedIndex, value, options.length, scrollToOption]);

  useEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      const delta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      event.preventDefault();
      // A real user gesture always wins over an in-flight snap animation.
      programmaticUntil.current = 0;
      container.scrollLeft += delta;
      recenter();
      scheduleSnap();
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [recenter, scheduleSnap]);

  useEffect(
    () => () => {
      window.clearTimeout(snapTimer.current);
      if (frame.current) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const handleScroll = () => {
    if (performance.now() < programmaticUntil.current) return;
    recenter();
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (performance.now() < programmaticUntil.current) return;
      const index = nearestEnabled(options, toOptionIndex(centreIndex()));
      if (index < 0 || index === selectedIndex) return;
      lastEmitted.current = options[index].value;
      onChange(options[index].value);
      scheduleSnap();
    });
  };

  const move = (direction: -1 | 1) => {
    if (optionCount === 0) return;
    const start = selectedIndex < 0 ? 0 : selectedIndex;
    for (let step = 1; step <= optionCount; step += 1) {
      let index = start + direction * step;
      if (loop) {
        index = ((index % optionCount) + optionCount) % optionCount;
      } else if (index < 0 || index >= optionCount) {
        return;
      }
      if (!options[index].disabled) {
        lastEmitted.current = options[index].value;
        onChange(options[index].value);
        return;
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      const index = nearestEnabled(options, 0);
      if (index >= 0) onChange(options[index].value);
    } else if (event.key === "End") {
      event.preventDefault();
      const index = nearestEnabled(options, options.length - 1);
      if (index >= 0) onChange(options[index].value);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      snap("smooth");
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    programmaticUntil.current = 0;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const container = viewport.current;
    if (!container) return;
    drag.current = { startX: event.clientX, startLeft: container.scrollLeft, moved: false };
    container.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const container = viewport.current;
    if (!current || !container) return;
    const delta = event.clientX - current.startX;
    if (Math.abs(delta) > 4) current.moved = true;
    if (current.moved) {
      container.scrollLeft = current.startLeft - delta;
      recenter();
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const container = viewport.current;
    if (!current) return;
    drag.current = null;
    if (container?.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId);
    }
    suppressClick.current = current.moved;
    if (current.moved) scheduleSnap();
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  };

  return (
    <div className={`wheel-picker ${className}`.trim()}>
      <span className="wheel-label" id={`${id}-label`}>
        {label}
      </span>
      <div
        ref={viewport}
        id={id}
        className="wheel-viewport"
        role="listbox"
        tabIndex={0}
        aria-labelledby={`${id}-label`}
        aria-label={ariaLabel ?? label}
        aria-activedescendant={
          selectedIndex >= 0 ? `${id}-option-${selectedIndex}` : undefined
        }
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="wheel-track" aria-hidden="false">
          {Array.from({ length: copies }, (_, copy) =>
            options.map((option, index) => {
              const primary = copy === middleCopy;
              const selected = option.value === value;
              const flatIndex = copy * optionCount + index;
              return (
                <button
                  key={`${copy}-${option.value}`}
                  ref={(node) => {
                    items.current[flatIndex] = node;
                  }}
                  id={primary ? `${id}-option-${index}` : undefined}
                  type="button"
                  role={primary ? "option" : "presentation"}
                  aria-hidden={primary ? undefined : true}
                  aria-selected={primary ? selected : undefined}
                  aria-disabled={option.disabled || undefined}
                  title={option.disabled ? option.disabledReason : undefined}
                  tabIndex={-1}
                  className={[
                    "wheel-item",
                    selected ? "selected" : "",
                    option.disabled ? "disabled" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => {
                    if (suppressClick.current || option.disabled) return;
                    lastEmitted.current = option.value;
                    onChange(option.value);
                    scrollToOption(index, "smooth");
                  }}
                >
                  <span className="wheel-item-label">{option.label}</span>
                  {option.detail ? <span className="wheel-item-detail">{option.detail}</span> : null}
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
