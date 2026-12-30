export function BrandMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9" fill="#0F172A" />
      <rect x="7" y="8" width="9" height="6" rx="1.5" fill="#FAFAF9" fillOpacity="0.95" />
      <rect x="19" y="8" width="10" height="6" rx="1.5" fill="#FAFAF9" fillOpacity="0.45" />
      <rect x="7" y="17" width="9" height="6" rx="1.5" fill="#4F46E5" />
      <rect x="19" y="17" width="10" height="6" rx="1.5" fill="#FAFAF9" fillOpacity="0.95" />
      <rect x="7" y="26" width="22" height="3" rx="1.5" fill="#15803D" />
      <path
        d="M15.5 20L17 21.5L20.5 18"
        stroke="#FAFAF9"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
