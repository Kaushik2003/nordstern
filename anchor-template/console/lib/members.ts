import { useQuery } from '@tanstack/react-query';
import { useAnchor } from '@/components/anchor-context';
import { api } from '@/lib/api';

export interface Member { id: string; role: string; userId: string; email: string; fullName: string | null }

/** Team members. Only owners and admins may list them, so other roles get no query. */
export function useMembers() {
  const { orgId, role } = useAnchor();
  return useQuery({ queryKey: ['members', orgId], queryFn: () => api.get<Member[]>(`/organizations/${orgId}/members`), enabled: !!orgId && (role === 'owner' || role === 'admin') });
}

/** Turns an actor id from the server into a person's name where we know it. */
export function useMemberNames() {
  const { data } = useMembers();
  const names = new Map((data ?? []).map((m) => [m.userId, m.fullName || m.email]));
  return (actor: string) => names.get(actor) ?? (actor === 'system' ? 'System' : actor);
}
