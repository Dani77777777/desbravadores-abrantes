import type { CSSProperties, ReactNode } from 'react'
import { Crown } from 'lucide-react'
import { displayFont } from '@/components/landing/fonts'
import {
  RETRO_SIZES,
  SECTION_LABELS,
  shortName,
  type HighlightPerson,
  type RetroAward,
  type RetroFormat,
  type RetroSlide,
} from '@/utils/ranking-seasons'
import { CLUBE } from '@/clube.config'

// Uma imagem da retrospetiva, em tamanho real (1080×1350 ou 1080×1920).
// Só estilos inline: é capturada pelo html-to-image, como as imagens de partilha
// dos eventos. Cores do site: azul-escuro, dourado e as cores das classes.

const C = {
  navy: '#172554',
  navyDeep: '#0b1433',
  gold: '#facc15',
  goldSoft: '#fde68a',
  goldDeep: '#f59e0b',
  white: '#ffffff',
  muted: 'rgba(219,234,254,0.72)',
  faint: 'rgba(219,234,254,0.45)',
  card: 'rgba(255,255,255,0.07)',
  line: 'rgba(255,255,255,0.12)',
}

const SECTION_COLORS: Record<string, string> = {
  rebentos: '#059669',
  ticoes: '#991b1b',
  exploradores: '#eab308',
  companheiros: '#2563eb',
  embaixadores: '#64748b',
  lideres: '#7c3aed',
}

const PODIUM = [
  { ring: C.gold, pedestal: `linear-gradient(180deg, ${C.goldSoft}, ${C.goldDeep})`, text: '#451a03', height: 300, avatar: 230 },
  { ring: '#cbd5e1', pedestal: 'linear-gradient(180deg, #f1f5f9, #94a3b8)', text: '#1e293b', height: 220, avatar: 180 },
  { ring: '#fb923c', pedestal: 'linear-gradient(180deg, #fdba74, #b45309)', text: '#431407', height: 160, avatar: 180 },
]

const DISPLAY = displayFont.style.fontFamily
const BODY = '"Inter", "Helvetica Neue", Arial, sans-serif'
const SITE_URL = CLUBE.siteHost
const nf = new Intl.NumberFormat('pt-PT')

export type RetroSlideProps = {
  slide: RetroSlide
  year: number
  format: RetroFormat
  index: number
  total: number
  /** user_id → data URL da foto (já descarregada, para a captura não falhar). */
  avatars: Record<string, string>
  hidePhotos: boolean
  logoDataUrl: string
  /** Pré-visualização da época aberta (ainda não fechada). */
  provisional?: boolean
}

function PersonAvatar({ person, size, ring, avatars, hidePhotos }: {
  person: HighlightPerson
  size: number
  ring?: string
  avatars: Record<string, string>
  hidePhotos: boolean
}) {
  const src = hidePhotos ? '' : avatars[person.user_id] ?? ''
  const initial = (person.name ?? '?').trim().charAt(0).toUpperCase() || '?'
  const box: CSSProperties = {
    width: size, height: size, borderRadius: 999, flexShrink: 0, overflow: 'hidden',
    boxShadow: ring ? `0 0 0 ${Math.max(4, size * 0.045)}px ${ring}, 0 ${size * 0.08}px ${size * 0.25}px rgba(0,0,0,0.4)` : undefined,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  }
  if (src) {
    return (
      <div style={box}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </div>
    )
  }
  return (
    <div style={{ ...box, background: `linear-gradient(135deg, #1e3a8a, ${C.navy})`, color: C.gold, fontFamily: DISPLAY, fontWeight: 800, fontSize: size * 0.44 }}>
      {initial}
    </div>
  )
}

function SectionPill({ section, size = 22 }: { section?: string | null; size?: number }) {
  const label = SECTION_LABELS[section ?? '']
  if (!label) return null
  return (
    <span style={{
      display: 'inline-block', alignSelf: 'flex-start', background: SECTION_COLORS[section!], color: C.white, borderRadius: 999,
      padding: `${size * 0.25}px ${size * 0.7}px`, fontSize: size, fontWeight: 800, letterSpacing: size * 0.06,
      textTransform: 'uppercase', fontFamily: BODY,
    }}>
      {label}
    </span>
  )
}

