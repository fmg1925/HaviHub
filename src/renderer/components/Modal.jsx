// Modal dialogs plus imperative confirm/prompt helpers.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { Button, Input } from './ui.jsx';
import { t } from '../lib/i18n.js';
import { useDialogFocus } from '../lib/focus.js';

export function Modal({ title, onClose, children, footer, width = 520, className = '', icon, closeOnBackdrop = true, labelledBy }) {
  const backdrop = useRef(null);
  const box = useRef(null);
  const titleId = useId();
  useDialogFocus(box);
  useEffect(() => {
    const onKey = (e) => {
      // a menu or a search box that used the key keeps the dialog open
      if (e.key !== 'Escape' || !onClose || e.defaultPrevented || document.querySelector('.popover')) return;
      // with one dialog over another, Escape closes only the one on top
      const open = document.querySelectorAll('.modal-backdrop');
      if (open.length && open[open.length - 1] !== backdrop.current) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div
      ref={backdrop}
      className="modal-backdrop"
      onMouseDown={(e) => {
        // (the second press of a double click on the button that opened it is not one beside it)
        if (e.target === e.currentTarget && closeOnBackdrop && onClose && e.detail < 2) onClose();
      }}
    >
      <div ref={box} tabIndex={-1} className={`modal ${className}`} style={{ width }} role="dialog" aria-modal="true" aria-labelledby={labelledBy || (title ? titleId : undefined)}>
        {title ? (
          <div className="modal-head">
            {icon ? <Icon name={icon} size={22} className="modal-icon" /> : null}
            <h2 id={titleId}>{title}</h2>
            {onClose ? (
              <button className="icon-btn modal-close" onClick={onClose} aria-label={t('Cerrar')}>
                <Icon name="x" size={20} />
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ title, message, confirmLabel, cancelLabel, danger, cautious = false, onResolve, icon, width = 460 }) {
  return (
    <Modal
      title={title}
      icon={icon || (danger ? 'alert' : undefined)}
      onClose={() => onResolve(false)}
      width={width}
      footer={
        <>
          {/* what can't be undone needs a click or a Tab of its own: Enter doesn't do it */}
          {/* (cancelLabel false: it only says something, and one button is enough) */}
          {cancelLabel === false ? null : (
            <Button variant="ghost" autoFocus={Boolean(danger) || cautious} onClick={() => onResolve(false)}>
              {cancelLabel || t('Cancelar')}
            </Button>
          )}
          <Button variant={danger ? 'danger' : 'primary'} autoFocus={!danger && !cautious} onClick={() => onResolve(true)}>
            {confirmLabel || t('Aceptar')}
          </Button>
        </>
      }
    >
      <div className="confirm-message">{message}</div>
    </Modal>
  );
}

export function PromptDialog({ title, label, value = '', placeholder, confirmLabel, onResolve, validate, maxLength, optional = false }) {
  const [v, setV] = useState(value);
  const [err, setErr] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    setTimeout(() => ref.current && ref.current.querySelector('input') && ref.current.querySelector('input').select(), 30);
  }, []);
  const id = useId();
  const empty = !optional && !v.trim();
  const submit = () => {
    if (empty) return;
    const msg = validate ? validate(v) : '';
    if (msg) return setErr(msg);
    onResolve(v.trim());
  };
  return (
    <Modal
      title={title}
      onClose={() => onResolve(null)}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" disabled={empty} onClick={submit}>
            {confirmLabel || t('Aceptar')}
          </Button>
        </>
      }
    >
      <div ref={ref} className="stack">
        {label ? <label className="label" htmlFor={id}>{label}</label> : null}
        <Input
          id={id}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-err` : undefined}
          value={v}
          maxLength={maxLength}
          counter={Boolean(maxLength)}
          placeholder={placeholder}
          autoFocus
          onChange={(e) => {
            setV(e.target.value);
            setErr('');
          }}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        {err ? <div className="form-error" role="alert" id={`${id}-err`}>{err}</div> : null}
      </div>
    </Modal>
  );
}
