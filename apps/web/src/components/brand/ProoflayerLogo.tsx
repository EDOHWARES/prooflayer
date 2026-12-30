import React from 'react';

interface ProoflayerLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  monochrome?: boolean;
}

export function ProoflayerLogo({
  size = 'md',
  showWordmark = true,
  monochrome = false,
}: ProoflayerLogoProps) {
  const iconPx = size === 'sm' ? 20 : size === 'lg' ? 30 : 24;
  const textSize = size === 'sm' ? 'text-[15px]' : size === 'lg' ? 'text-[21px]' : 'text-[17px]';

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Bottom foundational structural plane */}
        <path
          d="M4 18.5L14 23.5L24 18.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.42"
        />
        {/* Middle inspection plane */}
        <path
          d="M4 13.75L14 18.75L24 13.75"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.72"
        />
        {/* Top verified proof layer with precision verification notch */}
        <path
          d="M14 4L24 9L14 14L4 9L14 4Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        {/* Restrained Electric Lime proof node */}
        <circle
          cx="14"
          cy="9"
          r="2.2"
          fill={monochrome ? 'currentColor' : '#D8F36A'}
        />
      </svg>
      {showWordmark && (
        <span className={`font-heading font-semibold tracking-[-0.03em] text-pl-text ${textSize}`}>
          prooflayer
        </span>
      )}
    </span>
  );
}

