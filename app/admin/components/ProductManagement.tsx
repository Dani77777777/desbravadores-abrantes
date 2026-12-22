'use client'

import { useState, useRef } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { Plus, Edit, Trash2, Key, Image as ImageIcon, Package, Check, ShoppingBag, Upload, Loader2, X, Coins, Layers, CalendarClock, Truck, Lock, Globe2 } from 'lucide-react'
import { DigitalKeyManager } from './DigitalKeyManager'
import { CoordinatorSelect, coordinatorName, type Coordinator } from './cofre/fields'
import { computeStoreEconomy, formatEur, goldCostFor, isPreorderOpen, formatDeadline, deadlineFromDateInput, dateInputFromDeadline } from '@/lib/store-economy'

interface ProductManagementProps {
  products: any[]
  profile: any
  members: any[]
  events: any[]
  goldRate: number
  // Reservas ativas (não reembolsadas) por artigo — para os artigos por encomenda.
  reservationCounts: Record<string, number>
  // Reservas pagas em dinheiro por artigo: bloqueiam o custo e o responsável.
  paidCounts: Record<string, number>
  // Pré-vendas com custo: quem encomenda ao fornecedor (coordenadores reais).
  coordinators: Coordinator[]
  currentUserId: string
  // «Partilhar no Hub Nacional»: só aparece depois de correr supabase-migration-hub-loja.sql.
  hubShare?: boolean
}

const SECTION_OPTIONS = [
  { value: 'rebentos', label: 'Rebentos' },
  { value: 'ticoes', label: 'Tições' },
  { value: 'exploradores', label: 'Exploradores' },
  { value: 'companheiros', label: 'Companheiros' },
  { value: 'embaixadores', label: 'Embaixadores' },
  { value: 'lideres', label: 'Líderes' },
]

