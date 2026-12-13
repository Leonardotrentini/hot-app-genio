import { Sidebar } from "@/components/Sidebar";
import { ModeloProvider, ModeloScope } from "@/components/modelo-context";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <ModeloProvider>
      <div className="min-h-screen lg:flex">
        <Sidebar />
        <main className="min-w-0 flex-1">
          <div className="animate-fade-in mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 md:py-8 lg:px-10 lg:py-10">
            <ModeloScope>{children}</ModeloScope>
          </div>
        </main>
      </div>
    </ModeloProvider>
  );
}
