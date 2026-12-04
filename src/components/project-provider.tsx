import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { projectsQuery, useMe, type ProjectRow } from '@/lib/queries';

type Project = ProjectRow;
type Ctx = { projects: Project[]; project: Project | null; setProjectId: (id: string) => void };
const ProjectContext = createContext<Ctx | null>(null);
const KEY = 'rapi.activeProject';

export function ProjectProvider({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const { data: fetched } = useQuery({ ...projectsQuery, enabled: !!me && me.roles.length > 0 });
  const projects = fetched ?? [];
  const [projectId, setProjectId] = useState<string | null>(() => (typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)));
  useEffect(() => { if (projectId) window.localStorage.setItem(KEY, projectId); }, [projectId]);
  const project = projects.find((p) => p.id === projectId) ?? projects[0] ?? null;
  return <ProjectContext.Provider value={{ projects, project, setProjectId }}>{children}</ProjectContext.Provider>;
}
export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('ProjectProvider is required');
  return value;
}
