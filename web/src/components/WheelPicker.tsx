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
  const drag = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const scrollToIndex = useCallback((index: number, behavior: ScrollBehavior) => {
    const container = viewport.current;
    const item = items.current[index];
    if (!container || !item) return;
    const left = item.offsetLeft + item.offsetWidth / 2 - container.clientWidth / 2;
    programmaticUntil.current = performance.now() + (behavior === "smooth" ? 480 : 120);
    container.scrollTo({ left: Math.max(0, left), behavior });
  }, []);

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

  const snap = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const index = nearestEnabled(options, centreIndex());
      if (index >= 0) scrollToIndex(index, behavior);
    },
    [centreIndex, options, scrollToIndex],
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
    const timer = window.setTimeout(() => scrollToIndex(selectedIndex, "smooth"), 0);
    return () => window.clearTimeout(timer);
  }, [selectedIndex, value, options.length, scrollToIndex]);

  useEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      container.scrollLeft += event.deltaY;
      scheduleSnap();
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [scheduleSnap]);

  useEffect(
    () => () => {
      window.clearTimeout(snapTimer.current);
      if (frame.current) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const handleScroll = () => {
    if (performance.now() < programmaticUntil.current) return;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (performance.now() < programmaticUntil.current) return;
      const index = nearestEnabled(options, centreIndex());
      if (index < 0 || index === selectedIndex) return;
      lastEmitted.current = options[index].value;
      onChange(options[index].value);
      scheduleSnap();
    });
  };

  const move = (direction: -1 | 1) => {
    const start = selectedIndex < 0 ? 0 : selectedIndex;
    for (let index = start + direction; index >= 0 && index < options.length; index += direction) {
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
    if (current.moved) container.scrollLeft = current.startLeft - delta;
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
          {options.map((option, index) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                ref={(node) => {
                  items.current[index] = node;
                }}
                id={`${id}-option-${index}`}
                type="button"
                role="option"
                aria-selected={selected}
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
                  scrollToIndex(index, "smooth");
                }}
              >
                <span className="wheel-item-label">{option.label}</span>
                {option.detail ? <span className="wheel-item-detail">{option.detail}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
