'use client'

// Pede um motivo (obrigatório ou não) e corre a ação. Para recusar, anular e perdoar.

import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export interface ReasonRequest {
  title: string
  description: string
  label: string
  placeholder: string
  submit: string
  required: boolean
  destructive?: boolean
  /** Devolve true se correu bem (o diálogo fecha). */
  run: (reason: string) => Promise<boolean>
}

export function ReasonDialog({ request, onClose }: { request: ReasonRequest; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (request.required && !reason.trim()) return
    setSaving(true)
    const done = await request.run(reason.trim())
    setSaving(false)
    if (done) onClose()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
            <DialogDescription>{request.description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reason-text">{request.label}{!request.required && ' (opcional)'}</Label>
            <Textarea id="reason-text" rows={2} maxLength={300} placeholder={request.placeholder} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" variant={request.destructive ? 'destructive' : 'default'} disabled={saving || (request.required && !reason.trim())}
              className={request.destructive ? '' : 'bg-violet-700 hover:bg-violet-800'}>
              {saving ? 'A guardar...' : request.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
