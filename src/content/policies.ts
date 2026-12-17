// Plain-language policy text shown in Account & Settings. Every statement here describes what the code does today:
// update it whenever data handling, sharing, deletion or third-party services change.

export interface Policy {
  title: string;
  sections: { heading: string; body: string }[];
}

export const POLICIES_UPDATED = '17 December 2026';

export const POLICIES: Record<'privacy' | 'terms', Policy> = {
  privacy: {
    title: 'Privacy Policy',
    sections: [
      {
        heading: 'What DuoSync stores',
        body: 'Your email address, a one-way hash of your password, your display name, dashboard choice and profile photo. Also what you add: health logs and goals, care products with their purchase details, routines, wardrobe items, outfits, photos, notes and notifications.',
      },
      {
        heading: 'What your partner can see',
        body: 'Once linked, your partner can view your profile, goals, health logs and notes, care products (including prices, stores and order references), routines, wardrobe and outfits. Items marked as shared can be edited by both of you. Unlinking ends this access.',
      },
      {
        heading: 'Where it is kept',
        body: 'The app is hosted on Vercel. Data is stored in a Neon Postgres database, and personal care / outfit photos in private Neon Object Storage, shown through links that expire. If you choose to connect a shared Google Drive for Dates memories, photos are stored privately inside a DuoSync Memories folder in that Google Drive (accessed using Google’s restricted drive.file permission, only for files created by DuoSync). Fonts load from Google Fonts. If email is switched on, Resend delivers account messages.',
      },
      {
        heading: 'Sign-in and security',
        body: 'A secure cookie keeps you signed in, and your browser remembers a few display preferences. We record your browser type with each session, and your email or IP address to limit repeated attempts.',
      },
      {
        heading: 'Selling and advertising',
        body: 'We do not sell your personal data, and the app contains no advertising or analytics trackers.',
      },
      {
        heading: 'Deleting your data',
        body: 'Deleting your account in Danger Zone removes your account, the data you own and your photos. Your partner’s account and data stay. Records used to limit repeated attempts, and database backups kept by our provider, are not removed at the same moment.',
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    sections: [
      {
        heading: 'Using DuoSync',
        body: 'DuoSync is a private space for two people to track health, care products and outfits. By using it you agree to these terms.',
      },
      {
        heading: 'Your account',
        body: 'Use your own email address, keep your password private and do not share your account. You are responsible for what is done with it.',
      },
      {
        heading: 'Linking with a partner',
        body: 'Share your invite code only with the person you want to link with, because linking lets them see your information. A space holds two people. Either of you can unlink at any time.',
      },
      {
        heading: 'Your content',
        body: 'What you add remains yours. Only upload photos and information you have the right to use. DuoSync stores and displays it to provide the service.',
      },
      {
        heading: 'Fair use',
        body: 'Do not try to access another person’s account or data, disrupt the service or use it for anything unlawful.',
      },
      {
        heading: 'Not medical advice',
        body: 'Health figures, goals, expiry dates and reminders are for personal tracking only. They are not medical advice. Check product labels and speak to a qualified professional about health concerns.',
      },
      {
        heading: 'Availability and changes',
        body: 'DuoSync is provided as it is, without a promise that it will always be available or free of errors. Features and these terms may change; the date above shows the latest version. You can stop using it and delete your account whenever you like.',
      },
    ],
  },
};
