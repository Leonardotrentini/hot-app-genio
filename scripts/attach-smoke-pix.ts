import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const code =
    "00020126870014br.gov.bcb.pix2565pix.basspago.com.br/qr/v3/at/1113639d-6d72-4fd5-b4a2-816ddb33f28a5204000053039865802BR5919WELLS_INFRATEC_LTDA6009GUARATUBA62070503***630432F7";

  const order = await prisma.order.update({
    where: { id: "cmwycdg0m0004ul98aw1goyia" },
    data: {
      amplopayId: "cmwycebw046rz01omjl3lcypn",
      pixCopyPaste: code,
      provider: "amplopay",
      status: "pending",
      amountCents: 250,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    },
  });

  console.log(
    JSON.stringify(
      {
        id: order.id,
        amplopayId: order.amplopayId,
        status: order.status,
        amountCents: order.amountCents,
        pixPreview: order.pixCopyPaste?.slice(0, 60),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
