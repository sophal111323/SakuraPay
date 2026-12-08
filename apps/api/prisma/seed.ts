import { hash } from '@node-rs/argon2';
import { AdminRole, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const defaultSettings = [
    {
      key: 'platform.supported_currencies',
      value: ['USD', 'KHR'],
      isEncrypted: false,
    },
    {
      key: 'platform.payment_default_ttl_seconds',
      value: 900,
      isEncrypted: false,
    },
    {
      key: 'platform.transaction_limits',
      value: {
        USD: { min: '0.01', max: '10000.00' },
        KHR: { min: '100', max: '40000000' },
      },
      isEncrypted: false,
    },
    {
      key: 'platform.maintenance_mode',
      value: false,
      isEncrypted: false,
    },
  ];

  for (const item of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: item.key },
      update: { value: item.value },
      create: item,
    });
  }

  // Optional environment-driven Admin bootstrap (never hardcodes secrets in code)
  const adminEmail = process.env['ADMIN_BOOTSTRAP_EMAIL']?.trim().toLowerCase();
  const adminPassword = process.env['ADMIN_BOOTSTRAP_PASSWORD'];
  if (adminEmail && adminPassword && adminPassword.length >= 10) {
    const passwordHash = await hash(adminPassword, {
      algorithm: 2,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await prisma.adminUser.upsert({
      where: { email: adminEmail },
      update: { passwordHash, isActive: true, role: AdminRole.SUPER_ADMIN },
      create: {
        email: adminEmail,
        fullName: 'Platform Super Administrator',
        passwordHash,
        role: AdminRole.SUPER_ADMIN,
      },
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error('Seed failed:', error);
    await prisma.$disconnect();
    process.exit(1);
  });
