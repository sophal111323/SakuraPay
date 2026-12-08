import type { Metadata } from 'next';
import { AppProviders } from '../components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'SakuraPay — ប្រព័ន្ធទូទាត់ប្រាក់សម្រាប់អាជីវករ',
  description:
    'ប្រព័ន្ធច្រកទូទាត់ប្រាក់ពហុអាជីវករទំនើប រហ័ស និងអាចផ្ទៀងផ្ទាត់បានពិតប្រាកដនៅកម្ពុជា។',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="km">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Kantumruy+Pro:ital,wght@0,300..700;1,300..700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-sakura-bg font-sans text-sakura-text">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