function Frame({ year, format, index, total, logoDataUrl, provisional, title, kicker, children }: {
  year: number
  format: RetroFormat
  index: number
  total: number
  logoDataUrl: string
  provisional?: boolean
  title?: string
  kicker?: string
  children: ReactNode
}) {
  const { width, height } = RETRO_SIZES[format]
  const story = format === 'story'
  return (
    <div style={{
      width, height, position: 'relative', overflow: 'hidden', boxSizing: 'border-box',
      fontFamily: BODY, color: C.white,
      background: `radial-gradient(60% 35% at 50% 0%, rgba(250,204,21,0.28), transparent 70%),
                   radial-gradient(50% 40% at 0% 55%, rgba(99,102,241,0.30), transparent 70%),
                   radial-gradient(50% 40% at 100% 85%, rgba(239,68,68,0.18), transparent 70%),
                   linear-gradient(180deg, ${C.navy}, ${C.navyDeep})`,
      display: 'flex', flexDirection: 'column',
      padding: story ? '110px 80px 90px' : '70px 72px 60px',
    }}>
      {/* grelha subtil, como no Ranking */}
      <div style={{
        position: 'absolute', inset: 0, opacity: 0.06, pointerEvents: 'none',
        backgroundImage: 'linear-gradient(rgba(255,255,255,.9) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.9) 1px, transparent 1px)',
        backgroundSize: '54px 54px',
      }} />

      {/* cabeçalho */}
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 22 }}>
        {logoDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoDataUrl} alt="" style={{ width: 76, height: 76, objectFit: 'contain' }} />
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 22, fontWeight: 800, letterSpacing: 5, textTransform: 'uppercase', color: C.gold }}>
            Retrospetiva {year}
          </span>
          <span style={{ fontSize: 24, fontWeight: 600, color: C.muted }}>{CLUBE.nome}</span>
        </div>
        {provisional && (
          <span style={{ marginLeft: 'auto', fontSize: 20, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: C.navyDeep, background: C.gold, borderRadius: 999, padding: '8px 18px' }}>
            Até agora
          </span>
        )}
      </div>

      {(title || kicker) && (
        <div style={{ position: 'relative', marginTop: story ? 90 : 54 }}>
          {kicker && <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: 6, textTransform: 'uppercase', color: C.gold }}>{kicker}</div>}
          {title && (
            <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 92 : 80, lineHeight: 0.98, letterSpacing: -1, marginTop: 10 }}>
              {title}
            </div>
          )}
          <div style={{ width: 110, height: 8, borderRadius: 8, background: C.gold, marginTop: 26 }} />
        </div>
      )}

      <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: 0, padding: '28px 0' }}>
        {children}
      </div>

      {/* rodapé */}
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 22, fontWeight: 700, color: C.faint }}>
        <span>{SITE_URL}</span>
        {total > 1 && <span>{index + 1} / {total}</span>}
      </div>
    </div>
  )
}

