import React from 'react';

interface IconProps {
  className?: string;
}

/** Empty State Silhouette: Minimalist bottle & cream jar */
export const ProductPhotoSilhouette: React.FC<{ className?: string }> = ({ className = 'w-12 h-12' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Subtle backdrop circle */}
    <circle cx="32" cy="32" r="26" fill="currentColor" fillOpacity="0.04" />
    {/* Cosmetic Dropper Bottle */}
    <rect x="18" y="14" width="8" height="4" rx="2" stroke="currentColor" strokeWidth="2" strokeOpacity="0.4" />
    <path d="M22 10v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.4" />
    <path
      d="M16 22a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v24a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V22z"
      stroke="currentColor"
      strokeWidth="2"
      strokeOpacity="0.5"
    />
    <path d="M16 32c2-1 4.5-1 6.5 0s3.5 1 5.5 0" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.3" />

    {/* Cream Jar Beside It */}
    <rect x="32" y="30" width="18" height="4" rx="1.5" stroke="currentColor" strokeWidth="2" strokeOpacity="0.4" />
    <path
      d="M33 34h16v10a4 4 0 0 1-4 4h-8a4 4 0 0 1-4-4V34z"
      stroke="currentColor"
      strokeWidth="2"
      strokeOpacity="0.5"
    />
    {/* Hydration droplet highlight */}
    <path
      d="M41 23c0 2-1.5 3.5-2.5 3.5s-2.5-1.5-2.5-3.5c0-1.5 2.5-4 2.5-4s2.5 2.5 2.5 4z"
      fill="currentColor"
      fillOpacity="0.25"
    />
  </svg>
);

/** Camera with upload badge for 1:1 photo capture */
export const CameraUploadIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
    <circle cx="12" cy="14" r="3.5" />
    <path d="M18 11h.01" strokeWidth="2.5" />
  </svg>
);

/** Navigation Icon: Sleek Pump Cleanser / Shampoo Bottle for Skin/Routine */
export const ShampooBottleNavIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {/* Pump dispenser nozzle pointing left */}
    <path d="M8.5 2.5h5.5" />
    {/* Pump nozzle downward spout tip */}
    <path d="M8.5 2.5v1.2" />
    {/* Pump central stem */}
    <path d="M12 2.5v2.5" />
    {/* Pump collar / neck cap */}
    <rect x="9.5" y="5" width="5" height="2.5" rx="0.5" />
    {/* Bottle shoulders & body (seamlessly connected under cap) */}
    <path d="M9.5 7.5H7.5A2.5 2.5 0 0 0 5 10v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10a2.5 2.5 0 0 0-2.5-2.5h-2" />
    {/* Minimalist shelf label lines */}
    <line x1="9" y1="13" x2="15" y2="13" />
    <line x1="10" y1="16" x2="14" y2="16" />
  </svg>
);

/** Navigation Icon: Full-Sleeved Oxford Button-Down Shirt for Fits */
export const CollaredShirtNavIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {/* Full-sleeved shirt outer silhouette: shoulders, long sleeves down to cuffs, torso, and curved Oxford bottom hem */}
    <path d="M8.5 3L3.5 6.5L2 19.5H5L7 10V21C9.5 22 14.5 22 17 21V10L19 19.5H22L20.5 6.5L15.5 3" />
    {/* Left & Right Wrist Cuffs */}
    <line x1="2" y1="17" x2="5" y2="17" />
    <line x1="19" y1="17" x2="22" y2="17" />
    {/* Oxford Button-Down Collar */}
    <path d="M8.5 3C10 2.2 14 2.2 15.5 3" />
    <path d="M8.5 3L12 7.5L10 8L8.5 3" />
    <path d="M15.5 3L12 7.5L14 8L15.5 3" />
    {/* Collar point buttons */}
    <circle cx="10" cy="8" r="0.45" fill="currentColor" />
    <circle cx="14" cy="8" r="0.45" fill="currentColor" />
    {/* Center Button Placket */}
    <line x1="12" y1="7.5" x2="12" y2="21.5" />
    {/* Placket Buttons */}
    <circle cx="12" cy="11.5" r="0.6" fill="currentColor" />
    <circle cx="12" cy="15" r="0.6" fill="currentColor" />
    <circle cx="12" cy="18.5" r="0.6" fill="currentColor" />
  </svg>
);

/** Navigation Icon: Minimalist paired question speech card for Questions */
export const QuestionsNavIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M5.5 4h11A2.5 2.5 0 0 1 19 6.5v7.5a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.2V16.5H5.5A2.5 2.5 0 0 1 3 14V6.5A2.5 2.5 0 0 1 5.5 4z" />
    <path d="M9.6 8.6a2.1 2.1 0 0 1 4.1.6c0 1.4-2 1.8-2 3.1" />
    <circle cx="11.7" cy="14.6" r="0.45" fill="currentColor" />
  </svg>
);
