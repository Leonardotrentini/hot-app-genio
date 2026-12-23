/**
 * Troca a senha de um usuário do painel. A senha é digitada aqui, não aparece na tela e não fica em arquivo.
 * Uso: npx tsx --env-file=.env scripts/trocar-senha.ts email@do.painel
 */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const MIN = 12;
const prisma = new PrismaClient();
// o readline escreve na tela cada tecla digitada: esta saída descarta tudo
const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, ok) => ok() }), terminal: true });
rl.on("SIGINT", () => {
  console.log("\nCancelado. Nada mudou.");
  process.exit(1);
});
const linhas = rl[Symbol.asyncIterator]();

async function perguntar(texto: string) {
  process.stdout.write(texto);
  const { value } = await linhas.next();
  process.stdout.write("\n");
  return String(value ?? "");
}

async function main() {
  const email = process.argv[2]?.trim();
  if (!email) throw new Error("Informe o e-mail: npx tsx --env-file=.env scripts/trocar-senha.ts email@do.painel");
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`Nenhum usuário com o e-mail ${email} neste banco`);

  console.log(`Banco: ${new URL(process.env.DATABASE_URL!).hostname}`);
  console.log(`Usuário: ${email}`);
  const senha = await perguntar(`Senha nova (mínimo ${MIN} caracteres, não aparece ao digitar): `);
  if (senha.length < MIN) throw new Error(`A senha precisa ter pelo menos ${MIN} caracteres. Nada mudou.`);
  if (Buffer.byteLength(senha) > 72) throw new Error("A senha passa do limite de 72 bytes. Nada mudou.");
  if ((await perguntar("Repita a senha nova: ")) !== senha) throw new Error("As senhas não são iguais. Nada mudou.");

  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(senha, 10) } });
  console.log("Senha trocada. A antiga não funciona mais.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    rl.close();
    await prisma.$disconnect();
  });
