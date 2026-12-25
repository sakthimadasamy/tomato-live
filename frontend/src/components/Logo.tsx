export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="logo">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="18" r="11" fill="#D93B2B" />
        <path d="M16 7c-1-3 2-5 5-5-1 3-3 5-5 5Z" fill="#2E6B4F" />
        <path d="M16 8c-3-2-6-2-8 0 2 2 5 2 8 0Z" fill="#2E6B4F" />
        <path d="M12 14c1.6-1.6 3.4-2 5.5-1.4" stroke="#FFE5DC" strokeWidth="1.8" strokeLinecap="round" fill="none" opacity=".85" />
        <circle cx="20" cy="21" r="1.2" fill="#8E1C12" opacity=".45" />
      </svg>
      {!compact && <span className="logo-word">tomato<span>live</span></span>}
    </div>
  );
}
