import type { Metadata } from 'next';
import { AdminProviders } from '../components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'SakuraPay Admin — ការគ្រប់គ្រង និងតាមដានប្រព័ន្ធ',
  description: 'ផ្ទាំងគ្រប់គ្រងប្រព័ន្ធដាច់ដោយឡែកសម្រាប់ SakuraPay។',
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({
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
        <AdminProviders>{children}</AdminProviders>
      </body>
    </html>
  );
}
