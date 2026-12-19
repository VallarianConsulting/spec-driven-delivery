// The four corner brackets every card carries (reference README: Ink Orbit mapping).
export function Brackets() {
  return (
    <>
      <i className="ibc tl" aria-hidden="true" />
      <i className="ibc tr" aria-hidden="true" />
      <i className="ibc bl" aria-hidden="true" />
      <i className="ibc br" aria-hidden="true" />
    </>
  );
}

export function Brand({ size, bare }) {
  const mark = (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="var(--rule4)" />
        <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-30 12 12)" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
  );
  if (bare) return mark;
  return (
    <div className="brand" style={size ? { fontSize: size } : undefined} data-testid="brand">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="var(--rule4)" />
        <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-30 12 12)" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
      Speckter
    </div>
  );
}