export function ProductManagement({ products, profile, members, events, goldRate, reservationCounts, paidCounts, coordinators, currentUserId, hubShare = false }: ProductManagementProps) {
  const supabase = createClient()
  const router = useRouter()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<any>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Form State
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [priceEur, setPriceEur] = useState(0)
  const [maxDiscount, setMaxDiscount] = useState(0)
  // Custo unitário (vazio = sem custo ⇒ sem desconto por quantidade).
  const [costPrice, setCostPrice] = useState('')
  const [type, setType] = useState<'physical' | 'digital'>('physical')
  const [stock, setStock] = useState(0)
  const [isPreorder, setIsPreorder] = useState(false)
  const [deadline, setDeadline] = useState('')
  // Pré-venda com custo: o custo de cada reserva paga fica para o fornecedor (Cofre).
  const [supplierOn, setSupplierOn] = useState(true)
  const [supplierOwner, setSupplierOwner] = useState(currentUserId)
  const [imageUrl, setImageUrl] = useState('')
  const [restrictions, setRestrictions] = useState<string[]>([])
  const [minLevel, setMinLevel] = useState(0)
  const [hubVisible, setHubVisible] = useState(false)
  const [loading, setLoading] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)

  // Real club data → fair price/level guidance shown live in the dialog.
  const econ = computeStoreEconomy(members, events)

  // Pré-venda com reservas pagas: o custo, o responsável e o "por encomenda" ficam
  // como estão (a base de dados recusa a mudança; ver store_products_preorder_guard).
  const hasPaid = !!editingProduct && (paidCounts[editingProduct.id] || 0) > 0
  const locked = hasPaid && !!editingProduct?.is_preorder && !!editingProduct?.preorder_owner_id
  // Pré-venda antiga com reservas pagas: já não passa a ter responsável.
  const supplierBlocked = hasPaid && !!editingProduct?.is_preorder && !editingProduct?.preorder_owner_id

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Escolhe um ficheiro de imagem.')
      return
    }
    setUploadingImage(true)
    try {
      const bucket = process.env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET || 'imagens'
      const fileExt = file.name.split('.').pop()
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`
      const filePath = `products/${fileName}`

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(filePath, file, { cacheControl: '3600', upsert: false })
      if (uploadError) throw uploadError

      const { data: { publicUrl } } = supabase.storage.from(bucket).getPublicUrl(filePath)
      setImageUrl(publicUrl)
      toast.success('Imagem carregada!')
    } catch (error: any) {
      toast.error('Erro ao carregar imagem: ' + (error.message || 'Erro desconhecido'))
    } finally {
      setUploadingImage(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const resetForm = () => {
    setName('')
    setDescription('')
    setPriceEur(0)
    setMaxDiscount(0)
    setCostPrice('')
    setType('physical')
    setStock(0)
    setIsPreorder(false)
    setDeadline('')
    setSupplierOn(true)
    setSupplierOwner(currentUserId)
    setImageUrl('')
    setRestrictions([])
    setMinLevel(0)
    setHubVisible(false)
    setEditingProduct(null)
  }

  const handleEdit = (product: any) => {
    setEditingProduct(product)
    setName(product.name)
    setDescription(product.description || '')
    setPriceEur(Number(product.price_eur) || 0)
    setMaxDiscount(product.max_discount_percent || 0)
    setCostPrice(product.cost_price == null ? '' : String(Number(product.cost_price)))
    setType(product.type)
    setStock(product.stock)
    setIsPreorder(!!product.is_preorder)
    setDeadline(dateInputFromDeadline(product.preorder_deadline))
    setSupplierOn(!!product.preorder_owner_id)
    setSupplierOwner(product.preorder_owner_id || currentUserId)
    setImageUrl(product.image_url || '')
    setRestrictions(product.restrictions || [])
    setMinLevel(product.min_level || 0)
    setHubVisible(!!product.hub_visible)
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const preorder = type === 'physical' && isPreorder
    if (preorder && !deadline) {
      toast.error('Define até quando se pode reservar.')
      return
    }
    const cost = costPrice.trim() === '' ? null : Math.max(0, Number(costPrice))
    const withSupplier = preorder && supplierOn && !supplierBlocked
    if (withSupplier && !locked && (!cost || cost <= 0)) {
      toast.error('Define o custo por unidade (ou desliga «O custo vai para o fornecedor»).')
      return
    }
    if (withSupplier && !locked && cost !== null && cost > priceEur) {
      toast.error('O custo por unidade não pode ser maior que o preço.')
      return
    }
    setLoading(true)
    try {
      const productData = {
        name,
        description,
        price_eur: priceEur,
        max_discount_percent: maxDiscount,
        cost_price: cost,
        // Só pré-vendas; null = o dinheiro das reservas é todo do clube (como antes).
        preorder_owner_id: withSupplier ? supplierOwner : null,
        type,
        stock: type === 'digital' || preorder ? 0 : stock,
        is_preorder: preorder,
        preorder_deadline: preorder ? deadlineFromDateInput(deadline) : null,
        image_url: imageUrl || null,
        restrictions,
        min_level: minLevel,
        is_active: true,
        // Só artigos públicos vão para o hub (a base de dados também o garante).
        ...(hubShare ? { hub_visible: hubVisible && minLevel === 0 && restrictions.length === 0 } : {}),
      }

      if (editingProduct) {
        const { error } = await supabase
          .from('store_products')
          .update(productData)
          .eq('id', editingProduct.id)
        if (error) throw error
        toast.success('Produto atualizado com sucesso!')
      } else {
        const { error } = await supabase
          .from('store_products')
          .insert(productData)
        if (error) throw error
        toast.success('Produto criado com sucesso!')
      }

      setIsDialogOpen(false)
      resetForm()
      router.refresh()
    } catch (error: any) {
      toast.error(error.message || 'Erro ao guardar produto.')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Tem a certeza que deseja apagar este produto?')) return
    try {
      const { error } = await supabase.from('store_products').delete().eq('id', id)
      if (error) throw error
      toast.success('Produto apagado.')
      router.refresh()
    } catch (error: any) {
      toast.error(error?.message?.includes('fica no histórico') ? error.message : 'Erro ao apagar produto.')
    }
  }

  const toggleRestriction = (section: string) => {
    setRestrictions(prev => 
      prev.includes(section) 
        ? prev.filter(s => s !== section)
        : [...prev, section]
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Dialog open={isDialogOpen} onOpenChange={(open) => { setIsDialogOpen(open); if (!open) resetForm(); }}>
          <DialogTrigger asChild>
            <Button className="bg-blue-800 hover:bg-blue-900 gap-2">
              <Plus className="w-4 h-4" /> Novo Produto
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingProduct ? 'Editar Produto' : 'Adicionar Novo Produto'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2 col-span-2">
                  <Label>Nome do Produto</Label>
                  <Input value={name} onChange={e => setName(e.target.value)} required placeholder="Ex: Manual do Explorador" />
                </div>
                <div className="space-y-2 col-span-2">
                  <Label>Descrição</Label>
                  <Textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Breve descrição do produto..." />
                </div>
                <div className="space-y-2 text-indigo-700">
                  <Label>Preço (€) — fixo</Label>
                  <Input type="number" min={0} step={0.01} value={priceEur} onChange={e => setPriceEur(Number(e.target.value))} required />
                </div>
                <div className="space-y-2 text-yellow-700">
                  <Label>Desconto máx. com Gold (%)</Label>
                  <Input type="number" min={0} max={100} value={maxDiscount} onChange={e => setMaxDiscount(Math.max(0, Math.min(100, Number(e.target.value))))} />
                </div>
                <div className="space-y-2 col-span-2 text-emerald-700">
                  <Label>Custo unitário (€) — opcional</Label>
                  <Input type="number" min={0} step={0.01} value={costPrice} onChange={e => setCostPrice(e.target.value)} placeholder="Ex: 2.50" disabled={locked} />
                  <p className="text-[11px] text-gray-500">
                    Com custo: desconto por quantidade (5+ un. −5%, 10 un. −10%, só físicos) e o Gold nunca baixa o preço abaixo do custo. Vazio = sem desconto por quantidade.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Tipo</Label>
                  <Select value={type} onValueChange={(val: any) => setType(val)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="physical">Físico</SelectItem>
                      <SelectItem value="digital">Digital</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {type === 'physical' && !isPreorder && (
                  <div className="space-y-2">
                    <Label>Stock Atual</Label>
                    <Input type="number" min={0} value={stock} onChange={e => setStock(Number(e.target.value))} />
                  </div>
                )}
                {type === 'physical' && isPreorder && (
                  <div className="space-y-2">
                    <Label className="flex items-center gap-1.5"><CalendarClock className="w-3.5 h-3.5 text-teal-600" /> Reservas até</Label>
                    <Input type="date" value={deadline} onChange={e => setDeadline(e.target.value)} required />
                  </div>
                )}
                {/* Por encomenda: sem stock — a direção encomenda o que for reservado até ao prazo */}
                {type === 'physical' && (
                  <label className="col-span-2 flex items-start gap-3 rounded-xl border border-teal-100 bg-teal-50/40 p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPreorder}
                      onChange={e => setIsPreorder(e.target.checked)}
                      disabled={locked}
                      className="mt-0.5 h-4 w-4 accent-teal-600 cursor-pointer"
                    />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-bold text-teal-800">Por encomenda (sem stock)</span>
                      <span className="block text-[11px] text-teal-700/80 leading-relaxed">
                        Os membros reservam até ao prazo e no fim vês quantas unidades tens de pedir. Ideal para pins, t-shirts, etc.
                      </span>
                    </span>
                  </label>
                )}
                {/* Pré-venda com custo: o custo fica para o fornecedor, só a margem é do clube */}
                {type === 'physical' && isPreorder && (
                  <div className="col-span-2 space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3">
                    <label className={`flex items-start gap-3 ${locked || supplierBlocked ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={supplierOn && !supplierBlocked}
                        onChange={e => setSupplierOn(e.target.checked)}
                        disabled={locked || supplierBlocked}
                        className="mt-0.5 h-4 w-4 accent-emerald-600 cursor-pointer"
                      />
                      <span className="space-y-0.5">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-800"><Truck className="h-3.5 w-3.5" /> O custo vai para o fornecedor</span>
                        <span className="block text-[11px] leading-relaxed text-emerald-700/80">
                          Em cada reserva paga, o custo por unidade fica à parte no Cofre para pagar ao fornecedor. Só a margem é dinheiro do clube.
                          {priceEur > 0 && Number(costPrice) > 0 && Number(costPrice) <= priceEur && (
                            <> Ex.: a {formatEur(priceEur)}, {formatEur(Number(costPrice))} vão para o fornecedor e {formatEur(Math.round((priceEur - Number(costPrice)) * 100) / 100)} ficam para o clube.</>
                          )}
                        </span>
                      </span>
                    </label>
                    {supplierOn && !supplierBlocked && (
                      locked ? (
                        <p className="text-xs text-emerald-900">Responsável: <span className="font-bold">{coordinatorName(coordinators, supplierOwner)}</span></p>
                      ) : (
                        <CoordinatorSelect
                          id="product-supplier-owner"
                          label="Quem encomenda ao fornecedor (responsável)?"
                          value={supplierOwner}
                          onChange={setSupplierOwner}
                          coordinators={coordinators}
                          currentUserId={currentUserId}
                        />
                      )
                    )}
                    {(locked || supplierBlocked) && (
                      <p className="flex items-start gap-1.5 text-[11px] text-gray-600">
                        <Lock className="mt-px h-3 w-3 shrink-0" />
                        {locked
                          ? 'Já há reservas pagas: o custo e o responsável já não se podem mudar.'
                          : 'Esta pré-venda já tem reservas pagas: o dinheiro dela continua a ser todo do clube.'}
                      </p>
                    )}
                  </div>
                )}
                {/* Guia do desconto — mostra o impacto real do Gold ao preço/percentagem atuais */}
                <div className="col-span-2 rounded-xl border border-blue-100 bg-blue-50/40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                      <Coins className="w-3.5 h-3.5 text-amber-500" /> Guia do desconto Gold
                    </span>
                    <span className="text-[10px] text-gray-400">Taxa atual: 1 € ≈ {goldRate} 🪙</span>
                  </div>
                  {priceEur > 0 && maxDiscount > 0 ? (() => {
                    const maxDiscEur = Math.round(priceEur * maxDiscount) / 100
                    const goldNeeded = goldCostFor(maxDiscEur, goldRate)
                    const canFull = econ.affordCount(goldNeeded)
                    return (
                      <p className="text-[11px] text-gray-600 leading-relaxed">
                        Desconto máximo: <span className="font-black text-amber-600">−{formatEur(maxDiscEur)}</span>
                        {' '}(custa <span className="font-bold text-gray-800">{goldNeeded.toLocaleString()} 🪙</span>) ·
                        preço final mínimo <span className="font-bold text-gray-800">{formatEur(priceEur - maxDiscEur)}</span> ·
                        {' '}<span className="font-bold text-gray-800">{canFull} de {econ.goldN}</span> membros têm Gold para o desconto total.
                      </p>
                    )
                  })() : (
                    <p className="text-[11px] text-gray-400">
                      Define o preço em € e a % de desconto máximo. A taxa Gold→€ é dinâmica: sobe quando há muito Gold em circulação no clube.
                    </p>
                  )}
                </div>

                {/* Image: upload to Supabase Storage or paste a URL */}
                <div className="space-y-2 col-span-2">
                  <Label className="flex items-center gap-1.5"><ImageIcon className="w-3.5 h-3.5" /> Imagem do Produto (Opcional)</Label>
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-lg border bg-gray-50 flex items-center justify-center overflow-hidden shrink-0 relative">
                      {imageUrl ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={imageUrl} alt="Pré-visualização" className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setImageUrl('')}
                            title="Remover imagem"
                            className="absolute top-0.5 right-0.5 bg-black/60 hover:bg-red-600 text-white rounded-full p-0.5"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </>
                      ) : (
                        <ImageIcon className="w-6 h-6 text-gray-300" />
                      )}
                    </div>
                    <div className="flex-1 space-y-2 min-w-0">
                      <input ref={fileInputRef} type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        disabled={uploadingImage}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {uploadingImage
                          ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> A carregar…</>
                          : <><Upload className="w-3.5 h-3.5" /> Carregar imagem</>}
                      </Button>
                      <Input value={imageUrl} onChange={e => setImageUrl(e.target.value)} placeholder="… ou cola um URL" className="h-8 text-xs" />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-indigo-500" /> Nível Mínimo (0 = Livre)</Label>
                  <Input type="number" min={0} value={minLevel} onChange={e => setMinLevel(Number(e.target.value))} />
                  <p className="text-[10px] text-indigo-500/90">
                    {minLevel > 0
                      ? minLevel === 1
                        ? 'Só membros registados (qualquer nível) — convidados não podem comprar'
                        : `${econ.atOrAboveLevel(minLevel)} de ${econ.goldN} membros já têm o nível ${minLevel}+ (${(minLevel - 1) * 1000} XP)`
                      : 'Disponível para todos, incluindo convidados sem conta'}
                  </p>
                </div>
                <div className="space-y-2 col-span-2">
                  <Label>Restrições de Secção (Vazio = Todos)</Label>
                  <div className="flex flex-wrap gap-2 pt-1 font-bold">
                    {SECTION_OPTIONS.map(opt => (
                      <Badge 
                        key={opt.value}
                        variant={restrictions.includes(opt.value) ? "default" : "outline"}
                        className={`cursor-pointer px-3 py-1.5 ${restrictions.includes(opt.value) ? 'bg-blue-900 border-none' : 'text-gray-500 hover:bg-gray-100'}`}
                        onClick={() => toggleRestriction(opt.value)}
                      >
                        {opt.label}
                        {restrictions.includes(opt.value) && <Check className="w-3 h-3 ml-1" />}
                      </Badge>
                    ))}
                  </div>
                </div>
                {hubShare && (() => {
                  const isPublic = minLevel === 0 && restrictions.length === 0
                  return (
                    <label className={`col-span-2 flex items-start gap-3 rounded-xl border p-3 ${isPublic ? 'border-indigo-100 bg-indigo-50/40 cursor-pointer' : 'border-gray-100 bg-gray-50 opacity-70'}`}>
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-indigo-600"
                        checked={isPublic && hubVisible}
                        disabled={!isPublic}
                        onChange={e => setHubVisible(e.target.checked)}
                      />
                      <span className="text-sm">
                        <span className="flex items-center gap-1.5 font-bold text-indigo-900"><Globe2 className="w-3.5 h-3.5" /> Partilhar no Hub Nacional</span>
                        <span className="block text-xs text-gray-600">
                          {isPublic
                            ? 'Membros de outros clubes podem reservá-lo no hub, como convidados (sem Gold). Tu aceitas ou recusas em Encomendas; o pagamento e a entrega são em mão. Só aparece se a loja estiver ligada em Hub Nacional.'
                            : 'Só artigos públicos: sem nível mínimo e sem restrições de secção.'}
                        </span>
                      </span>
                    </label>
                  )
                })()}
              </div>
              <DialogFooter>
                <Button type="submit" className="w-full bg-blue-800 hover:bg-blue-900" disabled={loading}>
                  {loading ? 'A guardar...' : editingProduct ? 'Atualizar Produto' : 'Criar Produto'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {products.length === 0 ? (
          <div className="text-center py-12 border-2 border-dashed rounded-xl bg-gray-50/50">
            <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 font-medium">Nenhum produto registado.</p>
          </div>
        ) : (
          products.map(product => (
            <Card key={product.id} className="overflow-hidden hover:shadow-md transition-shadow">
              <CardContent className="p-0">
                <div className="flex items-center p-4 gap-4">
                  <div className="w-16 h-16 bg-gray-100 rounded-lg flex items-center justify-center shrink-0 overflow-hidden border">
                    {product.image_url ? (
                      <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                    ) : (
                      <Package className="w-8 h-8 text-gray-300" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 className="font-bold text-gray-900 truncate">{product.name}</h4>
                      <Badge variant="outline" className={`text-[10px] font-black uppercase ${product.type === 'digital' ? 'bg-purple-50 text-purple-700 border-purple-100' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                        {product.type === 'digital' ? 'Digital' : 'Físico'}
                      </Badge>
                      {product.is_preorder && (
                        <Badge variant="outline" className="text-[10px] font-black uppercase bg-teal-50 text-teal-700 border-teal-100">
                          {product.ordered_at ? 'Encomendado' : 'Por encomenda'}
                        </Badge>
                      )}
                      {product.is_preorder && product.preorder_owner_id && (
                        <Badge variant="outline" className="hidden sm:inline-flex text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border-emerald-100 gap-1" title="O custo de cada reserva paga vai para o fornecedor">
                          <Truck className="w-3 h-3" /> Custo: {coordinatorName(coordinators, product.preorder_owner_id)}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                      <span className="font-black text-blue-900 flex items-center gap-1">
                         {formatEur(Number(product.price_eur) || 0)}
                      </span>
                      {(product.max_discount_percent || 0) > 0 && (
                        <span className="font-bold text-yellow-700">• Gold até −{product.max_discount_percent}%</span>
                      )}
                      {product.hub_visible && (
                        <span className="font-bold flex items-center gap-1 text-indigo-700"><Globe2 className="w-3 h-3" /> Hub Nacional</span>
                      )}
                      {product.type === 'physical' && product.is_preorder && (
                        <span className="font-bold flex items-center gap-1 text-teal-700">
                          • {reservationCounts[product.id] || 0} unid. reservadas
                          {product.preorder_deadline && (
                            <span className={isPreorderOpen(product) ? 'text-teal-600/80' : 'text-gray-400'}>
                              ({isPreorderOpen(product) ? 'até' : 'fechou a'} {formatDeadline(product.preorder_deadline)})
                            </span>
                          )}
                        </span>
                      )}
                      {product.type === 'physical' && !product.is_preorder && (
                        <span className={`font-bold flex items-center gap-1 ${product.stock > 0 ? 'text-green-600' : 'text-red-600'}`}>
                          • Stock: {product.stock}
                        </span>
                      )}
                      {product.restrictions && product.restrictions.length > 0 && (
                        <span className="text-gray-400 font-bold truncate">• {product.restrictions.join(', ')}</span>
                      )}
                      {product.min_level > 0 && (
                        <span className="text-indigo-600 font-bold">• Nível {product.min_level}+</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {product.type === 'digital' && (
                      <DigitalKeyManager productId={product.id} productName={product.name} />
                    )}
                    <Button variant="ghost" size="icon" className="h-9 w-9 text-gray-400 hover:text-blue-600 hover:bg-blue-50" onClick={() => handleEdit(product)}>
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-9 w-9 text-gray-400 hover:text-red-600 hover:bg-red-50" onClick={() => handleDelete(product.id)}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
