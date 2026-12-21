// Contactos públicos do clube: um só sítio. A página /contacts mostra-os e o Hub Nacional
// lê a morada (e os contactos) em /api/hub/clube para pôr o clube no mapa. Muda aqui e
// muda nos dois (o hub apanha a mudança na sincronização seguinte, até 1 hora).
export const CLUB_INFO = {
  /** Morada da sede, onde o clube se reúne. */
  address: 'Av. Defensores de Chaves 23, Abrantes',
  email: 'direcao.desbravadores.abrantes@gmail.com',
  instagram: 'https://www.instagram.com/desbravadores.abrantes/',
  youtube: 'https://www.youtube.com/@DesbravadoresdeAbrantes',
  whatsapp: 'https://chat.whatsapp.com/IfZxTuAswraCibvmg6PApu',
} as const
