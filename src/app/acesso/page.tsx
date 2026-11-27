import { Card } from "@/components/ui";

export default function AcessoPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="max-w-lg text-center">
        <div className="text-xs tracking-[0.2em] text-[#9dff14] uppercase">Acesso</div>
        <h1 className="mt-2 text-2xl font-semibold text-white">Pagamento em breve</h1>
        <p className="mt-3 text-sm text-white/60">
          A cobrança automática via AmploPay (PIX) entra na próxima fase. Por enquanto o
          acesso é liberado manualmente pelo painel HOT Ops.
        </p>
      </Card>
    </div>
  );
}
