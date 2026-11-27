import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.ADMIN_EMAIL || "admin@local.dev";
  const password = process.env.ADMIN_PASSWORD || "admin123";
  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.user.upsert({
    where: { email },
    update: { passwordHash },
    create: { email, passwordHash, name: "Admin" },
  });

  await prisma.paymentSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", mockPayments: true },
  });

  await prisma.pixSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });

  if ((await prisma.plan.count()) === 0) {
    await prisma.plan.createMany({
      data: [
        { name: "7 dias", priceCents: 1990, durationDays: 7, billingType: "one_time" },
        { name: "30 dias", priceCents: 4990, durationDays: 30, billingType: "one_time" },
        { name: "Vitalício", priceCents: 14990, durationDays: 3650, billingType: "one_time" },
      ],
    });
  }

  console.log(`Admin pronto: ${email} / ${password}`);
  console.log("Pagamentos em modo MOCK (AmploPay). Configure em Pagamentos.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
