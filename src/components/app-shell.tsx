import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, BookOpen, BrickWall, ClipboardList, FolderCog, FolderKanban, LayoutDashboard, Layers3, LogOut, Menu, Plus, UserCog, Users, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useProject } from '@/components/project-provider';
import { clearAuthToken } from '@/lib/api';
import { prsQuery, useMe } from '@/lib/queries';
import { isOpen, roleLabels, type PrStatus } from '@/lib/pr-rules';

const navigation = [
  { to: '/', label: 'Ringkasan', icon: LayoutDashboard },
  { to: '/rap', label: 'Anggaran RAP', icon: Layers3 },
  { to: '/pr', label: 'Pengajuan PR', icon: ClipboardList },
  { to: '/tracker', label: 'Tracker Kas', icon: BookOpen },
  { to: '/bricks', label: 'Progres Bricks', icon: BrickWall },
  { to: '/pekerja', label: 'Pekerja', icon: Users },
] as const;
const adminNavigation = [
  { to: '/proyek', label: 'Kelola proyek', icon: FolderCog },
  { to: '/pengguna', label: 'Pengguna', icon: UserCog },
  { to: '/arsip', label: 'Arsip & aktivitas', icon: Archive },
] as const;

export function StatusBadge({ status }: { status: PrStatus }) {
  const tone = status === 'Ditolak' || status === 'Dibatalkan' ? 'status-rejected' : isOpen(status) ? 'status-pending' : 'status-approved';
  return <span className={`status-badge ${tone}`}><span />{status}</span>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const { projects, project, setProjectId } = useProject();
  const { data: me } = useMe();
  const { data: prs = [] } = useQuery({ ...prsQuery(project?.id ?? ''), enabled: !!project });
  const pending = prs.filter((item) => isOpen(item.status)).length;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isAdmin = me?.roles.includes('admin');
  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    clearAuthToken();
    navigate({ to: '/auth', replace: true });
  }
  const close = () => setMobileOpen(false);
  if (me && me.roles.length === 0) return <div className="empty-state"><p>Akun Anda sudah terdaftar, tapi belum diberi peran. Minta Admin mengaktifkan akun Anda di halaman Pengguna.</p><Button variant="outline" className="mt-4" onClick={signOut}>Keluar</Button></div>;
  return <div className="app-layout">
    {mobileOpen && <div className="mobile-scrim" onClick={close} />}
    <aside className={`app-sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <Link to="/" className="brand" onClick={close}><span className="brand-mark"><Layers3 size={24} strokeWidth={1.7} /></span><span>rapi<span className="text-sidebar-highlight">.</span></span></Link>
      <div className="sidebar-label">PROYEK</div>
      <div className="flex items-center gap-1.5">
        {project && <Select value={project.id} onValueChange={setProjectId}>
          <SelectTrigger aria-label="Pilih proyek" className="project-selector h-auto min-w-0 flex-1"><span className="project-icon"><FolderKanban size={18} /></span><div className="min-w-0 text-left"><strong className="block truncate">{project.code} · {project.name}</strong><span className="block truncate">{project.client}</span></div></SelectTrigger>
          <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}{p.status === 'ditutup' ? ' (ditutup)' : ''}</SelectItem>)}</SelectContent>
        </Select>}
        {isAdmin && (
          <Button
            variant="ghost"
            size="icon"
            asChild
            className="h-9 w-8 shrink-0 text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-active)] hover:text-[var(--sidebar-foreground)]"
            aria-label="Tambah proyek baru"
            title="Tambah proyek baru"
          >
            <Link to="/proyek" onClick={close}>
              <Plus size={16} />
            </Link>
          </Button>
        )}
      </div>
      <nav className="sidebar-nav" aria-label="Menu utama">
        {navigation.map(({ to, label, icon: Icon }) => <Button key={to} variant="ghost" asChild className={`nav-item ${path === to ? 'nav-active' : ''}`}><Link to={to} onClick={close}><Icon size={19} /><span>{label}</span>{to === '/pr' && pending > 0 && <span className="nav-count">{pending}</span>}</Link></Button>)}
        {isAdmin && adminNavigation.map(({ to, label, icon: Icon }) => <Button key={to} variant="ghost" asChild className={`nav-item ${path === to ? 'nav-active' : ''}`}><Link to={to} onClick={close}><Icon size={19} /><span>{label}</span></Link></Button>)}
      </nav>
      <div className="sidebar-bottom"><div className="sidebar-profile"><span className="profile-avatar">{(me?.name || '?').slice(0, 1).toUpperCase()}</span><div className="min-w-0"><strong className="block truncate">{me?.name}</strong><span>{me?.roles.map((r) => roleLabels[r]).join(', ')}</span></div><Button variant="ghost" size="icon" className="ml-auto shrink-0" aria-label="Keluar" title="Keluar" onClick={signOut}><LogOut size={17} /></Button></div></div>
    </aside>
    <div className="app-main">
      <header className="topbar"><div className="flex min-w-0 items-center gap-3"><Button className="mobile-menu" variant="ghost" size="icon" aria-label={mobileOpen ? 'Tutup menu' : 'Buka menu'} onClick={() => setMobileOpen(!mobileOpen)}>{mobileOpen ? <X /> : <Menu />}</Button><span className="text-muted-foreground">Proyek</span><span className="text-border">/</span><span className="truncate font-medium">{project ? `${project.code} · ${project.name}` : '—'}</span></div><span className="topbar-date">{new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date())}</span></header>
      <main className="page-content">{children}<footer className="page-footer"><span>{project?.client}</span><span>RAP & pengajuan proyek</span></footer></main>
    </div>
  </div>;
}

export function PageHeading({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>{action}</div>;
}
