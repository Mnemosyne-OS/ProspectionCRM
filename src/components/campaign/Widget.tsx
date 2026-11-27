/**
 * A widget of the campaign stage (doc 198 §18): a titled card that opens and
 * closes. Closed, it keeps one line that says where its step stands. Its body
 * stays mounted (a running scan must not die with a click on the header) and
 * is hidden from the keyboard and from screen readers.
 */
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

interface Props {
  title: string;
  /** One line shown beside the title when the widget is closed. */
  summary?: string;
  open: boolean;
  onToggle(): void;
  /** Something is really running inside: the top line moves. */
  busy?: boolean;
  className?: string;
  children: ReactNode;
}

/** A card of the stage with a header that opens and closes it. */
export function Widget({ title, summary, open, onToggle, busy, className, children }: Props) {
  return (
    <section className={`widget${open ? ' open' : ''}${busy ? ' busy' : ''}${className ? ` ${className}` : ''}`} aria-label={title}>
      <button type="button" className="widget-head" aria-expanded={open} onClick={onToggle}>
        <span className="widget-title">{title}</span>
        {!open && summary && <span className="widget-summary">{summary}</span>}
        <ChevronDown className="widget-chevron" aria-hidden="true" />
      </button>
      <div className="widget-body" aria-hidden={!open}>
        <div className="widget-inner">{children}</div>
      </div>
    </section>
  );
}
