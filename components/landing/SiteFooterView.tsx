import Link from "next/link";
import { displayFont } from "./fonts";
import { natalAtual } from "@/components/natal/epoca";
import { HUB_URL } from "@/lib/hub-url";
import { CLUBE } from "@/clube.config";

/** Rodapé partilhado pelas páginas públicas. O link do hub só aparece se o clube estiver ligado a ele. */
export function SiteFooterView({ hubLigado }: { hubLigado: boolean }) {
  return (
    // No Natal há mais espaço em baixo, para o interruptor não tapar o rodapé.
    <footer className={`bg-blue-950 pt-12 text-blue-200/70 ${natalAtual() ? "pb-20" : "pb-12"}`}>
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-8 px-4 sm:px-6 md:flex-row lg:px-8">
        <div className="flex items-center gap-3">
          <img
            src={CLUBE.imagens.logo}
            alt="Logo"
            className="h-10 w-auto shrink-0 drop-shadow-[0_2px_8px_rgba(250,204,21,.25)]"
          />
          <span
            className={`${displayFont.className} text-lg font-extrabold text-white`}
          >
            {CLUBE.nomeCurto}
          </span>
        </div>
        <div className="flex flex-wrap justify-center gap-x-8 gap-y-3 text-sm">
          <Link href="/" className="transition-colors hover:text-yellow-300">
            Início
          </Link>
          <Link
            href="/contacts"
            className="transition-colors hover:text-yellow-300"
          >
            Contactos
          </Link>
          {hubLigado && (
            <a
              href={HUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-yellow-300"
            >
              Desbravadores Portugal
            </a>
          )}
        </div>
        <div className="text-center text-xs md:text-right">
          © {new Date().getFullYear()} {CLUBE.nomeCompleto}.
          <br className="md:hidden" />{" "}
          <span className="text-yellow-300/80">Aventura • Amizade • Fé</span>
        </div>
      </div>
    </footer>
  );
}
