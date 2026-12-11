import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 8) {
    throw new Error("Defina ADMIN_EMAIL e ADMIN_PASSWORD forte (mín. 8) no .env");
  }
  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.user.upsert({
    where: { email },
    update: { passwordHash },
    create: { email, passwordHash, name: "Admin" },
  });

  await prisma.paymentSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", mockPayments: false },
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

  console.log(`Admin pronto: ${email}`);
  console.log("PaymentSettings default com mockPayments=false.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
