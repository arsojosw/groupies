// A trash can that takes the colour of the button text (the delete buttons are red, a disabled one is grey).
export function TrashIcon({ title = "Delete", size = 16 }: { title?: string; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={title} style={{ verticalAlign: "middle" }}
    >
      <title>{title}</title>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 14h10l1-14" />
      <path d="M10 10v7M14 10v7" />
    </svg>
  );
}
