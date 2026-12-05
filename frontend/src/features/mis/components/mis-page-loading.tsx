import { LoaderCircle } from 'lucide-react'
import type { ComponentProps } from 'react'
import logo from '../../../assets/logo.png'
import type { AuthSession } from '../../auth/api'
import MisLayout from './mis-layout'

type ActiveItem = ComponentProps<typeof MisLayout>['activeItem']

interface MisPageLoadingProps {
  activeItem: ActiveItem
  breadcrumbs: string[]
  session: AuthSession | null
  onSignOut: () => void
  label?: string
}

function LoadingIndicator({ label }: { label: string }) {
  return (
    <div
      aria-live="polite"
      className="flex items-center gap-3 text-sm font-medium text-wine-900"
      role="status"
    >
      <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
      {label}
    </div>
  )
}

function SidebarPlaceholder() {
  return (
    <aside aria-hidden="true" className="hidden w-[220px] shrink-0 flex-col bg-[#560006] text-white lg:flex">
      <div className="flex min-h-[62px] items-center gap-2 border-b border-white/10 px-3">
        <img alt="" className="size-9 shrink-0 rounded-full bg-white object-cover" src={logo} />
        <div className="space-y-1">
          <div className="h-3 w-28 animate-pulse rounded bg-white/25" />
          <div className="h-2 w-36 animate-pulse rounded bg-white/15" />
        </div>
      </div>
      <div className="space-y-2 px-3 py-5">
        {[1, 2, 3, 4, 5, 6, 7].map((item) => (
          <div className="h-9 animate-pulse rounded-md bg-white/10" key={item} />
        ))}
      </div>
    </aside>
  )
}

export default function MisPageLoading({
  activeItem,
  breadcrumbs,
  session,
  onSignOut,
  label = 'Loading page',
}: MisPageLoadingProps) {
  if (session) {
    return (
      <MisLayout
        activeItem={activeItem}
        breadcrumbs={breadcrumbs}
        onSignOut={onSignOut}
        session={session}
      >
        <div className="grid min-h-[calc(100vh-8rem)] place-items-center">
          <LoadingIndicator label={label} />
        </div>
      </MisLayout>
    )
  }

  return (
    <div className="flex min-h-screen bg-[#fff4f3] text-ink">
      <SidebarPlaceholder />
      <main className="min-w-0 flex-1 p-4 lg:p-7">
        <div className="grid min-h-[calc(100vh-3.5rem)] place-items-center">
          <LoadingIndicator label={label} />
        </div>
      </main>
    </div>
  )
}
