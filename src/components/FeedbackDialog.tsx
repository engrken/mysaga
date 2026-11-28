"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type FeedbackVariant = "error" | "success" | "warning" | "info";

type FeedbackDialogProps = {
  open: boolean;
  variant?: FeedbackVariant;
  title: string;
  message: string;
  onClose: () => void;
  actionLabel?: string;
  onAction?: () => void;
  dismissLabel?: string;
};

const variantCopy: Record<FeedbackVariant, { eyebrow: string; icon: string }> = {
  error: { eyebrow: "ACTION REQUIRED", icon: "!" },
  success: { eyebrow: "COMPLETED", icon: "✓" },
  warning: { eyebrow: "PLEASE NOTE", icon: "!" },
  info: { eyebrow: "SAGA PORTAL NOTICE", icon: "i" }
};

export default function FeedbackDialog({
  open,
  variant = "error",
  title,
  message,
  onClose,
  actionLabel,
  onAction,
  dismissLabel = "Got it"
}: FeedbackDialogProps) {
  const [mounted, setMounted] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => setMounted(true), []);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open || !mounted) return;
    const previousOverflow = document.body.style.overflow;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open, mounted]);

  if (!open || !mounted) return null;

  const copy = variantCopy[variant];
  const handleAction = () => {
    onClose();
    onAction?.();
  };

  return createPortal(
    <div className={`saga-feedback-overlay saga-feedback-${variant}`}>
      <section
        className="saga-feedback-window"
        ref={dialogRef}
        role={variant === "error" || variant === "warning" ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
      >
        <div className="saga-feedback-topline" aria-hidden="true"/>
        <button
          ref={closeButtonRef}
          type="button"
          className="saga-feedback-close"
          onClick={onClose}
          aria-label="Close message"
        >×</button>
        <div className="saga-feedback-heading">
          <span className="saga-feedback-icon" aria-hidden="true">{copy.icon}</span>
          <div>
            <span className="saga-feedback-eyebrow">{copy.eyebrow}</span>
            <p className="saga-feedback-brand">SAGA PORTAL</p>
          </div>
        </div>
        <h2 id={titleId} className="saga-feedback-title">{title}</h2>
        <p id={messageId} className="saga-feedback-message">{message}</p>
        <div className="saga-feedback-actions">
          {actionLabel && onAction && (
            <button type="button" className="saga-feedback-secondary" onClick={handleAction}>
              {actionLabel}
            </button>
          )}
          <button type="button" className="saga-feedback-primary" onClick={onClose}>
            {dismissLabel}
          </button>
        </div>
        <p className="saga-feedback-footnote">This message will stay on screen until you close it.</p>
      </section>
    </div>,
    document.body
  );
}
