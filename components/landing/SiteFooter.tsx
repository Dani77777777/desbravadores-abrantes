import { hubLigado } from "@/lib/hub-ligado";
import { SiteFooterView } from "./SiteFooterView";

/** Rodapé das páginas de servidor. Nos componentes de cliente usa-se o SiteFooterView. */
export async function SiteFooter() {
  return <SiteFooterView hubLigado={await hubLigado()} />;
}
