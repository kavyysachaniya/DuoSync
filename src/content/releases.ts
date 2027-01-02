// Short, user-friendly release highlights surfaced by the (i) version preview sheet in Settings.

export interface ReleaseHighlight {
  version: string;
  title: string;
  changes: string[];
}

export const RELEASE_HIGHLIGHTS: ReleaseHighlight[] = [
  {
    version: '5.0.6',
    title: 'Day-Wise Question Chats & Coming Soon Games Tab',
    changes: [
      'Replaced the History tab and all filters with a streamlined Chats view grouping every completed question day by day alongside both partner answers and inline chat message history.',
      'Added a Games tab under Us previewing upcoming shared couple games.',
    ],
  },
  {
    version: '5.0.5',
    title: 'Native PWA Touch Swipe & Card-Only Discovery',
    changes: [
      'Rebuilt QuestionSwipeDeckModal card dragging with native non-passive touchmove listeners separated cleanly from outer stack depth transitions so mobile PWAs (Android & iOS) never cancel or hijack card swipes.',
      'Removed the Explore question-list tab so no prompt is revealed before swiping into Daily Challenge or one of the 10 pastel Themed Decks.',
    ],
  },
  {
    version: '5.0.4',
    title: 'DuoSync Pastel Candle Cards & Reliable Pointer Swipe',
    changes: [
      'Styled Themed Decks and the swipeable question card stack in Candle’s matte stacked layout using DuoSync’s existing Health, Cycle & Accent pastel shades (Pink, Sky Blue, Sleep Lilac, Steps Mint, Water Yellow, Cycle Teal & Coral Rose) with crisp dark ink.',
      'Rebuilt card swiping on direct window pointer events (pointermove/up/cancel with clean horizontal lock and zero Reduced Motion block) so cards swipe reliably left or right across mobile touch and desktop with zero 1-frame flicker.',
      'Removed the Active Prompts grid from the Us overview while keeping partner-waiting prompts at the front of Start Daily Challenge.',
    ],
  },
  {
    version: '5.0.3',
    title: 'Daily Challenge Pool, Fixed Swipe Physics & Warm Serif Font',
    changes: [
      'Replaced the fixed Daily 3 queue with a multi-card Start Daily Challenge stack (18+ balanced prompts where answering any 3 fulfills your daily goal and partner-answered cards appear first).',
      'Fixed card swipe physics with isolated per-card MotionValues so dismissed cards animate cleanly off-screen without freezing or pulling half-cut off the edge.',
      'Switched the entire Us module and card stack back to DuoSync’s dark surfaces and adaptive pink/blue accents, and added Warm Serif (Fraunces) as an optional font while keeping each user’s selected font by default.',
    ],
  },
  {
    version: '5.0.2',
    title: 'Candle-Style Us Decks & Jewel-Toned Swipe Cards',
    changes: [
      'Redesigned the Us home view with a serif us. header, amber Start Daily Challenge pill, 2-column Today tiles, and 10 vibrant 2-column themed Decks covering all collections and Intimacy levels.',
      'Redesigned the swipeable Question Card Stack with bold serif prompts on full jewel-toned cards, clean top-left prompts, bottom subcategory labels, direct "Write answer..." bar for Text/Photo prompts, and twin circular partner photos for Who’s More Likely.',
    ],
  },
  {
    version: '5.0.1',
    title: 'Us Tab, 2-Column Layout & Swipeable Question Deck',
    changes: [
      'Updated the 5-tab navigation bar (Health · Skin · Fits · Dates · Us) with matched outline SVGs and pastel-blue active state.',
      'Switched the Us overview and explore question cards to a responsive 2-column grid with a swipeable Question Deck (swipe left or right to ignore, tap Answer inline) covering Waiting, Daily 3, and Explore prompts.',
      'Added From/To date filters in Question History, direct Chat opening from completed question notifications, and inline photo previews inside Question chat threads.',
    ],
  },
  {
    version: '5.0.0',
    title: 'The Connection Update — Questions, Daily 3 & Streaks',
    changes: [
      'Added a dedicated 5th Questions navigation tab featuring Daily 3 shared prompts (refreshing at 12:00 AM IST), Explore across 7 curated collections (483 questions), and searchable Question History.',
      'Unlocked all 4 Intimacy & Desire levels (Soft, Romantic, Spicy, Deep Intimacy) immediately alongside Text, Who’s More Likely, and Google Drive Photo prompts.',
      'Added asynchronous partner reveal-on-open, pre-completion answer editing, automatic Chat conversation creation upon completion, privacy-safe push notifications with a dedicated toggle, and IST streaks with 1/month auto-recovery.',
      'Hardened Neon serverless performance by tuning WS connection pools, eliminating runtime DDL queries, skipping redundant silent-poll writes, and widening background polling intervals.',
    ],
  },
  {
    version: '4.5.4',
    title: 'Safe Header Add Placement, SVG Strip & Biometric First',
    changes: [
      'Moved the Safe Add (+) button into the top header directly beside the Close button, leaving the lower strip clean with Biometrics on the far left and icon-only Search, Sort, Filter, and Lock on the right.',
      'Defaulted Secret Safe to trigger Face ID / Fingerprint first automatically on enrolled devices, with silent fallback to the 4-digit passcode keypad.',
    ],
  },
  {
    version: '4.5.3',
    title: 'Reliable 24-Hour Completed Date Expiry',
    changes: [
      'Added a dedicated `completed_at` timestamp on upcoming dates so opening chat, updating notes, or converting to a memory no longer resets the 24-hour auto-hide timer.',
      'Added live visibility/interval checks in Upcoming Dates so completed entries clear on schedule even when the PWA stays open in the background.',
    ],
  },
  {
    version: '4.5.2',
    title: 'Calendar Completed Date Fix',
    changes: [
      'Excluded completed dates from the Upcoming indicator dot and planned counter inside the Our Month Couple Calendar.',
    ],
  },
  {
    version: '4.5.1',
    title: 'Secret Safe Private Notes & Biometric Quick-Unlock',
    changes: [
      'Added Face ID / Fingerprint device quick-unlock (WebAuthn + non-extractable local encryption) for Secret Safe while preserving the 4-digit passcode and instant background lock.',
      'Enabled zero-photo Private Notes & Love Letters directly inside Secret Safe (isolated via `is_safe` without touching your public Memories feed or requiring Drive).',
    ],
  },
  {
    version: '4.5.0',
    title: 'Our Month Couple Calendar & On This Day Throwbacks',
    changes: [
      'Added a unified Couple Monthly Calendar ("Our Month") right next to the Together counter in Dates, showing Upcoming Dates, Memories, and Anniversary milestones with tap-through agenda details.',
      'Added an automatic "On This Day" throwback banner at the top of Memories whenever a past memory matches today’s yearly or 1/3/6-month milestone.',
    ],
  },
  {
    version: '4.4.9',
    title: 'Safe Toolbar Layout & Photo Edit/Delete Precision',
    changes: [
      'Simplified the Memories Safe header to show only the Safe lock emblem, title, counts, and Close button, and placed Add, Search, Sort (Newest/Oldest/Title), Year Filter, and Lock in a dedicated bar directly underneath.',
      'Pinned exact photo IDs inside the lightbox and editor so editing, cropping, moving, or deleting a sorted or Safe photo always targets that exact photo rather than shifting onto a neighboring image or saving to another slot.',
      'Awaited photo deletion before updating gallery state, cleared stale browser/dimension caches on repeat edits, and added Safe folder/cover preservation to Drive duplicate cleanup.',
    ],
  },
  {
    version: '4.4.8',
    title: 'Secret Safe Mobile Opening & Modal Layer Fixes',
    changes: [
      'Fixed mobile/touch long-press on the Dates tab so native touch callouts no longer cancel opening Secret Safe, and ensured intercepted pointer releases never swallow the next tap.',
      'Fixed z-index stacking inside Safe so adding/editing Memories, Year filter, Lightbox, Photo Editor, and Toast notifications appear above Safe instead of behind it.',
      'Paused background auto-lock while the phone’s system photo picker is open inside Safe, added a retry state for connection drops, required a photo when creating a Safe Memory, and scoped Safe memory deletion so public photos on shared memories remain untouched.',
    ],
  },
  {
    version: '4.4.7',
    title: 'Concentric Border Radii & App-Switch Resume Hardening',
    changes: [
      'Applied true concentric border-radius proportions (inner = outer − padding − border) across nested cards, error/connection cards, confirm dialogs, Sheets, Settings sub-cards, Fit cards, Auth, and Dates.',
      'Isolated lazy modals/Safe/Inbox inside compact error boundaries, improved stale-chunk/hook resume recovery in AppErrorBoundary, and bumped the PWA service worker cache to evict older app shells cleanly.',
    ],
  },
  {
    version: '4.4.6',
    title: 'Full Memories Feature Parity Inside Secret Safe',
    changes: [
      'Secret Safe Memories now support every feature of main Memories: Edit Memory details, Sort (Custom / New to Old / Old to New / Randomize), drag Reorder, Photo Crop/Rotate/Flip, Captions, Safe Cover selection, Outfit linking, Chat, Search, and Year filtering.',
      'Added + Add directly inside Safe to create Memories and upload photos straight into your Google Drive Safe folder, while keeping long-press Move to Safe / Move back to Album seamless.',
    ],
  },
  {
    version: '4.4.5',
    title: 'Safe Memories Bento Grid & Full Memory Detail View',
    changes: [
      'Unlocked Secret Safe now mirrors the exact Date Memories Bento layout grouped by year, showing hidden photos inside their matching Memory cards.',
      'Tapping any Safe Memory opens the full Memory detail sheet with date/venue notes, sort controls, 2-column original-aspect masonry, and long-press Move back to Album.',
    ],
  },
  {
    version: '4.4.4',
    title: '4-Digit Safe Passcode Keypad & Date-Wise Grouping',
    changes: [
      'Upgraded the Secret Safe passcode screen with a custom 4-digit number keypad and animated PIN dots.',
      'Enforced strict 4-digit numeric passcodes across Safe setup, unlock, and Settings passcode reset.',
      'Grouped unlocked Safe photos cleanly by date (newest first) while keeping continuous lightbox navigation.',
    ],
  },
  {
    version: '4.4.3',
    title: 'Stealth Secret Safe Album & Google Drive Vault Sync',
    changes: [
      'Added a stealth Secret Safe Album accessible only by long-pressing the Dates tab, with zero visible Safe UI in normal Dates screens.',
      'Long-pressing any Memory photo lets you move it out of your album and into a private Safe subfolder inside that date’s Google Drive folder.',
      'Protected by a couple-shared password set on first long-press (resettable in Settings via your login password), with instant re-lock on close, tab switch, or app backgrounding.',
    ],
  },
  {
    version: '4.4.2',
    title: 'Full-System Audit, Smarter Sync & Photo Editor Reliability',
    changes: [
      'Fixed Photo Editor crop/rotate snap-back bugs with paired aspect ratio rotation (4:3 ↔ 3:4, 16:9 ↔ 9:16, 2:3 ↔ 3:2) and ref-stabilized image loading.',
      'Fixed Upcoming Dates auto-reopening old modals across tab switches, auto-hide completed upcoming dates after 24 hours, and defaulted same-day date reminders on.',
      'Switched sync and chat polling to smart idle-aware intervals (5-minute auto-pause + instant resume), reduced thumbnail payload sizes, and added stale DB row pruning.',
      'Settled partner date request notifications now display their status badge instead of stale buttons, alongside hardened cycle future-date guards, auth/form validation, and lazy multi-wave photo uploads.',
    ],
  },
  {
    version: '4.4.1',
    title: 'Sleep Clock Calculator, Landing Dates Chapter & Notification Polish',
    changes: [
      'Added a Bedtime & Wake-up clock mode toggle to the top right of the Health Sleep card using the 12h AM/PM wheel picker to compute and log sleep duration across midnight.',
      'Added Dates to the Hero orbit and a 4th Shared Dates showcase chapter on the Landing page with real-time scroll-scrubbed checklist ticks.',
      'Moved the Archive button to the top-right header in Activity, added pre-midnight (00:00–01:59) 2-hour date reminders, and included direct notification IDs on Care & Outfit push alerts.',
    ],
  },
  {
    version: '4.4.0',
    title: 'Startup Hook Hotfix & Clean App Resume',
    changes: [
      'Fixed a React hook order crash (#310) when transitioning from the boot loader into the dashboard after an app update check.',
    ],
  },
  {
    version: '4.3.9',
    title: 'Exact Notification Deep-Link & Partner Cycle Redirect Fixes',
    changes: [
      'Fixed Open Partner Cycle and push notification redirects so Health, Skin, Fits, and Cycle alerts always switch to the exact intended profile slot (self or partner) and open the Cycle tracker modal cleanly.',
      'Enabled /?open=health&cycle=1 and ?who=partner deep links in both app routing and Service Worker push click handling.',
    ],
  },
  {
    version: '4.3.8',
    title: 'Unified Settings Notifications, Seamless App Resume & Dates UI Fixes',
    changes: [
      'Consolidated all push, email, cycle, dates, skincare, fits, and chat notification settings into one expandable Notifications dropdown inside Account & Settings.',
      'Stopped automatic page reloads when switching between apps on mobile; replaced them with a gentle manual Update Available refresh pill and cleaned up Cycle log push debouncing.',
      'Upgraded Upcoming Dates checkboxes to animated squircle checkmarks, prevented photo sort dropdowns from opening the photo underneath, made Memory Add Photos full width, and aligned button hierarchy.',
    ],
  },
  {
    version: '4.3.7',
    title: 'Notification Preferences Dropdown, Date Reminders, Captions & Offline Sync',
    changes: [
      'Added a unified Notification Preferences dropdown inside Activity/Alerts to personalize device push and email toggles across Dates, Health Vitals, Cycle, Skincare, Fits, and Chat.',
      'Added Same-Day / 2-Hour-Before Upcoming Date reminders (IST), inline Accept/Suggest/Decline/Chat date actions in Activity, and pre-upload duplicate detection with multi-wave photo batching.',
      'Added photo captions & uploader attribution in Memories, persistent offline Health log recovery in localStorage, and clean surviving-partner/Drive cleanup on account deletion.',
    ],
  },
  {
    version: '4.3.6',
    title: 'Reliability Audit Fixes, Smart Drive Cleanup & Upload Guardrails',
    changes: [
      'Scoped Drive cleanup safely to workspace folders, exact MD5 duplicates, and app-created orphan files while preserving manually added Drive files.',
      'Deferred PWA auto-reloads while uploads or Drive migrations run, fixed upload queue lock races, and added transient health-log retry.',
      'Fixed scheduled idea guards, shared product edits, 8-photo wardrobe saves, future period prevention, SW offline caching, and compact Trash / Delete Permanently button rows.',
    ],
  },
  {
    version: '4.3.5',
    title: '50-Photo Batch Uploads & Unified Hold-to-Delete Controls',
    changes: [
      'Increased the Dates memory photo upload batch limit from 10 to 50 full-resolution images.',
      'Unified Delete Permanently with HoldToConfirmButton protection and clean side-by-side action rows across Drive cleanup and Dates.',
    ],
  },
  {
    version: '4.3.4',
    title: 'Permanent Date Delete & Google Drive Duplicate Cleanup',
    changes: [
      'Added explicit Move to Trash vs Delete Permanently actions across Dates memories, memory photos, date ideas, and planned dates.',
      'Fixed Google Drive duplicate uploads and orphans across Dates, Skincare, and Fits by locking concurrent folder/sync creation, checking existing folder files before upload, and cleaning Drive files when items or photos are replaced or deleted.',
      'Added Clean Up Drive Duplicates in Settings to merge duplicate folders, deduplicate identical copies across sections, and remove leftover unreferenced files.',
    ],
  },
  {
    version: '4.3.3',
    title: 'Dark Autofill Lock, Smooth KeyReveal Accent & Auto-Refresh Updates',
    changes: [
      'Blocked bright white browser :-webkit-autofill backgrounds across all dark password and form inputs.',
      'Resolved real hex accents inside PasswordInput KeyReveal transitions for crisp React Bits animation without flash.',
      'Added no-cache HTML revalidation and live version-check auto-refresh so installed PWAs always load the latest release.',
    ],
  },
  {
    version: '4.3.2',
    title: 'Exact KeyReveal Passwords, Stacked Chat Back & Background Work Locks',
    changes: [
      'Switched PasswordInput to persistent React Bits KeyReveal 4px dots and blur-up staggered characters across all password screens.',
      'Strictly stacked back layers so pressing Back inside a Chat or sub-view steps to All Chats and Dashboard without exiting the PWA.',
      'Added Web Locks and transient auto-resume so minimized Dates uploads and Drive migration keep running cleanly in the background.',
    ],
  },
  {
    version: '4.3.1',
    title: 'KeyReveal Passwords, Full Back Navigation & Background Task Alerts',
    changes: [
      'Upgraded all password inputs (Login, Sign Up, Reset Password, Change Password, Delete Account) with KeyReveal character blur/rise animations and 5s countdown timers.',
      'Enabled Escape, backdrop, and edge/header swipe-back navigation consistently across sheets, Cycle Studio, Routine Checklist, Notification Archive, Targets drawer, and Auth modal.',
      'Added live Service Worker background progress notifications for Dates uploads, Drive sync, and Drive migration plus completion Web Push alerts.',
    ],
  },
  {
    version: '4.3.0',
    title: 'Steady Bidirectional Cycle Scrubbing & Pure Calm Dissolve',
    changes: [
      'Upgraded Cycle Wheel drag to track smoothly forward and backward without React layout bounce or mobile touch interception.',
      'Switched partner toggle back to a pure calm opacity dissolve while keeping per-section zero-lag optimization.',
    ],
  },
  {
    version: '4.2.9',
    title: 'Smoother Partner Switch & Precision Cycle Ring Drag',
    changes: [
      'Eliminated Kavy/Sneha switching lag via per-section memoization and slow, fluid directional glide transitions.',
      'Fixed 90° coordinate offset on the Cycle Wheel ring for 1:1 smooth, understated hold-and-drag scrubbing.',
    ],
  },
  {
    version: '4.2.8',
    title: 'FoldSend Animations, Full-Ring Cycle Scrub & All-Phase Cycle Alerts',
    changes: [
      'Integrated React Bits FoldSend kinetic paper-plane send buttons across wear shares, fit suggestions, date invites, fit requests, care notes, and chat threads.',
      'Upgraded the full-screen Cycle Wheel so holding and dragging anywhere along the ring gives tactile spring lift, phase glow, haptic day ticks, and smooth badge gliding.',
      'Enabled daily partner cycle notifications across all cycle phases whenever she logs any flow (including spotting), tag, or note.',
    ],
  },
  {
    version: '4.2.7',
    title: 'Notification Archive Swipe, Smoother Switch & Radius Polish',
    changes: [
      'Added full-width device alert button and slow toggle-only dimming with zero screen dim.',
      'Added swipe Archive + Delete (20% past drawer threshold) and a header Archive toggle beside Notifications.',
      'Unified sibling Settings button radii, removed partner-switch double-fade jitter, and fixed CodeSlots mobile Backspace.',
    ],
  },
  {
    version: '4.2.6',
    title: 'React Bits Micro-Interactions & Concentric Geometry',
    changes: [
      'Integrated KeyReveal invite codes, 3D inertial TimeWheel, swinging BellToggle alerts, and gliding GlideSelect menus.',
      'Upgraded notifications with SwipeRow, partner pairing with CodeSlots, toggles with SquishSwitch, and safety actions with liquid HoldButton.',
      'Standardized concentric border radii across nested UI surfaces and verified all Save button labels.',
    ],
  },
  {
    version: '4.2.5',
    title: 'Cleaner, Concise UI Copy',
    changes: [
      'Trimmed verbose subtitles, helper hints, and redundant descriptions across Settings, Dates, Fits, Skin, and Sign In.',
    ],
  },
  {
    version: '4.2.4',
    title: 'Silky Gallery Reorder, Photo Sorting & 5-Second Hold Safety',
    changes: [
      'Added Custom Order, New to Old, Old to New, and Randomize sorting options to Dates photo galleries.',
      'Rebuilt masonry reorder with stable DOM positioning so sibling photos glide slowly and smoothly with zero flicker or jitter.',
      'Updated Hold-to-Confirm destructive action timer to 5 seconds.',
    ],
  },
  {
    version: '4.2.3',
    title: 'Animated Password Reveal, Top Hold Notices & Progress Banner',
    changes: [
      'Added ease-in-out password Eye toggle with slow character pop animation on Sign In, Sign Up, Reset & Change Password.',
      'Simplified destructive button labels (Unlink, Disconnect, Delete Account) with top Hold-to-Confirm notices on tap.',
      'Replaced checklist swipe helper text with an animated completion progress bar and capitalized weekday labels.',
    ],
  },
  {
    version: '4.2.2',
    title: 'Version Notes Preview & Refined Hold Animations',
    changes: [
      'Added an info preview button beside the app version to view release highlights inside Settings.',
      'Removed countdown numbers from hold-to-confirm buttons and added a smooth luminous progress sweep with radial pulse.',
    ],
  },
  {
    version: '4.2.1',
    title: 'Pinterest Masonry Gallery, Softer Swipes & Hold Confirmations',
    changes: [
      '2-column Pinterest masonry gallery in Dates preserving original photo ratios with drag-to-reorder.',
      'Edge-free feathered checklist swipe animation with slow progressive soft blur and micro-interactions.',
      'Collapsible Settings Google Drive tools dropdown and hold-to-confirm safety controls.',
    ],
  },
  {
    version: '4.2.0',
    title: 'In-Place Dates Fit Creation & Custom Gallery Arrangements',
    changes: [
      'Create new Fits (and new closet pieces) directly inside Upcoming Dates and Memories.',
      'Preserved multi-outfit support and side-by-side 2×2 Fits cards across both Memories and Planned Dates.',
    ],
  },
  {
    version: '4.1.9',
    title: 'Soft-Blur Checklist & Bottom Remind Tomorrow Tray',
    changes: [
      'Moved Remind Tomorrow items cleanly out of active checklist rows into a dedicated bottom tray.',
      'Individual rounded routine cards with linear swipe mechanics (zero tilt).',
    ],
  },
  {
    version: '4.1.8',
    title: 'Google Drive Migration, Folder Sync & Dates Navigation',
    changes: [
      'Zero-downtime Google Drive account migration with per-file verification before switching.',
      'Automatic folder organization for Skincare/Haircare and Fits with SHA-256 deduplication.',
      'Consistent swipe-back gestures and Back navigation across Dates sheets, lightbox, and editor.',
    ],
  },
  {
    version: '4.0.0',
    title: 'Shared Dates Space & Smart Reminders',
    changes: [
      'Launched Memories, Upcoming Dates (with Surprise Mode, .ics export & IST alerts), and Date Ideas.',
      'Private shared Google Drive photo storage with built-in crop/rotate photo editor.',
    ],
  },
];
