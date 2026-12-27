'use client'

import { LogOut } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'

export function LeaveButton() {
  return (
    <button
      onClick={async () => { await createClient().auth.signOut().catch(() => {}); window.location.assign('/') }}
      className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl font-bold text-stone-600 ring-1 ring-inset ring-stone-200 transition-colors hover:bg-stone-50"
    >
      <LogOut className="h-4 w-4" /> Sair desta conta
    </button>
  )
}