function Cover(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'cover' }> }) {
  const { slide, year, format, avatars, hidePhotos } = props
  const story = format === 'story'
  const podium = slide.podium
  const order = [1, 0, 2].filter((i) => i < podium.length)
  return (
    <Frame {...props}>
      <div style={{ textAlign: 'center', marginTop: story ? 40 : 10 }}>
        <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: 10, textTransform: 'uppercase', color: C.gold }}>A época em resumo</div>
        <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 210 : 180, lineHeight: 0.9, letterSpacing: -4, marginTop: 14 }}>
          Época <span style={{ color: C.gold }}>{year}</span>
        </div>
      </div>

      {podium.length > 0 ? (
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 26, marginTop: story ? 140 : 70 }}>
          {order.map((place) => {
            const e = podium[place]
            const st = PODIUM[place]
            const scale = story ? 1 : 0.82
            return (
              <div key={e.user_id} style={{ width: 290, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                {place === 0 && <Crown style={{ width: 72 * scale, height: 72 * scale, marginBottom: 10, color: C.gold, fill: C.gold }} />}
                <PersonAvatar person={e} size={st.avatar * scale} ring={st.ring} avatars={avatars} hidePhotos={hidePhotos} />
                <div style={{ marginTop: 22, fontSize: 36, fontWeight: 800, textAlign: 'center', lineHeight: 1.1, maxWidth: 290, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {shortName(e.name)}
                </div>
                <div style={{ marginTop: 6, fontSize: 26, fontWeight: 800, color: C.goldSoft }}>{nf.format(e.score)} pontos</div>
                <div style={{
                  marginTop: 18, width: '100%', height: st.height * scale, borderRadius: '26px 26px 0 0', background: st.pedestal,
                  display: 'flex', justifyContent: 'center', paddingTop: 12, boxShadow: 'inset 0 3px 0 rgba(255,255,255,.55)',
                }}>
                  <span style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 96 * scale, color: st.text, lineHeight: 1 }}>{place + 1}</span>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div style={{ textAlign: 'center', marginTop: 80, fontSize: 34, color: C.muted }}>Ainda ninguém pontuou nesta época.</div>
      )}
    </Frame>
  )
}

function Top10(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'top10' }> }) {
  const { slide, format, avatars, hidePhotos } = props
  const story = format === 'story'
  const rowH = story ? 106 : 70
  return (
    <Frame {...props} kicker="Classificação final" title="Top 10 da época">
      <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 16 : 8 }}>
        {slide.entries.map((e, i) => (
          <div key={e.user_id} style={{
            display: 'flex', alignItems: 'center', gap: 24, height: rowH, padding: '0 28px', borderRadius: 26,
            background: i < 3 ? 'rgba(250,204,21,0.14)' : C.card, boxShadow: `inset 0 0 0 2px ${i < 3 ? 'rgba(250,204,21,0.45)' : C.line}`,
          }}>
            <span style={{ width: 60, fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 50 : 38, color: i < 3 ? C.gold : C.faint, textAlign: 'center' }}>{e.rank}</span>
            <PersonAvatar person={e} size={rowH - (story ? 26 : 18)} avatars={avatars} hidePhotos={hidePhotos} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: story ? 6 : 3 }}>
              <span style={{ fontSize: story ? 36 : 28, fontWeight: 800, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shortName(e.name)}</span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <SectionPill section={e.section} size={story ? 18 : 14} />
                {e.role === 'dirigente' && <span style={{ fontSize: story ? 18 : 14, fontWeight: 800, color: C.goldSoft, textTransform: 'uppercase', letterSpacing: 1 }}>Dirigente</span>}
              </span>
            </div>
            <span style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 44 : 34 }}>{nf.format(e.score)}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

function Club(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'club' }> }) {
  const { slide, format } = props
  const story = format === 'story'
  return (
    <Frame {...props} kicker="Números do clube" title="Um ano em cheio">
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: story ? 30 : 24 }}>
        {slide.stats.map((s) => (
          <div key={s.label} style={{ borderRadius: 32, background: C.card, boxShadow: `inset 0 0 0 2px ${C.line}`, padding: story ? '46px 36px' : '34px 32px' }}>
            <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 96 : 80, lineHeight: 1, color: C.gold }}>{nf.format(s.value)}</div>
            <div style={{ marginTop: 14, fontSize: story ? 32 : 28, fontWeight: 700, color: C.muted }}>{s.label}</div>
          </div>
        ))}
      </div>
    </Frame>
  )
}

function AwardCard({ award, story, avatars, hidePhotos }: { award: RetroAward; story: boolean; avatars: Record<string, string>; hidePhotos: boolean }) {
  return (
    <div style={{
      borderRadius: 32, background: C.card, boxShadow: `inset 0 0 0 2px ${C.line}`,
      padding: story ? '30px 26px' : '30px 26px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: story ? 12 : 14,
    }}>
      <div style={{ fontSize: story ? 24 : 22, fontWeight: 800, letterSpacing: 3, textTransform: 'uppercase', color: C.gold }}>{award.title}</div>
      <PersonAvatar person={award.person} size={130} ring={C.gold} avatars={avatars} hidePhotos={hidePhotos} />
      <div style={{ fontSize: story ? 36 : 32, fontWeight: 800, lineHeight: 1.1, maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {shortName(award.person.name)}
      </div>
      <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 40 : 34, color: C.goldSoft, lineHeight: 1 }}>{award.value}</div>
      {award.detail && <div style={{ fontSize: story ? 24 : 21, fontWeight: 600, color: C.faint }}>{award.detail}</div>}
    </div>
  )
}

