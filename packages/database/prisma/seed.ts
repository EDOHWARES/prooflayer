import { randomBytes, scryptSync } from 'node:crypto';
import { prisma } from '../src/index.js';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

async function main() {
  console.log('Seeding explicitly labeled Prooflayer sample/demo workspace...');

  const demoEmail = 'demo@prooflayer.dev';
  let user = await prisma.user.findUnique({ where: { email: demoEmail } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: demoEmail,
        name: 'Prooflayer Demo Engineer',
        passwordHash: hashPassword('ProoflayerDemo#2026'),
        isDemo: true,
        themePreference: 'dark',
      },
    });
  }

  let org = await prisma.organization.findUnique({ where: { slug: 'prooflayer-sample-org' } });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        name: 'Prooflayer Sample Workspace (Demo)',
        slug: 'prooflayer-sample-org',
        memberships: {
          create: {
            userId: user.id,
            role: 'OWNER',
          },
        },
      },
    });
  }

  const existingProject = await prisma.project.findFirst({
    where: { organizationId: org.id, slug: 'sample-node-api' },
  });

  if (!existingProject) {
    await prisma.project.create({
      data: {
        organizationId: org.id,
        name: 'Sample Next.js + Express Storefront (Demo)',
        slug: 'sample-node-api',
        description:
          'Explicitly labeled sample project demonstrating Prooflayer security tracking. Run a real ZIP, GitHub, CLI, or Live URL scan to generate verified findings.',
        defaultBranch: 'main',
        isDemo: true,
        detectedStack: {
          languages: ['TypeScript', 'JavaScript'],
          frameworks: ['Next.js', 'Express'],
          packageManagers: ['pnpm'],
        },
      },
    });
  }

  console.log('Demo seed complete: demo@prooflayer.dev / ProoflayerDemo#2026');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

