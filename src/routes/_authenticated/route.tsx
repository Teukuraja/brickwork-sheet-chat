import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { AppShell } from '@/components/app-shell';
import { ProjectProvider } from '@/components/project-provider';
import { clearAuthToken, getAuthToken } from '@/lib/api';
import { meQuery } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated')({
  ssr: false,
  beforeLoad: async ({ context }) => {
    if (!getAuthToken()) throw redirect({ to: '/auth' });
    try {
      const me = await context.queryClient.ensureQueryData(meQuery);
      if (!me) throw redirect({ to: '/auth' });
    } catch {
      clearAuthToken();
      throw redirect({ to: '/auth' });
    }
  },
  component: () => <ProjectProvider><AppShell><Outlet /></AppShell></ProjectProvider>,
});
