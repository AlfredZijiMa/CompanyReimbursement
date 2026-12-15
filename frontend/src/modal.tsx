import React, { useEffect, useRef } from "react";

// Native modal dialogs make the rest of the page inert and contain keyboard focus.
export function useModalDialog(
  returnFocus?: React.RefObject<HTMLElement | null>,
) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const opener = returnFocus?.current || document.activeElement;
    const cycleFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "button, input, select, textarea, a[href], [tabindex]",
        ),
      ).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.matches(":disabled") &&
          el.getClientRects().length,
      );
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener("keydown", cycleFocus);
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-modal-autofocus]")?.focus();
    return () => {
      dialog.removeEventListener("keydown", cycleFocus);
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return ref;
}

export function Modal({
  label,
  cancel,
  children,
  returnFocus,
  dismissOnBackdrop = false,
  className = "confirmation-dialog",
}: {
  className?: string;
  label: string;
  cancel: () => void;
  children: React.ReactNode;
  returnFocus?: React.RefObject<HTMLElement | null>;
  dismissOnBackdrop?: boolean;
}) {
  const ref = useModalDialog(returnFocus);
  const pressedOutside = useRef(false);
  function outside(event: React.MouseEvent<HTMLDialogElement>) {
    if (!dismissOnBackdrop || event.target !== event.currentTarget)
      return false;
    const box = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < box.left ||
      event.clientX >= box.right ||
      event.clientY < box.top ||
      event.clientY >= box.bottom
    );
  }
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onPointerDown={(event) => {
        pressedOutside.current = outside(event);
      }}
      onClick={(event) => {
        if (pressedOutside.current && outside(event)) cancel();
        pressedOutside.current = false;
      }}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      {children}
    </dialog>
  );
}
