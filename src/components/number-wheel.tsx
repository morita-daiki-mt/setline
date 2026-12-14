import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type NumberWheelProps = {
  label: string;
  value: string;
  values: string[];
  onChange: (value: string) => void;
  unit?: string;
  inline?: boolean;
  directInput?: { min: number; max: number; step: number };
};

const rowHeight = 48;

function wheelOptions(values: string[], value: string) {
  if (value === "") {
    return { options: values, initial: values.includes("") ? "" : values[0] };
  }
  const match = values.find(
    (option) => option !== "" && Number(option) === Number(value),
  );
  if (match) return { options: values, initial: match };
  return {
    options: [...values, value].sort(
      (left, right) => Number(left) - Number(right),
    ),
    initial: value,
  };
}

function WheelList({
  label,
  value,
  options,
  unit,
  compact,
  onSelect,
}: {
  label: string;
  value: string;
  options: string[];
  unit: string;
  compact: boolean;
  onSelect: (value: string) => void;
}) {
  const id = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const pendingValue = useRef<string | null>(null);
  const index = Math.max(0, options.indexOf(value));
  const move = (nextIndex: number) => {
    const bounded = Math.max(0, Math.min(options.length - 1, nextIndex));
    pendingValue.current = options[bounded];
    onSelect(options[bounded]);
    if (listRef.current) listRef.current.scrollTop = bounded * rowHeight;
  };

  useLayoutEffect(() => {
    if (pendingValue.current === value) {
      pendingValue.current = null;
      return;
    }
    if (listRef.current) listRef.current.scrollTop = index * rowHeight;
  }, [value, index]);

  // A hidden wheel has no scroll range until its panel becomes visible.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => {
      const selected = list.querySelector<HTMLElement>(
        '[aria-selected="true"]',
      );
      if (list.clientHeight && selected) {
        list.scrollTop =
          selected.offsetTop - (list.clientHeight - rowHeight) / 2;
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={`number-wheel-frame ${compact ? "number-wheel-compact" : ""}`}
    >
      <div className="number-wheel-selection" aria-hidden="true" />
      <div
        ref={listRef}
        role="listbox"
        aria-label={label}
        aria-activedescendant={`${id}-${index}`}
        tabIndex={0}
        className="number-wheel-list"
        onScroll={(event) => {
          const nextIndex = Math.max(
            0,
            Math.min(
              options.length - 1,
              Math.round(event.currentTarget.scrollTop / rowHeight),
            ),
          );
          if (options[nextIndex] !== value) {
            pendingValue.current = options[nextIndex];
            onSelect(options[nextIndex]);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            move(index + 1);
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            move(index - 1);
          }
        }}
      >
        {options.map((option, optionIndex) => (
          <button
            key={option}
            id={`${id}-${optionIndex}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={value === option}
            className="number-wheel-option"
            onClick={() => move(optionIndex)}
          >
            {option || "未入力"}
            {option ? unit : ""}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NumberWheel({
  label,
  value,
  values,
  onChange,
  unit = "",
  inline = false,
  directInput,
}: NumberWheelProps) {
  const { options, initial } = useMemo(
    () => wheelOptions(values, value),
    [values, value],
  );
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(initial);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const modalWheel = useMemo(
    () => wheelOptions(options, selected),
    [options, selected],
  );
  const selectedGrams = Number(selected) * 1000;
  const validSelection =
    !directInput ||
    (selected === "" && options.includes("")) ||
    (selected.trim() !== "" &&
      Number.isFinite(selectedGrams) &&
      Number(selected) >= directInput.min &&
      Number(selected) <= directInput.max &&
      Math.abs(
        selectedGrams / (directInput.step * 1000) -
          Math.round(selectedGrams / (directInput.step * 1000)),
      ) < 0.000001);

  useEffect(() => {
    if (!open) return;
    setSelected(initial);
    listRef.current?.querySelector<HTMLElement>("[role='listbox']")?.focus();
  }, [open, initial]);

  const close = () => {
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  };

  if (inline) {
    return (
      <WheelList
        label={label}
        value={initial}
        options={options}
        unit={unit}
        compact
        onSelect={onChange}
      />
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-center text-[var(--foreground)]"
        aria-label={`${label}: ${value ? `${value}${unit}` : "未入力"}`}
        onClick={() => setOpen(true)}
      >
        {value || "未入力"}
        {value ? unit : ""}
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center">
            <button
              type="button"
              className="absolute inset-0"
              aria-label="閉じる"
              onClick={close}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`${label}を選択`}
              className="relative max-h-dvh w-full max-w-sm overflow-y-auto overscroll-contain rounded-t-3xl bg-[var(--surface-2)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-3xl"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                  return;
                }
                if (event.key !== "Tab") return;
                const elements = Array.from(
                  event.currentTarget.querySelectorAll<HTMLElement>(
                    "button:not([tabindex='-1']):not(:disabled), [role='listbox'], summary, input",
                  ),
                ).filter((element) => element.getClientRects().length > 0);
                const current = elements.indexOf(
                  document.activeElement as HTMLElement,
                );
                const next = event.shiftKey
                  ? (current + elements.length - 1) % elements.length
                  : (current + 1) % elements.length;
                event.preventDefault();
                elements[next]?.focus();
              }}
            >
              <div className="flex items-center justify-between">
                <button type="button" className="min-h-11 px-2" onClick={close}>
                  キャンセル
                </button>
                <h2 className="font-semibold">{label}</h2>
                <button
                  type="button"
                  disabled={!validSelection}
                  className="min-h-11 px-2 font-semibold text-[#78e8fa]"
                  onClick={() => {
                    onChange(selected);
                    close();
                  }}
                >
                  完了
                </button>
              </div>
              <div ref={listRef}>
                <WheelList
                  label={label}
                  value={modalWheel.initial}
                  options={modalWheel.options}
                  unit={unit}
                  compact={false}
                  onSelect={setSelected}
                />
              </div>
              {directInput ? (
                <details className="mt-3 text-sm">
                  <summary>大きく変更する</summary>
                  <input
                    className="mt-2 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3"
                    aria-label={`${label}を直接入力`}
                    type="number"
                    min={directInput.min}
                    max={directInput.max}
                    step={directInput.step}
                    value={selected}
                    onChange={(event) => setSelected(event.target.value)}
                  />
                </details>
              ) : null}
            </div>
          </div>,
          triggerRef.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
}

export function numberValues(min: number, max: number, step: number) {
  const precision = String(step).split(".")[1]?.length ?? 0;
  return Array.from(
    { length: Math.floor((max - min) / step) + 1 },
    (_, index) => (min + index * step).toFixed(precision),
  );
}
