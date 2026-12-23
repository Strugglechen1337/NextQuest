"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/** Offener Verlaufseintrag, der gerade zurückgenommen werden soll (siehe unten). */
let pendingBack: ReturnType<typeof setTimeout> | undefined;

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/**
 * Gemeinsames Verhalten aller Fenster: Escape und die Zurück-Taste schließen das Fenster statt die Seite zu
 * verlassen, der Fokus bleibt darin und kehrt danach an die alte Stelle zurück, der Hintergrund scrollt nicht.
 */
export function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });

    // Wechselt ein Fenster direkt ins nächste, wird der vorhandene Eintrag weiterverwendet
    if (pendingBack) {
      clearTimeout(pendingBack);
      pendingBack = undefined;
    } else {
      window.history.pushState({ ...window.history.state, nqDialog: true }, "");
    }
    let closedByBack = false;
    const onPop = () => {
      closedByBack = true;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const [first, last] = [items[0], items[items.length - 1]];
      const inside = ref.current.contains(document.activeElement) && document.activeElement !== ref.current;
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      if (before?.isConnected) before.focus({ preventScroll: true });
      if (closedByBack) return;
      pendingBack = setTimeout(() => {
        pendingBack = undefined;
        // Nach einem Klick auf einen Link liegt schon die neue Seite oben – dann nichts zurücknehmen
        if (window.history.state?.nqDialog) window.history.back();
      }, 0);
    };
  }, [open]);

  return ref;
}