function Awards(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'awards' }> }) {
  const { slide, format, avatars, hidePhotos } = props
  const story = format === 'story'
  return (
    <Frame {...props} kicker="Destaques" title={slide.title}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: story ? 30 : 24 }}>
        {slide.awards.map((a) => <AwardCard key={a.key} award={a} story={story} avatars={avatars} hidePhotos={hidePhotos} />)}
      </div>
    </Frame>
  )
}

function Family(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'family' }> }) {
  const { slide, format, avatars, hidePhotos } = props
  const story = format === 'story'
  const f = slide.family
  const shown = f.members.slice(0, story ? 8 : 6)
  return (
    <Frame {...props} kicker="Família vencedora" title={f.name}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: story ? 60 : 40 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 30, maxWidth: 900 }}>
          {shown.map((m) => (
            <div key={m.user_id} style={{ width: 190, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
              <PersonAvatar person={m} size={story ? 170 : 150} ring={C.gold} avatars={avatars} hidePhotos={hidePhotos} />
              <span style={{ fontSize: 28, fontWeight: 800, maxWidth: 190, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {(m.name ?? '').trim().split(/\s+/)[0] || 'Membro'}
              </span>
            </div>
          ))}
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 130 : 110, color: C.gold, lineHeight: 1 }}>{nf.format(Math.round(f.average))}</div>
          <div style={{ fontSize: 30, fontWeight: 700, color: C.muted, marginTop: 10 }}>pontos de média por membro</div>
        </div>
      </div>
    </Frame>
  )
}

function Sections(props: RetroSlideProps & { slide: Extract<RetroSlide, { kind: 'sections' }> }) {
  const { slide, format, avatars, hidePhotos } = props
  const story = format === 'story'
  // Com os Líderes podem ser 6 linhas: na publicação ficam mais baixas para caberem.
  const rowH = story ? 180 : slide.entries.length > 5 ? 108 : 132
  return (
    <Frame {...props} kicker="Melhor de cada classe" title="Campeões das classes">
      <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 24 : 14 }}>
        {slide.entries.map((e) => (
          <div key={e.section} style={{
            display: 'flex', alignItems: 'center', gap: 28, height: rowH, padding: '0 34px', borderRadius: 30,
            background: C.card, boxShadow: `inset 10px 0 0 ${SECTION_COLORS[e.section]}, inset 0 0 0 2px ${C.line}`,
          }}>
            <PersonAvatar person={e} size={rowH - 46} ring={SECTION_COLORS[e.section]} avatars={avatars} hidePhotos={hidePhotos} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SectionPill section={e.section} size={story ? 22 : 19} />
              <span style={{ fontSize: story ? 40 : 34, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shortName(e.name)}</span>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: story ? 50 : 42, color: C.gold, lineHeight: 1 }}>{nf.format(e.score)}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: C.faint, marginTop: 6 }}>pontos</div>
            </div>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function RetroSlideView(props: RetroSlideProps) {
  const { slide } = props
  switch (slide.kind) {
    case 'cover': return <Cover {...props} slide={slide} />
    case 'top10': return <Top10 {...props} slide={slide} />
    case 'club': return <Club {...props} slide={slide} />
    case 'awards': return <Awards {...props} slide={slide} />
    case 'family': return <Family {...props} slide={slide} />
    case 'sections': return <Sections {...props} slide={slide} />
  }
}

/** Todas as pessoas que aparecem nas imagens (para descarregar as fotos antes). */
export function peopleInSlides(slides: RetroSlide[]): HighlightPerson[] {
  const out: HighlightPerson[] = []
  for (const s of slides) {
    if (s.kind === 'cover') out.push(...s.podium)
    if (s.kind === 'top10') out.push(...s.entries)
    if (s.kind === 'awards') out.push(...s.awards.map((a) => a.person))
    if (s.kind === 'family') out.push(...s.family.members)
    if (s.kind === 'sections') out.push(...s.entries)
  }
  return out
}
