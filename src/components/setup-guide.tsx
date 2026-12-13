import { Card } from "@/components/ui";

export function BotSetupGuide() {
  return (
    <Card className="border-accent/20 bg-accent/5">
      <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em] text-white">Como criar o bot</h2>
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-white/75">
        <li>
          Abra o Telegram e fale com{" "}
          <a
            className="text-accent underline-offset-2 hover:underline"
            href="https://t.me/BotFather"
            target="_blank"
            rel="noreferrer"
          >
            @BotFather
          </a>
          .
        </li>
        <li>
          Envie <code className="rounded bg-black/40 px-1.5 py-0.5 text-accent">/newbot</code>.
        </li>
        <li>Escolha um nome de exibição (ex.: Previas VIP) e um username terminando em{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-accent">bot</code>{" "}
          (ex.: <code className="rounded bg-black/40 px-1.5 py-0.5">previas_vip_bot</code>).
        </li>
        <li>
          O BotFather devolve um <strong className="text-white">token</strong> no formato{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5">123456789:AAH...</code>. Copie inteiro.
        </li>
        <li>
          Cole o token no formulário ao lado, dê um nome interno e clique em{" "}
          <strong className="text-white">Conectar bot</strong>.
        </li>
        <li>
          Em localhost, rode no terminal{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-accent">
            npm run telegram:poll
          </code>{" "}
          para o bot responder sem túnel. Em produção (Vercel/HTTPS) o webhook registra sozinho.
        </li>
      </ol>
      <p className="mt-3 text-xs text-white/45">
        Dica: se já tiver um bot, use <code className="rounded bg-black/40 px-1">/token</code> no
        BotFather para gerar um token novo (e invalide o antigo se vazou).
      </p>
    </Card>
  );
}

export function ChannelSetupGuide() {
  return (
    <Card className="border-accent/20 bg-accent/5">
      <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em] text-white">Como criar e vincular o canal</h2>
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-white/75">
        <li>
          No Telegram: <strong className="text-white">Novo canal</strong> → nome (ex.: previas -
          teste) → público ou privado.
        </li>
        <li>
          Abra o canal → <strong className="text-white">Administradores</strong> → adicione o seu
          bot como admin (pode convidar membros / gerenciar links).
        </li>
        <li>
          <strong className="text-white">Forma fácil (recomendada):</strong> com o bot já
          conectado no HOT Ops, envie no canal a mensagem{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-accent">/vincular</code>{" "}
          (como admin). O painel grava o Chat ID sozinho.
        </li>
        <li>
          <strong className="text-white">Forma manual:</strong> descubra o Chat ID (começa com{" "}
          <code className="rounded bg-black/40 px-1">-100</code>) com{" "}
          <a
            className="text-accent underline-offset-2 hover:underline"
            href="https://t.me/userinfobot"
            target="_blank"
            rel="noreferrer"
          >
            @userinfobot
          </a>{" "}
          /{" "}
          <a
            className="text-accent underline-offset-2 hover:underline"
            href="https://t.me/getidsbot"
            target="_blank"
            rel="noreferrer"
          >
            @getidsbot
          </a>{" "}
          ou encaminhando uma postagem do canal para esses bots. Cole o ID no formulário.
        </li>
        <li>
          Você também pode colar o <strong className="text-white">link de convite</strong>{" "}
          (<code className="rounded bg-black/40 px-1">https://t.me/+...</code>) no campo de link —
          útil para referência até o Chat ID definitivo entrar.
        </li>
        <li>
          Em <strong className="text-white">Planos</strong>, associe o canal ao produto para a
          entrega automática após o PIX.
        </li>
      </ol>
      <p className="mt-3 text-xs text-white/45">
        Sem o bot como admin, invite links e kick por expiração não funcionam.
      </p>
    </Card>
  );
}
