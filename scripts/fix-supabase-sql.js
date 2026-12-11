const fs = require("fs");
let q = fs.readFileSync("prisma/supabase-init.sql", "utf8");

q = q.replace(
  /DEFAULT 'Ol[^']*obter acesso\.'/,
  "DEFAULT 'Ola! Bem-vindo. Use o botao abaixo para obter acesso.'",
);

const start = q.indexOf('CREATE TABLE "PixSettings"');
const end = q.indexOf('CONSTRAINT "PixSettings_pkey"', start);
if (start < 0 || end < 0) {
  console.error("PixSettings block not found", { start, end });
  process.exit(1);
}
const endBlock = q.indexOf(");", end) + 2;
const replacement = `CREATE TABLE "PixSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "humanizedMode" BOOLEAN NOT NULL DEFAULT false,
    "disableQr" BOOLEAN NOT NULL DEFAULT false,
    "instructionMessage" TEXT NOT NULL DEFAULT 'PIX - Pagamento. Plano: {plan}. Valor: R$ {value}. Expira em {minutes} minutos.',
    "copyLabel" TEXT NOT NULL DEFAULT 'Codigo PIX (Copia e Cola):',
    "verifyButton" TEXT NOT NULL DEFAULT 'Verificar Pagamento',
    "copyButton" TEXT NOT NULL DEFAULT 'Copiar codigo PIX',
    "expireMessage" TEXT NOT NULL DEFAULT 'Este codigo expira em {minutes} minutos',

    CONSTRAINT "PixSettings_pkey" PRIMARY KEY ("id")
);`;

q = q.slice(0, start) + replacement + q.slice(endBlock);
fs.writeFileSync("prisma/supabase-init.sql", q, "utf8");
console.log({
  ola: q.includes("Ola!"),
  pix: q.includes("Codigo PIX"),
  len: q.length,
});
