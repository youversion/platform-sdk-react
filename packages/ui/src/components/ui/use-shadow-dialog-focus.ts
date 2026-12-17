import * as React from 'react';
import { tabbable } from 'tabbable';

import {
  getOwnShadowRoot,
  isElementFromOwnerDocument,
  useShadowModalPresence,
  type ShadowFocusRestoreSnapshot,
} from '@/lib/shadow-root-host';

interface ShadowDialogFocusOptions {
  container: HTMLElement | undefined;
  content: HTMLElement | null;
  modal: boolean;
  open: boolean;
  overlay: HTMLElement | null;
  restoreFocusTarget?: HTMLElement | null;
}

interface ShadowDialogFocus {
  onCloseAutoFocus: (event: Event) => void;
}

// Portaled dialogs are siblings. Only the latest modal can redirect document focus.
const focusStacks = new WeakMap<Document, HTMLElement[]>();

function useShadowDialogFocusContainment(
  active: boolean,
  content: HTMLElement | null,
  overlay: HTMLElement | null,
): void {
  const lastFocusedElementRef = React.useRef<Element | null>(null);
  const hadContentRef = React.useRef(false);

  React.useLayoutEffect(() => {
    const hadContent = hadContentRef.current;
    if (!active) {
      hadContentRef.current = false;
      return;
    }
    if (content) hadContentRef.current = true;

    const containmentTarget = content ?? overlay;
    if (!containmentTarget || !getOwnShadowRoot(containmentTarget)) return;

    const ownerDocument = containmentTarget.ownerDocument;
    const stack = focusStacks.get(ownerDocument) ?? [];
    focusStacks.set(ownerDocument, stack);
    stack.push(containmentTarget);

    if (!content && hadContent) containmentTarget.focus();

    const redirectFocus = (): void => {
      const remembered = lastFocusedElementRef.current;
      if (
        content &&
        isElementFromOwnerDocument(remembered, content, 'HTMLElement') &&
        remembered.isConnected &&
        content.contains(remembered)
      ) {
        remembered.focus();
        return;
      }

      containmentTarget.focus();
    };

    const handleFocusIn = (event: FocusEvent): void => {
      if (stack[stack.length - 1] !== containmentTarget) return;
      const [realTarget] = event.composedPath();
      if (!isElementFromOwnerDocument(realTarget, containmentTarget, 'Element')) return;

      if (content?.contains(realTarget)) {
        lastFocusedElementRef.current = realTarget;
        return;
      }
      if (!content && realTarget === overlay) return;

      redirectFocus();
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab' || event.defaultPrevented || !content) return;
      if (stack[stack.length - 1] !== containmentTarget) return;

      const candidates = tabbable(content, { getShadowRoot: true });
      if (candidates.length === 0) {
        event.preventDefault();
        content.focus();
        return;
      }

      const [realTarget] = event.composedPath();
      const currentIndex = candidates.findIndex((candidate) => candidate === realTarget);
      let nextIndex = 0;
      if (event.shiftKey) {
        nextIndex = currentIndex <= 0 ? candidates.length - 1 : currentIndex - 1;
      } else if (currentIndex !== -1 && currentIndex !== candidates.length - 1) {
        nextIndex = currentIndex + 1;
      }

      event.preventDefault();
      candidates[nextIndex]?.focus();
    };

    ownerDocument.addEventListener('focusin', handleFocusIn);
    content?.addEventListener('keydown', handleKeyDown);
    return () => {
      const index = stack.indexOf(containmentTarget);
      if (index >= 0) stack.splice(index, 1);
      ownerDocument.removeEventListener('focusin', handleFocusIn);
      content?.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, content, overlay]);
}

/** @internal Owns the Shadow DOM-specific modal focus lifecycle for Dialog. */
export function useShadowDialogFocus({
  container,
  content,
  modal,
  open,
  overlay,
  restoreFocusTarget,
}: ShadowDialogFocusOptions): ShadowDialogFocus {
  const modalPresent = modal && (overlay !== null || content !== null);
  useShadowDialogFocusContainment(modalPresent, content, overlay);
  const focusRestoration = useShadowModalPresence(modalPresent);
  const restoreFocusRef = React.useRef<ShadowFocusRestoreSnapshot | null>(null);
  const capturedRestoreFocusRef = React.useRef(false);

  React.useLayoutEffect(() => {
    if (!open) {
      capturedRestoreFocusRef.current = false;
      return;
    }
    if (!container || capturedRestoreFocusRef.current || restoreFocusRef.current) return;

    const reclaimedRestoreFocus = focusRestoration?.reclaim();
    if (reclaimedRestoreFocus) {
      restoreFocusRef.current = reclaimedRestoreFocus;
      capturedRestoreFocusRef.current = true;
      return;
    }

    const shadowRoot = getOwnShadowRoot(container);
    const activeElement =
      restoreFocusTarget ?? shadowRoot?.activeElement ?? container.ownerDocument.activeElement;
    if (isElementFromOwnerDocument(activeElement, container, 'HTMLElement')) {
      restoreFocusRef.current = {
        capturedRoot: activeElement.getRootNode(),
        target: activeElement,
      };
    }
    capturedRestoreFocusRef.current = true;
  }, [container, focusRestoration, open, restoreFocusTarget]);

  const onCloseAutoFocus = React.useCallback(
    (event: Event): void => {
      if (container === undefined) return;
      if (event.defaultPrevented) {
        restoreFocusRef.current = null;
        focusRestoration?.cancel();
        return;
      }

      event.preventDefault();
      const restoreFocus = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (restoreFocus && focusRestoration) focusRestoration.schedule(restoreFocus);
    },
    [container, focusRestoration],
  );

  return { onCloseAutoFocus };
}
