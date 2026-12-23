import React from 'react';

/**
 * Wraps a chart so assistive tech gets a name and a text summary instead of dozens of unlabeled SVG shapes.
 * The drawing itself is hidden from the accessibility tree; `summary` carries the same information in words.
 * Always pass a summary that states the numbers a sighted reader would take from the chart.
 */
export default function ChartFrame({ label, summary, children, className = '' }) {
  return (
    <figure aria-label={label} className={className}>
      <div aria-hidden="true">{children}</div>
      <figcaption className="sr-only">{summary || label}</figcaption>
    </figure>
  );
}
