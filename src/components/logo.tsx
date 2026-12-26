/** Два сообщающихся сосуда: уровень в них всегда одинаковый, как данные связанных модулей. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M5 3h8v17h6V9h8v20H5z" fill="currentColor" opacity=".24" />
      <path d="M5 15h8v5h6v-5h8v14H5z" fill="var(--amber)" />
    </svg>
  );
}
